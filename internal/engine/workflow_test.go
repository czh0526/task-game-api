package engine

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"taskgame/internal/model"
	"taskgame/internal/store"
	"taskgame/internal/store/sqlite"
	"taskgame/internal/types"
)

func newEngineWith(t *testing.T, initial int64, opts ...Option) (*Engine, store.Store, *clock) {
	t.Helper()
	clk := &clock{t: time.Date(2026, 11, 4, 12, 0, 0, 0, time.UTC)}
	dsn := "file:" + filepath.Join(t.TempDir(), "t.db") + "?mode=rwc&_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)&_txlock=immediate"
	st, err := sqlite.Open(dsn, initial)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	all := append([]Option{WithClock(clk.Now)}, opts...)
	return New(st, "credits", all...), st, clk
}

func TestCancelOpenAndTaskChat(t *testing.T) {
	ctx := context.Background()
	eng, _, clk := newEngine(t, 1_000_000)
	created, err := eng.CreateTask(ctx, "usr_publisher", exclusiveReq(clk))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := eng.CancelTask(ctx, "usr_executor", &types.CancelTaskReq{TaskId: created.Id}); codeOf(err) != "forbidden" {
		t.Fatalf("executor cancel: %v", err)
	}
	cancelled, err := eng.CancelTask(ctx, "usr_publisher", &types.CancelTaskReq{TaskId: created.Id})
	if err != nil || cancelled.Status != model.StatusCancelled {
		t.Fatalf("open cancel %+v err %v", cancelled, err)
	}
	if _, err := eng.CancelTask(ctx, "usr_publisher", &types.CancelTaskReq{TaskId: created.Id}); codeOf(err) != "conflict" {
		t.Fatalf("second cancel %v", err)
	}

	created, err = eng.CreateTask(ctx, "usr_publisher", exclusiveReq(clk))
	if err != nil {
		t.Fatal(err)
	}
	accepted, err := eng.AcceptTask(ctx, "usr_executor", &types.AcceptTaskReq{TaskId: created.Id})
	if err != nil {
		t.Fatal(err)
	}
	if accepted.Status != model.StatusActive || len(accepted.ExecutorIds) != 1 {
		t.Fatalf("accepted %+v", accepted)
	}
	listed, err := eng.ListChats(ctx, "usr_publisher", created.Id)
	if err != nil || len(listed.Items) != 1 || listed.Items[0].Type != model.ChatTask {
		t.Fatalf("task chat list %+v err %v", listed, err)
	}
	chatID := listed.Items[0].Id
	chat, err := eng.GetChat(ctx, "usr_executor", chatID)
	if err != nil || chat.TaskId == nil || *chat.TaskId != created.Id || chat.Type != model.ChatTask {
		t.Fatalf("bound chat %+v err %v", chat, err)
	}
	// The publisher must stay a member of the task chat after acceptance so
	// both sides can discuss the work.
	publisherChat, err := eng.GetChat(ctx, "usr_publisher", chatID)
	if err != nil || publisherChat.Id != chatID {
		t.Fatalf("publisher chat membership %+v err %v", publisherChat, err)
	}
	if _, err := eng.GetChat(ctx, "usr_other", chatID); codeOf(err) != "forbidden" {
		t.Fatalf("stranger chat %v", err)
	}
	page, err := eng.ListMessages(ctx, "usr_executor", &types.ListMessagesReq{ChatId: chatID, Limit: 10})
	if err != nil || len(page.Items) != 0 {
		t.Fatalf("empty history %+v %v", page, err)
	}
	if _, err := eng.PostMessage(ctx, "usr_executor", &types.PostMessageReq{ChatId: chatID, Type: "text", Text: "hello"}); err != nil {
		t.Fatal(err)
	}
	if _, err := eng.PostMessage(ctx, "usr_executor", &types.PostMessageReq{ChatId: chatID, Type: "text", Text: "again"}); err != nil {
		t.Fatal(err)
	}
	page, err = eng.ListMessages(ctx, "usr_executor", &types.ListMessagesReq{ChatId: chatID, Limit: 1})
	if err != nil || len(page.Items) != 1 || page.Items[0].Text != "hello" || page.NextCursor == nil {
		t.Fatalf("page %+v err %v", page, err)
	}
	if _, err := eng.PostMessage(ctx, "usr_publisher", &types.PostMessageReq{ChatId: chatID, Type: "text", Text: "publisher reply"}); err != nil {
		t.Fatalf("publisher post: %v", err)
	}

	cancelled, err = eng.CancelTask(ctx, "usr_publisher", &types.CancelTaskReq{TaskId: created.Id})
	if err != nil || cancelled.Status != model.StatusCancelled {
		t.Fatalf("active cancel %+v err %v", cancelled, err)
	}
	if _, err := eng.CancelTask(ctx, "usr_publisher", &types.CancelTaskReq{TaskId: created.Id}); codeOf(err) != "conflict" {
		t.Fatalf("second cancel %v", err)
	}
}

func TestCompleteThenConfirm(t *testing.T) {
	ctx := context.Background()
	eng, _, clk := newEngine(t, 1_000_000)
	created, err := eng.CreateTask(ctx, "usr_publisher", exclusiveReq(clk))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := eng.AcceptTask(ctx, "usr_executor", &types.AcceptTaskReq{TaskId: created.Id}); err != nil {
		t.Fatal(err)
	}
	if _, err := eng.CompleteTask(ctx, "usr_other", &types.CompleteTaskReq{TaskId: created.Id}); codeOf(err) != "forbidden" {
		t.Fatalf("non-executor complete %v", err)
	}
	completed, err := eng.CompleteTask(ctx, "usr_executor", &types.CompleteTaskReq{TaskId: created.Id})
	if err != nil || completed.Status != model.StatusInReview {
		t.Fatalf("complete %+v err %v", completed, err)
	}
	if _, err := eng.CompleteTask(ctx, "usr_executor", &types.CompleteTaskReq{TaskId: created.Id}); codeOf(err) != "conflict" {
		t.Fatalf("second complete %v", err)
	}
	if _, err := eng.ConfirmTask(ctx, "usr_executor", &types.ConfirmTaskReq{TaskId: created.Id}); codeOf(err) != "forbidden" {
		t.Fatalf("executor confirm %v", err)
	}
	settled, err := eng.ConfirmTask(ctx, "usr_publisher", &types.ConfirmTaskReq{TaskId: created.Id})
	if err != nil || settled.Status != model.StatusSettled {
		t.Fatalf("confirm %+v err %v", settled, err)
	}
	if _, err := eng.ConfirmTask(ctx, "usr_publisher", &types.ConfirmTaskReq{TaskId: created.Id}); codeOf(err) != "conflict" {
		t.Fatalf("second confirm %v", err)
	}
}

// TestCompleteAndConfirmRejectWrongStates replaces the old milestone/revision
// target test: there are no submissions or milestones now, only a five-state
// flow that must reject out-of-order transitions.
func TestCompleteAndConfirmRejectWrongStates(t *testing.T) {
	ctx := context.Background()
	eng, _, clk := newEngine(t, 1_000_000)
	created, err := eng.CreateTask(ctx, "usr_publisher", exclusiveReq(clk))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := eng.CompleteTask(ctx, "usr_executor", &types.CompleteTaskReq{TaskId: created.Id}); codeOf(err) != "conflict" {
		t.Fatalf("complete open task %v", err)
	}
	if _, err := eng.ConfirmTask(ctx, "usr_publisher", &types.ConfirmTaskReq{TaskId: created.Id}); codeOf(err) != "conflict" {
		t.Fatalf("confirm open task %v", err)
	}
	if _, err := eng.AcceptTask(ctx, "usr_executor", &types.AcceptTaskReq{TaskId: created.Id}); err != nil {
		t.Fatal(err)
	}
	if _, err := eng.ConfirmTask(ctx, "usr_publisher", &types.ConfirmTaskReq{TaskId: created.Id}); codeOf(err) != "conflict" {
		t.Fatalf("confirm active task %v", err)
	}
	if _, err := eng.AcceptTask(ctx, "usr_other", &types.AcceptTaskReq{TaskId: created.Id}); codeOf(err) != "conflict" {
		t.Fatalf("accept active task %v", err)
	}
	if _, err := eng.CompleteTask(ctx, "usr_executor", &types.CompleteTaskReq{TaskId: created.Id}); err != nil {
		t.Fatal(err)
	}
	if _, err := eng.AcceptTask(ctx, "usr_other", &types.AcceptTaskReq{TaskId: created.Id}); codeOf(err) != "conflict" {
		t.Fatalf("accept in-review task %v", err)
	}
	if _, err := eng.ConfirmTask(ctx, "usr_publisher", &types.ConfirmTaskReq{TaskId: created.Id}); err != nil {
		t.Fatal(err)
	}
	if _, err := eng.AcceptTask(ctx, "usr_other", &types.AcceptTaskReq{TaskId: created.Id}); codeOf(err) != "conflict" {
		t.Fatalf("accept settled task %v", err)
	}
}
