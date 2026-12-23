package engine

import (
	"context"
	"sort"
	"testing"

	"taskgame/internal/model"
	"taskgame/internal/types"
)

// scopeTask creates an open task published by publisher with a unique title.
func scopeTask(t *testing.T, e *Engine, ctx context.Context, publisher, title string) *types.Task {
	t.Helper()
	created, err := e.CreateTask(ctx, publisher, &types.CreateTaskReq{Title: title, Description: "d"})
	if err != nil {
		t.Fatalf("create %s: %v", title, err)
	}
	return created
}

// scopeIDs checks both the page items and the total reported by ListTasks.
func scopeIDs(t *testing.T, page *types.TaskList, err error, want ...string) {
	t.Helper()
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	got := make([]string, 0, len(page.Items))
	for _, item := range page.Items {
		got = append(got, item.Id)
	}
	sort.Strings(got)
	expected := append([]string(nil), want...)
	sort.Strings(expected)
	if len(got) != len(expected) {
		t.Fatalf("items %v (total %d), want %v", got, page.Total, want)
	}
	for i := range expected {
		if got[i] != expected[i] {
			t.Fatalf("items %v (total %d), want %v", got, page.Total, want)
		}
	}
	if page.Total != int64(len(want)) {
		t.Fatalf("total %d, want %d (items %v)", page.Total, len(want), got)
	}
}

func TestListTasksScopePublished(t *testing.T) {
	ctx := context.Background()
	e, _, _ := newEngine(t, 1_000_000)
	mine := scopeTask(t, e, ctx, "usr_me", "published by me")
	theirs := scopeTask(t, e, ctx, "usr_other", "published by other")

	page, err := e.ListTasks(ctx, "usr_me", &types.ListTasksReq{Scope: "published", Limit: 50})
	scopeIDs(t, page, err, mine.Id)

	page, err = e.ListTasks(ctx, "usr_other", &types.ListTasksReq{Scope: "published", Limit: 50})
	scopeIDs(t, page, err, theirs.Id)

	// Anonymous scope requests are rejected before anything is read.
	if _, err = e.ListTasks(ctx, "", &types.ListTasksReq{Scope: "published"}); codeOf(err) != "unauthorized" {
		t.Fatalf("anonymous scope: got %v", err)
	}
	// An unknown scope is a client error even for a signed-in caller.
	if _, err = e.ListTasks(ctx, "usr_me", &types.ListTasksReq{Scope: "unknown"}); codeOf(err) != "invalid_argument" {
		t.Fatalf("unknown scope: got %v", err)
	}
	// With no scope the public market is unchanged.
	page, err = e.ListTasks(ctx, "usr_me", &types.ListTasksReq{Limit: 50})
	scopeIDs(t, page, err, mine.Id, theirs.Id)
}

func TestListTasksScopeAvailable(t *testing.T) {
	ctx := context.Background()
	e, _, _ := newEngine(t, 1_000_000)
	free := scopeTask(t, e, ctx, "usr_other", "available A")
	claimed := scopeTask(t, e, ctx, "usr_other", "available B")
	// My own open task is not claimable by me and must stay out of "available".
	scopeTask(t, e, ctx, "usr_me", "my own task")
	if _, err := e.AcceptTask(ctx, "usr_me", &types.AcceptTaskReq{TaskId: claimed.Id}); err != nil {
		t.Fatal(err)
	}
	after, err := e.GetTask(ctx, claimed.Id)
	if err != nil || after.Status != model.StatusAssigning {
		t.Fatalf("claimed task status: %+v err %v", after, err)
	}

	page, err := e.ListTasks(ctx, "usr_me", &types.ListTasksReq{Scope: "available", Limit: 50})
	scopeIDs(t, page, err, free.Id)

	// A caller-supplied status cannot widen the scope: available always stays
	// in the two stages where applications are accepted (open and assigning).
	for _, status := range []string{model.StatusSettled, model.StatusCancelled, model.StatusActive} {
		page, err = e.ListTasks(ctx, "usr_me", &types.ListTasksReq{Scope: "available", Status: status, Limit: 50})
		scopeIDs(t, page, err, free.Id)
	}

	// A different applicant sees the open task and the assigning one (plus the
	// task I published), because assigning still accepts more candidates.
	page, err = e.ListTasks(ctx, "usr_another", &types.ListTasksReq{Scope: "available", Limit: 50})
	if page == nil || err != nil {
		t.Fatalf("available for another: %v %v", page, err)
	}
	found := map[string]bool{}
	for _, item := range page.Items {
		found[item.Id] = true
	}
	if !found[free.Id] || !found[claimed.Id] {
		t.Fatalf("another applicant missing claimable tasks: %+v", page.Items)
	}
}

func TestListTasksScopeApplied(t *testing.T) {
	ctx := context.Background()
	e, _, _ := newEngine(t, 1_000_000)
	const me, publisher, rival = "usr_me", "usr_publisher", "usr_rival"

	openApplied := scopeTask(t, e, ctx, publisher, "applied open")
	if _, err := e.AcceptTask(ctx, me, &types.AcceptTaskReq{TaskId: openApplied.Id}); err != nil {
		t.Fatal(err)
	}
	// Never applied to: must not leak into applied listings.
	scopeTask(t, e, ctx, publisher, "not applied")

	// Won by me: assigning -> active -> in_review -> settled. It stays in
	// applied until settlement, because applied means an in-progress application.
	win := scopeTask(t, e, ctx, publisher, "applied win")
	if _, err := e.AcceptTask(ctx, me, &types.AcceptTaskReq{TaskId: win.Id}); err != nil {
		t.Fatal(err)
	}
	if _, err := e.AwardTask(ctx, publisher, &types.AwardTaskReq{TaskId: win.Id, UserId: me}); err != nil {
		t.Fatal(err)
	}

	// Lost by me: awarding the rival collapses executor_ids to the winner, so
	// my application is no longer in progress and drops out of applied.
	lost := scopeTask(t, e, ctx, publisher, "applied lost")
	if _, err := e.AcceptTask(ctx, me, &types.AcceptTaskReq{TaskId: lost.Id}); err != nil {
		t.Fatal(err)
	}
	if _, err := e.AcceptTask(ctx, rival, &types.AcceptTaskReq{TaskId: lost.Id}); err != nil {
		t.Fatal(err)
	}
	if _, err := e.AwardTask(ctx, publisher, &types.AwardTaskReq{TaskId: lost.Id, UserId: rival}); err != nil {
		t.Fatal(err)
	}

	// assigning (my application) + active (won task) stay in applied; the lost
	// task, the never-applied task, and the rival's view are excluded.
	page, err := e.ListTasks(ctx, me, &types.ListTasksReq{Scope: "applied", Limit: 50})
	scopeIDs(t, page, err, win.Id, openApplied.Id)
	page, err = e.ListTasks(ctx, rival, &types.ListTasksReq{Scope: "applied", Limit: 50})
	scopeIDs(t, page, err, lost.Id)

	// Status narrows within the applied set.
	page, err = e.ListTasks(ctx, me, &types.ListTasksReq{Scope: "applied", Status: model.StatusAssigning, Limit: 50})
	scopeIDs(t, page, err, openApplied.Id)
	page, err = e.ListTasks(ctx, me, &types.ListTasksReq{Scope: "applied", Status: model.StatusOpen, Limit: 50})
	scopeIDs(t, page, err)
	page, err = e.ListTasks(ctx, me, &types.ListTasksReq{Scope: "applied", Status: model.StatusActive, Limit: 50})
	scopeIDs(t, page, err, win.Id)

	// Completing keeps the task in applied as in_review.
	if _, err = e.CompleteTask(ctx, me, &types.CompleteTaskReq{TaskId: win.Id}); err != nil {
		t.Fatal(err)
	}
	page, err = e.ListTasks(ctx, me, &types.ListTasksReq{Scope: "applied", Limit: 50})
	scopeIDs(t, page, err, win.Id, openApplied.Id)
	page, err = e.ListTasks(ctx, me, &types.ListTasksReq{Scope: "applied", Status: model.StatusInReview, Limit: 50})
	scopeIDs(t, page, err, win.Id)

	// Settling removes it entirely: applied only covers in-progress work.
	if _, err = e.ConfirmTask(ctx, publisher, &types.ConfirmTaskReq{TaskId: win.Id}); err != nil {
		t.Fatal(err)
	}
	page, err = e.ListTasks(ctx, me, &types.ListTasksReq{Scope: "applied", Limit: 50})
	scopeIDs(t, page, err, openApplied.Id)

	// Out-of-progress statuses yield an empty page, not an error.
	for _, status := range []string{model.StatusSettled, model.StatusCancelled} {
		page, err = e.ListTasks(ctx, me, &types.ListTasksReq{Scope: "applied", Status: status, Limit: 50})
		scopeIDs(t, page, err)
	}
}
