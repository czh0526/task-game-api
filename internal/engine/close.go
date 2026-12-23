package engine

import (
	"context"
	"net/http"

	"taskgame/internal/biz"
	"taskgame/internal/model"
	"taskgame/internal/store"
	"taskgame/internal/types"
)

// CancelTask closes an open, assigning or active task. There is no escrow, so no refund
// is involved. Once the executor has marked the task in_review, the publisher
// must confirm it instead of cancelling; settled and cancelled are terminal.
func (e *Engine) CancelTask(ctx context.Context, userID string, req *types.CancelTaskReq) (*types.Task, error) {
	return call(e, ctx, userID, http.MethodPost, taskPath(req.TaskId, "cancel"), "", req, func(ctx context.Context, r store.Repos) (*types.Task, error) {
		t, err := loadTask(ctx, r, req.TaskId)
		if err != nil {
			return nil, err
		}
		if t.PublisherID != userID {
			return nil, biz.Forbidden("only the publisher can cancel this task")
		}
		switch t.Status {
		case model.StatusOpen, model.StatusAssigning, model.StatusActive:
		case model.StatusInReview:
			return nil, biz.Conflict("task is awaiting confirmation; confirm it instead of cancelling")
		default:
			return nil, biz.Conflict("task is already " + t.Status)
		}
		now := e.now()
		t.Status = model.StatusCancelled
		t.CancelledAt = &now
		t.UpdatedAt = now
		if err := r.Tasks().Update(ctx, t); err != nil {
			return nil, err
		}
		dto, err := e.dto(ctx, r, t)
		if err != nil {
			return nil, err
		}
		if err := e.emit(ctx, r, parties(t), model.EventTaskCancelled, map[string]any{"task": dto}); err != nil {
			return nil, err
		}
		return dto, nil
	})
}
