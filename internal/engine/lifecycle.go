package engine

import (
	"context"
	"net/http"

	"taskgame/internal/biz"
	"taskgame/internal/id"
	"taskgame/internal/model"
	"taskgame/internal/notify"
	"taskgame/internal/store"
	"taskgame/internal/types"
)

// AcceptTask adds a candidate to a task awaiting applications. Any user except
// the publisher may apply: the first acceptance moves an open task to
// assigning, later acceptances keep it assigning, and the user is appended to
// executor_ids as a candidate. The task chat is bound to them. The publisher
// receives a task.applied SSE signal once the transaction commits. There is no
// invitation or assignment policy.
func (e *Engine) AcceptTask(ctx context.Context, userID string, req *types.AcceptTaskReq) (*types.Task, error) {
	// applied is set only when fn actually runs. An idempotent replay returns
	// the cached response without entering the transaction and must not notify
	// the publisher a second time.
	var applied *types.Task
	out, err := call(e, ctx, userID, http.MethodPost, taskPath(req.TaskId, "accept"), "", req, func(ctx context.Context, r store.Repos) (*types.Task, error) {
		t, err := loadTask(ctx, r, req.TaskId)
		if err != nil {
			return nil, err
		}
		if userID == t.PublisherID {
			return nil, biz.Forbidden("publisher cannot accept their own task")
		}
		if t.Status != model.StatusOpen && t.Status != model.StatusAssigning {
			return nil, biz.Conflict("task is not open for acceptance")
		}
		if contains(t.ExecutorIDs, userID) {
			return nil, biz.Conflict("you already accepted this task")
		}
		if _, err := r.Users().Ensure(ctx, userID, e.now()); err != nil {
			return nil, err
		}
		t.ExecutorIDs = append(t.ExecutorIDs, userID)
		// The first candidate moves the task from open to assigning; the
		// publisher's award is what activates it.
		if t.Status == model.StatusOpen {
			t.Status = model.StatusAssigning
		}
		chat, err := e.bindTaskChat(ctx, r, &t, userID)
		if err != nil {
			return nil, err
		}
		if t.ChatID == "" {
			t.ChatID = chat.ID
		}
		now := e.now()
		t.UpdatedAt = now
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
		// Persist the notification inside fn so an idempotent replay never
		// writes it twice. Like score events, the record is routed to the
		// recipient's user shard, which may be a different cell/domain shard
		// than this task's transaction: that cross-shard write is best effort
		// and synchronous, NOT atomic with the task. A failure is deliberately
		// ignored so an auxiliary notification can never roll back the accept.
		_ = r.Notifications().Insert(ctx, model.NotificationRecord{
			ID:          id.New("ntf_"),
			UserID:      t.PublisherID,
			Type:        notify.SignalTaskApplied,
			TaskID:      t.ID,
			ActorUserID: userID,
			CreatedAt:   now,
		})
		applied = dto
		return dto, nil
	})
	if err != nil {
		return nil, err
	}
	// Notify only after the transaction committed, so a client that re-reads
	// the task immediately sees the new candidate.
	if applied != nil {
		e.publishTaskSignal([]string{applied.PublisherId}, notify.SignalTaskApplied, applied.Id, userID)
	}
	return out, nil
}

// CompleteTask moves an active task to in_review. Only one of its executors
// may mark it complete; no submission payload or milestone is recorded.
func (e *Engine) CompleteTask(ctx context.Context, userID string, req *types.CompleteTaskReq) (*types.Task, error) {
	return call(e, ctx, userID, http.MethodPost, taskPath(req.TaskId, "complete"), "", req, func(ctx context.Context, r store.Repos) (*types.Task, error) {
		t, err := loadTask(ctx, r, req.TaskId)
		if err != nil {
			return nil, err
		}
		if t.Status != model.StatusActive {
			return nil, biz.Conflict("task is not active")
		}
		if !contains(t.ExecutorIDs, userID) {
			return nil, biz.Forbidden("only an executor can complete this task")
		}
		t.Status = model.StatusInReview
		t.UpdatedAt = e.now()
		if err := r.Tasks().Update(ctx, t); err != nil {
			return nil, err
		}
		dto, err := e.dto(ctx, r, t)
		if err != nil {
			return nil, err
		}
		if err := e.emit(ctx, r, parties(t), model.EventTaskCompleted, map[string]any{"task": dto}); err != nil {
			return nil, err
		}
		return dto, nil
	})
}
