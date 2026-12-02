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

func deadline(clk *clock) string {
	return clk.t.Add(7 * 24 * time.Hour).Format(time.RFC3339)
}

func exclusiveReq(clk *clock) *types.CreateTaskReq {
	return &types.CreateTaskReq{
		Title:          "Translate release notes",
		Description:    "Translate the v0.1 notes from Chinese to English.",
		Payment:        types.Payment{Mode: model.PayOneShot, Amount: 500},
		Acceptance:     types.Acceptance{Deadline: deadline(clk), Quality: "Complete translation", ReviewHours: 72},
		AssigneePolicy: types.AssigneePolicy{Type: model.PolicyOpen},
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
	if created.Status != model.StatusDraft || created.Id == "" {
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

	funded, err := eng.FundTask(ctx, "usr_publisher", &types.FundTaskReq{TaskId: created.Id, IdempotencyKey: "fund-1"})
	if err != nil {
		t.Fatal(err)
	}
	if funded.Status != model.StatusOpen || funded.Escrow == nil || funded.Escrow.Held != 500 {
		t.Fatalf("funded: %+v", funded.Escrow)
	}
	replay, err := eng.FundTask(ctx, "usr_publisher", &types.FundTaskReq{TaskId: created.Id, IdempotencyKey: "fund-1"})
	if err != nil || replay.Status != model.StatusOpen {
		t.Fatal(err)
	}
	pub, err := st.Users().Get(ctx, "usr_publisher")
	if err != nil || pub.Balance != 999_500 {
		t.Fatalf("publisher balance %v err %v", pub.Balance, err)
	}

	accepted, err := eng.AcceptTask(ctx, "usr_executor", &types.AcceptTaskReq{TaskId: created.Id})
	if err != nil {
		t.Fatal(err)
	}
	if accepted.Status != model.StatusActive || len(accepted.ExecutorIds) != 1 {
		t.Fatalf("accepted %+v", accepted)
	}
	submitted, err := eng.SubmitTask(ctx, "usr_executor", &types.SubmitTaskReq{
		TaskId: created.Id, Payload: map[string]any{"body": "translated"}, Note: "done",
	})
	if err != nil {
		t.Fatal(err)
	}
	if submitted.Status != model.StatusInReview || submitted.ReviewDeadline == nil {
		t.Fatalf("submitted %+v", submitted.Status)
	}
	settled, err := eng.ConfirmTask(ctx, "usr_publisher", &types.ConfirmTaskReq{TaskId: created.Id})
	if err != nil {
		t.Fatal(err)
	}
	if settled.Status != model.StatusSettled || settled.Escrow.Held != 0 {
		t.Fatalf("settled status=%s held=%d", settled.Status, settled.Escrow.Held)
	}
	exec, err := st.Users().Get(ctx, "usr_executor")
	if err != nil {
		t.Fatal(err)
	}
	if exec.Balance != 1_000_500 || exec.Ability != 10 || exec.Integrity != 1 {
		t.Fatalf("executor %+v", exec)
	}
	pub, _ = st.Users().Get(ctx, "usr_publisher")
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

func TestDisputeFreezesEscrow(t *testing.T) {
	ctx := context.Background()
	eng, _, clk := newEngine(t, 1_000_000)
	created, err := eng.CreateTask(ctx, "usr_publisher", exclusiveReq(clk))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := eng.FundTask(ctx, "usr_publisher", &types.FundTaskReq{TaskId: created.Id}); err != nil {
		t.Fatal(err)
	}
	if _, err := eng.AcceptTask(ctx, "usr_executor", &types.AcceptTaskReq{TaskId: created.Id}); err != nil {
		t.Fatal(err)
	}
	if _, err := eng.SubmitTask(ctx, "usr_executor", &types.SubmitTaskReq{TaskId: created.Id, Payload: map[string]any{"x": 1}}); err != nil {
		t.Fatal(err)
	}
	disputed, err := eng.DisputeTask(ctx, "usr_publisher", &types.DisputeTaskReq{TaskId: created.Id, Reason: "incomplete"})
	if err != nil {
		t.Fatal(err)
	}
	if disputed.Status != model.StatusDisputed || disputed.Escrow.Held != 500 {
		t.Fatalf("disputed %+v", disputed)
	}
	frozen := false
	for _, e := range disputed.Escrow.Entries {
		if e.Type == model.EscrowFreeze && e.Amount == 500 {
			frozen = true
		}
	}
	if !frozen {
		t.Fatalf("missing freeze entry: %+v", disputed.Escrow.Entries)
	}
	if _, err := eng.ConfirmTask(ctx, "usr_publisher", &types.ConfirmTaskReq{TaskId: created.Id}); codeOf(err) != "conflict" {
		t.Fatalf("confirm after dispute: %v", err)
	}
}

func TestAutoSettleExclusive(t *testing.T) {
	ctx := context.Background()
	eng, _, clk := newEngine(t, 1_000_000)
	req := exclusiveReq(clk)
	req.Acceptance.ReviewHours = 1
	created, err := eng.CreateTask(ctx, "usr_publisher", req)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := eng.FundTask(ctx, "usr_publisher", &types.FundTaskReq{TaskId: created.Id}); err != nil {
		t.Fatal(err)
	}
	if _, err := eng.AcceptTask(ctx, "usr_executor", &types.AcceptTaskReq{TaskId: created.Id}); err != nil {
		t.Fatal(err)
	}
	if _, err := eng.SubmitTask(ctx, "usr_executor", &types.SubmitTaskReq{TaskId: created.Id, Payload: map[string]any{"v": 1}}); err != nil {
		t.Fatal(err)
	}
	if n, err := eng.AutoSettleDue(ctx); err != nil || n != 0 {
		t.Fatalf("early auto n=%d err=%v", n, err)
	}
	clk.t = clk.t.Add(2 * time.Hour)
	n, err := eng.AutoSettleDue(ctx)
	if err != nil || n != 1 {
		t.Fatalf("auto n=%d err=%v", n, err)
	}
	got, err := eng.GetTask(ctx, created.Id)
	if err != nil || got.Status != model.StatusSettled {
		t.Fatalf("status %+v err %v", got, err)
	}
}

func TestMilestoneReleases(t *testing.T) {
	ctx := context.Background()
	eng, st, clk := newEngine(t, 1_000_000)
	req := exclusiveReq(clk)
	req.Payment = types.Payment{
		Mode:   model.PayMilestone,
		Amount: 500,
		Milestones: []types.Milestone{
			{Id: "m1", Amount: 200, Condition: "draft"},
			{Id: "m2", Amount: 300, Condition: "final"},
		},
	}
	created, err := eng.CreateTask(ctx, "usr_publisher", req)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := eng.FundTask(ctx, "usr_publisher", &types.FundTaskReq{TaskId: created.Id}); err != nil {
		t.Fatal(err)
	}
	if _, err := eng.AcceptTask(ctx, "usr_executor", &types.AcceptTaskReq{TaskId: created.Id}); err != nil {
		t.Fatal(err)
	}
	if _, err := eng.SubmitTask(ctx, "usr_executor", &types.SubmitTaskReq{TaskId: created.Id, MilestoneId: "m1", Payload: map[string]any{"step": 1}}); err != nil {
		t.Fatal(err)
	}
	mid, err := eng.ConfirmTask(ctx, "usr_publisher", &types.ConfirmTaskReq{TaskId: created.Id, MilestoneId: "m1"})
	if err != nil {
		t.Fatal(err)
	}
	if mid.Status != model.StatusActive || mid.Escrow.Held != 300 {
		t.Fatalf("partial %+v held %d", mid.Status, mid.Escrow.Held)
	}
	exec, _ := st.Users().Get(ctx, "usr_executor")
	if exec.Ability != 0 || exec.Balance != 1_000_200 {
		t.Fatalf("partial scores %+v", exec)
	}
	if _, err := eng.SubmitTask(ctx, "usr_executor", &types.SubmitTaskReq{TaskId: created.Id, MilestoneId: "m2", Payload: map[string]any{"step": 2}}); err != nil {
		t.Fatal(err)
	}
	done, err := eng.ConfirmTask(ctx, "usr_publisher", &types.ConfirmTaskReq{TaskId: created.Id, MilestoneId: "m2"})
	if err != nil {
		t.Fatal(err)
	}
	if done.Status != model.StatusSettled || done.Escrow.Held != 0 {
		t.Fatalf("final %+v", done)
	}
	exec, _ = st.Users().Get(ctx, "usr_executor")
	if exec.Balance != 1_000_500 || exec.Ability != 10 || exec.Integrity != 1 {
		t.Fatalf("final executor %+v", exec)
	}
}

func TestInsufficientCredits(t *testing.T) {
	ctx := context.Background()
	eng, _, clk := newEngine(t, 100)
	req := exclusiveReq(clk)
	req.Payment.Amount = 500
	created, err := eng.CreateTask(ctx, "usr_publisher", req)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := eng.FundTask(ctx, "usr_publisher", &types.FundTaskReq{TaskId: created.Id}); codeOf(err) != "insufficient_credits" {
		t.Fatalf("fund: %v", err)
	}
	got, err := eng.GetTask(ctx, created.Id)
	if err != nil || got.Status != model.StatusDraft {
		t.Fatalf("still draft? %+v %v", got, err)
	}
}
