package engine

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"taskgame/internal/biz"
	"taskgame/internal/compensation"
	"taskgame/internal/id"
	"taskgame/internal/model"
	"taskgame/internal/store"
	"taskgame/internal/types"
)

// FundTask holds payment.amount from the publisher and moves draft → open.
func (e *Engine) FundTask(ctx context.Context, userID string, req *types.FundTaskReq) (*types.Task, error) {
	// Cross-domain saga journaling (opt-in). When the user/task domains are
	// physically split, call() can no longer keep the balance deduction and
	// escrow insert in one physical transaction. The saga records the intent
	// before the operation; the background reconciler finishes or compensates
	// it after a crash. In co-located mode this is a cheap, inert marker.
	var sagaID, escrowID, entryID string
	created := e.now().UTC()
	if e.comp != nil {
		escrowID, entryID = id.New("esc_"), id.New("ent_")
		sagaID = "fund_" + req.TaskId
		// Record the intent before money moves. Begin is idempotent (INSERT
		// IGNORE), so an idem replay of FundTask does not duplicate the saga.
		if berr := e.comp.Begin(ctx, compensation.Record{
			ID: sagaID, Kind: compensation.KindFundHold, UserID: userID, TaskID: req.TaskId,
			State: compensation.StatePending,
			Payload: compensation.MarshalPayload(compensation.FundPayload{
				UserID: userID, TaskID: req.TaskId, EscrowID: escrowID, EntryID: entryID,
				Currency: e.currency, CreatedAtUTC: created.Format(time.RFC3339Nano),
			}),
		}); berr != nil {
			return nil, berr
		}
	}
	dto, callErr := call(e, ctx, userID, http.MethodPost, taskPath(req.TaskId, "fund"), req.IdempotencyKey, req, func(ctx context.Context, r store.Repos) (*types.Task, error) {
		t, err := loadTask(ctx, r, req.TaskId)
		if err != nil {
			return nil, err
		}
		if t.PublisherID != userID {
			return nil, biz.Forbidden("only the publisher can fund this task")
		}
		if t.Status != model.StatusDraft {
			return nil, biz.Conflict("task is not a draft")
		}
		if _, err := r.Users().Ensure(ctx, userID, e.now()); err != nil {
			return nil, err
		}
		if err := r.Users().AddBalance(ctx, userID, -t.Payment.Amount); err != nil {
			if errors.Is(err, store.ErrInsufficient) {
				return nil, biz.Insufficient("publisher balance cannot cover the escrow hold")
			}
			return nil, err
		}
		now := e.now()
		if escrowID == "" {
			escrowID, entryID = id.New("esc_"), id.New("ent_")
		}
		acc := model.EscrowAccount{
			ID: escrowID, TaskID: t.ID, Held: t.Payment.Amount, Currency: e.currency,
		}
		if err := r.Escrow().Insert(ctx, acc); err != nil {
			return nil, err
		}
		entry := model.EscrowEntry{
			ID: entryID, EscrowID: acc.ID, Type: model.EscrowHold, Amount: t.Payment.Amount, CreatedAt: now,
		}
		if err := r.Escrow().InsertEntry(ctx, entry); err != nil {
			return nil, err
		}
		t.EscrowID = acc.ID
		t.Status = model.StatusOpen
		t.FundedAt = &now
		chat, err := e.bindTaskChat(ctx, r, &t, t.PublisherID)
		if err != nil {
			return nil, err
		}
		t.ChatID = chat.ID
		t.UpdatedAt = now
		if err := r.Tasks().Update(ctx, t); err != nil {
			return nil, err
		}
		if err := e.inviteSpecificOnFund(ctx, r, t); err != nil {
			return nil, err
		}
		dto, err := e.dto(ctx, r, t)
		if err != nil {
			return nil, err
		}
		if err := e.emit(ctx, r, parties(t), model.EventTaskFunded, map[string]any{"task": dto}); err != nil {
			return nil, err
		}
		if err := e.emit(ctx, r, parties(t), model.EventEscrowHold, map[string]any{"task": dto, "entry": toEntry(entry)}); err != nil {
			return nil, err
		}
		return dto, nil
	})

	// Close the journal. call() is atomic in co-located mode: on success the
	// money is held, on failure it rolled back, so in both cases the recorded
	// intent is resolved and the reconciler has nothing left to do. If the
	// process crashed inside call(), the saga stays pending and the reconciler
	// replays the idempotent FundHoldHandler (or compensates it).
	if e.comp != nil {
		_ = e.comp.Complete(ctx, sagaID)
	}
	return dto, callErr
}

// AcceptTask moves an open task to active with a single executor.
func (e *Engine) AcceptTask(ctx context.Context, userID string, req *types.AcceptTaskReq) (*types.Task, error) {
	return call(e, ctx, userID, http.MethodPost, taskPath(req.TaskId, "accept"), req.IdempotencyKey, req, func(ctx context.Context, r store.Repos) (*types.Task, error) {
		t, err := loadTask(ctx, r, req.TaskId)
		if err != nil {
			return nil, err
		}
		if userID == t.PublisherID {
			return nil, biz.Forbidden("publisher cannot accept their own task")
		}
		if t.Status != model.StatusOpen {
			return nil, biz.Conflict("task is not open for acceptance")
		}
		if contains(t.ExecutorIDs, userID) {
			return nil, biz.Conflict("you already accepted this task")
		}
		if len(t.ExecutorIDs) > 0 {
			return nil, biz.Conflict("task already has an executor")
		}
		ability, err := e.abilityOf(ctx, r, userID)
		if err != nil {
			return nil, err
		}
		inv, err := r.Invites().Find(ctx, t.ID, userID)
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			return nil, err
		}
		var invite *model.Invite
		if err == nil {
			invite = &inv
		}
		if err := e.allowAccept(ctx, r, t, userID, ability, invite); err != nil {
			return nil, err
		}
		t.ExecutorIDs = []string{userID}
		t.Status = model.StatusActive
		if _, err := r.Users().Ensure(ctx, userID, e.now()); err != nil {
			return nil, err
		}
		chat, err := e.bindTaskChat(ctx, r, &t, userID)
		if err != nil {
			return nil, err
		}
		if t.ChatID == "" {
			t.ChatID = chat.ID
		}
		if err := e.markInviteAccepted(ctx, r, t.ID, userID); err != nil {
			return nil, err
		}
		t.UpdatedAt = e.now()
		if err := r.Tasks().Update(ctx, t); err != nil {
			return nil, err
		}
		dto, err := e.dto(ctx, r, t)
		if err != nil {
			return nil, err
		}
		if err := e.emit(ctx, r, parties(t), model.EventTaskAccepted, map[string]any{"task": dto}); err != nil {
			return nil, err
		}
		return dto, nil
	})
}

func (e *Engine) abilityOf(ctx context.Context, r store.Repos, userID string) (int64, error) {
	u, err := r.Users().Get(ctx, userID)
	if errors.Is(err, store.ErrNotFound) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	return u.Ability, nil
}

func checkPolicy(t model.Task, userID string, ability int64) error {
	switch t.AssigneePolicy.Type {
	case model.PolicySpecific:
		if !contains(t.AssigneePolicy.UserIDs, userID) {
			return biz.Forbidden("you are not on the assignee list")
		}
	case model.PolicyCriteria:
		if t.AssigneePolicy.MinAbility != nil && ability < *t.AssigneePolicy.MinAbility {
			return biz.Forbidden("ability score is below the task minimum")
		}
	case model.PolicyOpen:
	default:
		return biz.Invalid("invalid assignee policy")
	}
	return nil
}

// SubmitTask moves active → in_review and starts the review clock (default 72h).
func (e *Engine) SubmitTask(ctx context.Context, userID string, req *types.SubmitTaskReq) (*types.Task, error) {
	return call(e, ctx, userID, http.MethodPost, taskPath(req.TaskId, "submit"), req.IdempotencyKey, req, func(ctx context.Context, r store.Repos) (*types.Task, error) {
		t, err := loadTask(ctx, r, req.TaskId)
		if err != nil {
			return nil, err
		}
		if !contains(t.ExecutorIDs, userID) {
			return nil, biz.Forbidden("only an executor can submit")
		}
		if err := submissionWindow(t); err != nil {
			return nil, err
		}
		milestoneID := trim(req.MilestoneId)
		if t.Payment.Mode == model.PayMilestone {
			if milestoneID == "" {
				return nil, biz.Invalid("milestone_id is required")
			}
			idx := milestoneIndex(t, milestoneID)
			if idx < 0 {
				return nil, biz.Invalid("unknown milestone_id")
			}
			if t.Payment.Milestones[idx].Status != model.MilestonePending {
				return nil, biz.Conflict("milestone is not pending")
			}
			for _, m := range t.Payment.Milestones {
				if m.Status == model.MilestoneSubmitted {
					return nil, biz.Conflict("a milestone is already in review")
				}
			}
		} else if milestoneID != "" {
			return nil, biz.Invalid("milestone_id is only valid for milestone payments")
		}
		if req.Payload == nil {
			return nil, biz.Invalid("payload is required")
		}
		raw, err := json.Marshal(req.Payload)
		if err != nil || string(raw) == "null" || len(raw) == 0 || raw[0] != '{' {
			return nil, biz.Invalid("payload must be a JSON object")
		}
		if len(raw) > 256*1024 {
			return nil, biz.Invalid("payload is too large")
		}
		note := trim(req.Note)
		if len(note) > 2000 {
			return nil, biz.Invalid("note is too long")
		}
		subs, err := r.Submissions().ListByTask(ctx, t.ID)
		if err != nil {
			return nil, err
		}
		for _, s := range subs {
			if s.MilestoneID == milestoneID && submissionCurrent(s) {
				return nil, biz.Conflict("delivery already submitted")
			}
		}
		now := e.now()
		sub := model.Submission{
			ID: id.New("sub_"), TaskID: t.ID, MilestoneID: milestoneID, ExecutorID: userID,
			Payload: json.RawMessage(raw), Note: note,
			Status: submissionStatusCurrent, CreatedAt: now,
		}
		if err := r.Submissions().Insert(ctx, sub); err != nil {
			return nil, err
		}
		if milestoneID != "" {
			t.Payment.Milestones[milestoneIndex(t, milestoneID)].Status = model.MilestoneSubmitted
		}
		e.armReview(&t)
		t.Status = model.StatusInReview
		t.UpdatedAt = now
		if err := r.Tasks().Update(ctx, t); err != nil {
			return nil, err
		}
		dto, err := e.dto(ctx, r, t)
		if err != nil {
			return nil, err
		}
		data := map[string]any{
			"task":          dto,
			"submission_id": sub.ID,
			"submission": map[string]any{
				"id":           sub.ID,
				"milestone_id": sub.MilestoneID,
				"executor_id":  sub.ExecutorID,
				"payload":      sub.Payload,
				"note":         sub.Note,
			},
		}
		if err := e.emit(ctx, r, parties(t), model.EventTaskSubmitted, data); err != nil {
			return nil, err
		}
		if t.Status == model.StatusInReview {
			if err := e.emit(ctx, r, parties(t), model.EventTaskInReview, data); err != nil {
				return nil, err
			}
		}
		return dto, nil
	})
}

func submissionWindow(t model.Task) error {
	if t.Status != model.StatusActive {
		return biz.Conflict("task is not active")
	}
	return nil
}

func milestoneIndex(t model.Task, id string) int {
	for i, m := range t.Payment.Milestones {
		if m.ID == id {
			return i
		}
	}
	return -1
}

// DisputeTask freezes the remaining escrow and moves in_review → disputed.
func (e *Engine) DisputeTask(ctx context.Context, userID string, req *types.DisputeTaskReq) (*types.Task, error) {
	return call(e, ctx, userID, http.MethodPost, taskPath(req.TaskId, "dispute"), req.IdempotencyKey, req, func(ctx context.Context, r store.Repos) (*types.Task, error) {
		reason := trim(req.Reason)
		if reason == "" || len(reason) > 2000 {
			return nil, biz.Invalid("reason is required and must be at most 2000 characters")
		}
		t, err := loadTask(ctx, r, req.TaskId)
		if err != nil {
			return nil, err
		}
		if t.Status != model.StatusInReview {
			return nil, biz.Conflict("task is not in review")
		}
		if userID != t.PublisherID && !contains(t.ExecutorIDs, userID) {
			return nil, biz.Forbidden("only the publisher or an executor can dispute")
		}
		if t.EscrowID == "" {
			return nil, biz.Conflict("task has no escrow")
		}
		acc, err := r.Escrow().LockByTask(ctx, t.ID)
		if err != nil {
			return nil, err
		}
		if acc.Frozen > 0 {
			return nil, biz.Conflict("escrow is already frozen")
		}
		now := e.now()
		acc.Frozen = acc.Held
		if acc.Held > 0 {
			entry := model.EscrowEntry{
				ID: id.New("ent_"), EscrowID: acc.ID, Type: model.EscrowFreeze, Amount: acc.Held, CreatedAt: now,
			}
			if err := r.Escrow().InsertEntry(ctx, entry); err != nil {
				return nil, err
			}
		}
		if err := saveEscrow(ctx, r, acc); err != nil {
			return nil, err
		}
		for i := range t.Payment.Milestones {
			if t.Payment.Milestones[i].Status == model.MilestoneSubmitted {
				t.Payment.Milestones[i].Status = model.MilestoneDisputed
			}
		}
		t.Status = model.StatusDisputed
		t.DisputeReason = reason
		t.Resolve = model.ResolveState{}
		clearReview(&t)
		t.UpdatedAt = now
		if err := r.Tasks().Update(ctx, t); err != nil {
			return nil, err
		}
		dto, err := e.dto(ctx, r, t)
		if err != nil {
			return nil, err
		}
		if err := e.emit(ctx, r, parties(t), model.EventTaskDisputed, map[string]any{"task": dto, "reason": reason}); err != nil {
			return nil, err
		}
		return dto, nil
	})
}
