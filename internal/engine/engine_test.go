package engine

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"taskgame/internal/biz"
	"taskgame/internal/model"
	"taskgame/internal/store"
	"taskgame/internal/store/sqlite"
	"taskgame/internal/types"
)

type clock struct{ t time.Time }

func (c *clock) Now() time.Time { return c.t }

func newEngine(t *testing.T, initial int64) (*Engine, store.Store, *clock) {
	t.Helper()
	clk := &clock{t: time.Date(2026, 11, 4, 12, 0, 0, 0, time.UTC)}
	dsn := "file:" + filepath.Join(t.TempDir(), "t.db") + "?mode=rwc&_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)&_txlock=immediate"
	st, err := sqlite.Open(dsn, initial)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	return New(st, "credits", WithClock(clk.Now)), st, clk
}

func exclusiveReq(clk *clock) *types.CreateTaskReq {
	return &types.CreateTaskReq{
		Title:       "Translate release notes",
		Description: "Translate the v0.1 notes from Chinese to English.",
	}
}

func codeOf(err error) string {
	var be *biz.Error
	if errors.As(err, &be) {
		return be.Code
	}
	return ""
}

func TestExclusiveHappyPath(t *testing.T) {
	ctx := context.Background()
	eng, st, clk := newEngine(t, 1_000_000)
	req := exclusiveReq(clk)
	req.IdempotencyKey = "create-1"
	created, err := eng.CreateTask(ctx, "usr_publisher", req)
	if err != nil {
		t.Fatal(err)
	}
	if created.Status != model.StatusOpen || created.Id == "" {
		t.Fatalf("created: %+v", created)
	}
	again, err := eng.CreateTask(ctx, "usr_publisher", req)
	if err != nil || again.Id != created.Id {
		t.Fatalf("idempotent create id=%v err=%v", again, err)
	}
	req.Title = "Different title"
	if _, err := eng.CreateTask(ctx, "usr_publisher", req); codeOf(err) != "idempotency_conflict" {
		t.Fatalf("expected idempotency conflict, got %v", err)
	}

	accepted, err := eng.AcceptTask(ctx, "usr_executor", &types.AcceptTaskReq{TaskId: created.Id})
	if err != nil {
		t.Fatal(err)
	}
	if accepted.Status != model.StatusAssigning || len(accepted.ExecutorIds) != 1 || accepted.ExecutorIds[0] != "usr_executor" {
		t.Fatalf("accepted %+v", accepted)
	}
	if _, err := eng.AwardTask(ctx, "usr_publisher", &types.AwardTaskReq{TaskId: created.Id, UserId: "usr_executor"}); err != nil {
		t.Fatal(err)
	}
	completed, err := eng.CompleteTask(ctx, "usr_executor", &types.CompleteTaskReq{TaskId: created.Id})
	if err != nil {
		t.Fatal(err)
	}
	if completed.Status != model.StatusInReview {
		t.Fatalf("completed %+v", completed)
	}
	settled, err := eng.ConfirmTask(ctx, "usr_publisher", &types.ConfirmTaskReq{TaskId: created.Id})
	if err != nil {
		t.Fatal(err)
	}
	if settled.Status != model.StatusSettled {
		t.Fatalf("settled status=%s", settled.Status)
	}
	exec, err := st.Users().Get(ctx, "usr_executor")
	if err != nil {
		t.Fatal(err)
	}
	if exec.Ability != 10 || exec.Integrity != 1 {
		t.Fatalf("executor %+v", exec)
	}
	pub, _ := st.Users().Get(ctx, "usr_publisher")
	if pub.Integrity != 1 || pub.Ability != 0 {
		t.Fatalf("publisher scores %+v", pub)
	}
	scores, err := eng.GetUserScores(ctx, "usr_executor")
	if err != nil || scores.Ability != 10 || len(scores.Recent) != 1 {
		t.Fatalf("scores %+v err %v", scores, err)
	}

	page, err := eng.ListTasks(ctx, "usr_publisher", &types.ListTasksReq{Status: model.StatusSettled, Limit: 10})
	if err != nil || len(page.Items) != 1 || page.NextCursor != nil {
		t.Fatalf("list %+v err %v", page, err)
	}
}
