package engine

import (
	"context"
	"testing"
	"time"

	"taskgame/internal/model"
	"taskgame/internal/notify"
	"taskgame/internal/store"
	"taskgame/internal/types"
)

// notificationsFor reads the recipient's raw rows. Notifications are keyed by
// the recipient's user_id, so this is a point read on one shard.
func notificationsFor(t *testing.T, st store.Store, userID string) []model.NotificationRecord {
	t.Helper()
	rows, err := st.Notifications().ListByUser(context.Background(), userID, "", 100, "")
	if err != nil {
		t.Fatalf("list notifications for %s: %v", userID, err)
	}
	return rows
}

func TestTaskLifecyclePersistsNotifications(t *testing.T) {
	ctx := context.Background()
	eng, st, clk := newEngine(t, 1_000_000)
	created, err := eng.CreateTask(ctx, "usr_publisher", exclusiveReq(clk))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := eng.AcceptTask(ctx, "usr_a", &types.AcceptTaskReq{TaskId: created.Id}); err != nil {
		t.Fatal(err)
	}
	if _, err := eng.AcceptTask(ctx, "usr_b", &types.AcceptTaskReq{TaskId: created.Id}); err != nil {
		t.Fatal(err)
	}
	if _, err := eng.AwardTask(ctx, "usr_publisher", &types.AwardTaskReq{TaskId: created.Id, UserId: "usr_a"}); err != nil {
		t.Fatal(err)
	}

	// The publisher gets one task.applied per candidate, with the accepter as
	// actor. Both rows are still unread.
	applied := notificationsFor(t, st, "usr_publisher")
	if len(applied) != 2 {
		t.Fatalf("publisher notifications = %d, want 2: %+v", len(applied), applied)
	}
	actors := map[string]bool{}
	for _, n := range applied {
		if n.Type != notify.SignalTaskApplied || n.TaskID != created.Id || n.UserID != "usr_publisher" {
			t.Fatalf("applied row %+v", n)
		}
		if n.ReadAt != nil {
			t.Fatalf("applied row already read: %+v", n)
		}
		actors[n.ActorUserID] = true
	}
	if !actors["usr_a"] || !actors["usr_b"] {
		t.Fatalf("applied actors = %+v", actors)
	}

	// The selected candidate gets task.awarded and the loser task.unselected;
	// the actor on both is the publisher. Assert through the engine DTO too,
	// so created_at/read_at formatting is covered end to end.
	check := func(userID, wantType string) {
		t.Helper()
		rows := notificationsFor(t, st, userID)
		if len(rows) != 1 {
			t.Fatalf("%s notifications = %d, want 1: %+v", userID, len(rows), rows)
		}
		row := rows[0]
		if row.Type != wantType || row.TaskID != created.Id || row.ActorUserID != "usr_publisher" {
			t.Fatalf("%s row %+v, want type %s", userID, row, wantType)
		}
		if row.ReadAt != nil {
			t.Fatalf("%s row already read: %+v", userID, row)
		}
		page, err := eng.ListNotifications(ctx, userID, &types.ListNotificationsReq{Limit: 20})
		if err != nil || len(page.Items) != 1 {
			t.Fatalf("ListNotifications(%s) %+v %v", userID, page, err)
		}
		got := page.Items[0]
		if got.Id != row.ID || got.Type != wantType || got.TaskId != created.Id || got.ActorUserId != "usr_publisher" {
			t.Fatalf("dto %+v for row %+v", got, row)
		}
		if got.ReadAt != nil || got.CreatedAt == "" {
			t.Fatalf("dto timestamps %+v", got)
		}
	}
	check("usr_a", notify.SignalTaskAwarded)
	check("usr_b", notify.SignalTaskUnselected)

	if others := notificationsFor(t, st, "usr_other"); len(others) != 0 {
		t.Fatalf("unrelated user has notifications: %+v", others)
	}
	count, err := eng.NotificationUnreadCount(ctx, "usr_publisher")
	if err != nil || count.UnreadCount != 2 {
		t.Fatalf("publisher unread %+v %v", count, err)
	}
}

// A rejected duplicate accept/award must not append another notification:
// writes live inside the call() fn, so only a successful transition can write.
func TestTaskNotificationWritesOnlyOnSuccessfulTransition(t *testing.T) {
	ctx := context.Background()
	eng, st, clk := newEngine(t, 1_000_000)
	created, err := eng.CreateTask(ctx, "usr_publisher", exclusiveReq(clk))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := eng.AcceptTask(ctx, "usr_a", &types.AcceptTaskReq{TaskId: created.Id}); err != nil {
		t.Fatal(err)
	}
	if _, err := eng.AcceptTask(ctx, "usr_a", &types.AcceptTaskReq{TaskId: created.Id}); codeOf(err) != "conflict" {
		t.Fatalf("duplicate accept %v", err)
	}
	if got := len(notificationsFor(t, st, "usr_publisher")); got != 1 {
		t.Fatalf("publisher notifications after duplicate accept = %d, want 1", got)
	}
	if _, err := eng.AwardTask(ctx, "usr_publisher", &types.AwardTaskReq{TaskId: created.Id, UserId: "usr_a"}); err != nil {
		t.Fatal(err)
	}
	if _, err := eng.AwardTask(ctx, "usr_publisher", &types.AwardTaskReq{TaskId: created.Id, UserId: "usr_a"}); codeOf(err) != "conflict" {
		t.Fatalf("duplicate award %v", err)
	}
	if got := len(notificationsFor(t, st, "usr_a")); got != 1 {
		t.Fatalf("winner notifications after duplicate award = %d, want 1", got)
	}
}

func TestListNotificationsPagingFilterAndValidation(t *testing.T) {
	ctx := context.Background()
	eng, st, _ := newEngine(t, 1_000_000)
	base := time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)
	notes := []model.NotificationRecord{
		{ID: "ntf_1", UserID: "usr_publisher", Type: "task.applied", TaskID: "tsk_A", ActorUserID: "usr_a", CreatedAt: base},
		{ID: "ntf_2", UserID: "usr_publisher", Type: "task.awarded", TaskID: "tsk_B", ActorUserID: "usr_b", CreatedAt: base.Add(time.Hour)},
		{ID: "ntf_3", UserID: "usr_publisher", Type: "task.unselected", TaskID: "tsk_A", ActorUserID: "usr_c", CreatedAt: base.Add(2 * time.Hour)},
		// A row for another user with an id that sorts ahead of all of ours:
		// task_id/user_id filtering must happen in SQL, not in the engine.
		{ID: "ntf_zzz", UserID: "usr_executor", Type: "task.applied", TaskID: "tsk_A", ActorUserID: "usr_a", CreatedAt: base.Add(3 * time.Hour)},
	}
	for _, n := range notes {
		if err := st.Notifications().Insert(ctx, n); err != nil {
			t.Fatal(err)
		}
	}

	first, err := eng.ListNotifications(ctx, "usr_publisher", &types.ListNotificationsReq{Limit: 2})
	if err != nil {
		t.Fatal(err)
	}
	if len(first.Items) != 2 || first.Items[0].Id != "ntf_3" || first.Items[1].Id != "ntf_2" {
		t.Fatalf("first page %+v", first)
	}
	if first.NextCursor == nil || *first.NextCursor == "" {
		t.Fatalf("missing next cursor %+v", first)
	}
	second, err := eng.ListNotifications(ctx, "usr_publisher", &types.ListNotificationsReq{Limit: 2, Cursor: *first.NextCursor})
	if err != nil {
		t.Fatal(err)
	}
	if len(second.Items) != 1 || second.Items[0].Id != "ntf_1" || second.NextCursor != nil {
		t.Fatalf("second page %+v", second)
	}

	filtered, err := eng.ListNotifications(ctx, "usr_publisher", &types.ListNotificationsReq{Limit: 20, TaskId: "tsk_A"})
	if err != nil {
		t.Fatal(err)
	}
	if len(filtered.Items) != 2 || filtered.Items[0].Id != "ntf_3" || filtered.Items[1].Id != "ntf_1" {
		t.Fatalf("task_id filter %+v", filtered)
	}

	if _, err := eng.ListNotifications(ctx, "bad user!", &types.ListNotificationsReq{}); codeOf(err) != "invalid_argument" {
		t.Fatalf("bad user id %v", err)
	}
	if _, err := eng.ListNotifications(ctx, "usr_publisher", &types.ListNotificationsReq{Limit: 101}); codeOf(err) != "invalid_argument" {
		t.Fatalf("limit too large %v", err)
	}
	if _, err := eng.ListNotifications(ctx, "usr_publisher", &types.ListNotificationsReq{Limit: -1}); codeOf(err) != "invalid_argument" {
		t.Fatalf("negative limit %v", err)
	}
	if _, err := eng.ListNotifications(ctx, "usr_publisher", &types.ListNotificationsReq{Cursor: "broken"}); codeOf(err) != "invalid_argument" {
		t.Fatalf("bad cursor %v", err)
	}
	if _, err := eng.NotificationUnreadCount(ctx, "bad user!"); codeOf(err) != "invalid_argument" {
		t.Fatalf("unread bad user id %v", err)
	}
}

func TestMarkNotificationsReadIsolationAndReplay(t *testing.T) {
	ctx := context.Background()
	eng, st, _ := newEngine(t, 1_000_000)
	base := time.Date(2026, 12, 2, 11, 0, 0, 0, time.UTC)
	notes := []model.NotificationRecord{
		{ID: "ntf_1", UserID: "usr_publisher", Type: "task.applied", TaskID: "tsk_1", ActorUserID: "usr_a", CreatedAt: base},
		{ID: "ntf_2", UserID: "usr_publisher", Type: "task.awarded", TaskID: "tsk_1", ActorUserID: "usr_b", CreatedAt: base.Add(time.Hour)},
		{ID: "ntf_3", UserID: "usr_executor", Type: "task.unselected", TaskID: "tsk_1", ActorUserID: "usr_publisher", CreatedAt: base.Add(2 * time.Hour)},
	}
	for _, n := range notes {
		if err := st.Notifications().Insert(ctx, n); err != nil {
			t.Fatal(err)
		}
	}

	// Neither ids nor all, and both at once, are rejected.
	if _, err := eng.MarkNotificationsRead(ctx, "usr_publisher", &types.MarkNotificationsReadReq{}); codeOf(err) != "invalid_argument" {
		t.Fatalf("empty mark request %v", err)
	}
	if _, err := eng.MarkNotificationsRead(ctx, "usr_publisher", &types.MarkNotificationsReadReq{Ids: []string{"ntf_1"}, All: true}); codeOf(err) != "invalid_argument" {
		t.Fatalf("both ids and all %v", err)
	}

	// Another user cannot stamp the publisher's rows, not even by guessing ids.
	other, err := eng.MarkNotificationsRead(ctx, "usr_executor", &types.MarkNotificationsReadReq{Ids: []string{"ntf_1", "ntf_2", "ntf_3"}})
	if err != nil || other.ReadCount != 1 {
		t.Fatalf("cross-user mark %+v %v", other, err)
	}
	rows := notificationsFor(t, st, "usr_publisher")
	if len(rows) != 2 || rows[0].ReadAt != nil || rows[1].ReadAt != nil {
		t.Fatalf("publisher rows changed by another user: %+v", rows)
	}

	one, err := eng.MarkNotificationsRead(ctx, "usr_publisher", &types.MarkNotificationsReadReq{Ids: []string{"ntf_1"}})
	if err != nil || one.ReadCount != 1 {
		t.Fatalf("mark one %+v %v", one, err)
	}
	oneAgain, err := eng.MarkNotificationsRead(ctx, "usr_publisher", &types.MarkNotificationsReadReq{Ids: []string{"ntf_1"}})
	if err != nil || oneAgain.ReadCount != 0 {
		t.Fatalf("mark same row twice %+v %v", oneAgain, err)
	}
	count, err := eng.NotificationUnreadCount(ctx, "usr_publisher")
	if err != nil || count.UnreadCount != 1 {
		t.Fatalf("unread after one %+v %v", count, err)
	}
	all, err := eng.MarkNotificationsRead(ctx, "usr_publisher", &types.MarkNotificationsReadReq{All: true})
	if err != nil || all.ReadCount != 1 {
		t.Fatalf("mark all %+v %v", all, err)
	}
	none, err := eng.MarkNotificationsRead(ctx, "usr_publisher", &types.MarkNotificationsReadReq{All: true})
	if err != nil || none.ReadCount != 0 {
		t.Fatalf("mark all twice %+v %v", none, err)
	}
	count, err = eng.NotificationUnreadCount(ctx, "usr_publisher")
	if err != nil || count.UnreadCount != 0 {
		t.Fatalf("unread after all %+v %v", count, err)
	}
	page, err := eng.ListNotifications(ctx, "usr_publisher", &types.ListNotificationsReq{Limit: 20})
	if err != nil || len(page.Items) != 2 {
		t.Fatalf("list after read %+v %v", page, err)
	}
	for _, item := range page.Items {
		if item.ReadAt == nil {
			t.Fatalf("item not marked read: %+v", item)
		}
	}

	// A replayed Idempotency-Key returns the first response without stamping
	// anything else; a different key really does observe zero remaining rows.
	replayNotes := []model.NotificationRecord{
		{ID: "ntf_r1", UserID: "usr_replay", Type: "task.applied", TaskID: "tsk_2", ActorUserID: "usr_a", CreatedAt: base},
		{ID: "ntf_r2", UserID: "usr_replay", Type: "task.awarded", TaskID: "tsk_2", ActorUserID: "usr_b", CreatedAt: base.Add(time.Hour)},
	}
	for _, n := range replayNotes {
		if err := st.Notifications().Insert(ctx, n); err != nil {
			t.Fatal(err)
		}
	}
	first, err := eng.MarkNotificationsRead(ctx, "usr_replay", &types.MarkNotificationsReadReq{
		All: true, IdempotencyKey: "read-all-1",
	})
	if err != nil || first.ReadCount != 2 {
		t.Fatalf("first replay write %+v %v", first, err)
	}
	replay, err := eng.MarkNotificationsRead(ctx, "usr_replay", &types.MarkNotificationsReadReq{
		All: true, IdempotencyKey: "read-all-1",
	})
	if err != nil || replay.ReadCount != first.ReadCount {
		t.Fatalf("idempotent replay %+v %v", replay, err)
	}
	fresh, err := eng.MarkNotificationsRead(ctx, "usr_replay", &types.MarkNotificationsReadReq{
		All: true, IdempotencyKey: "read-all-2",
	})
	if err != nil || fresh.ReadCount != 0 {
		t.Fatalf("fresh key should see no rows %+v %v", fresh, err)
	}
}
