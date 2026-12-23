package engine

import (
	"context"
	"net/http"

	"taskgame/internal/biz"
	"taskgame/internal/model"
	"taskgame/internal/store"
	"taskgame/internal/types"
)

// ConfirmTask settles an in_review task. Only the publisher may confirm; the
// task moves to settled with no funds involved. Scores are still recorded for
// the publisher and executors.
func (e *Engine) ConfirmTask(ctx context.Context, userID string, req *types.ConfirmTaskReq) (*types.Task, error) {
	return call(e, ctx, userID, http.MethodPost, taskPath(req.TaskId, "confirm"), "", req, func(ctx context.Context, r store.Repos) (*types.Task, error) {
		t, err := loadTask(ctx, r, req.TaskId)
		if err != nil {
			return nil, err
		}
		if t.Status != model.StatusInReview {
			return nil, biz.Conflict("task is not in review")
		}
		if t.PublisherID != userID {
			return nil, biz.Forbidden("only the publisher can confirm")
		}
		t.Status = model.StatusSettled
		t.UpdatedAt = e.now()
		if err := r.Tasks().Update(ctx, t); err != nil {
			return nil, err
		}
		dto, err := e.dto(ctx, r, t)
		if err != nil {
			return nil, err
		}
		if err := e.emit(ctx, r, parties(t), model.EventTaskSettled, map[string]any{"task": dto}); err != nil {
			return nil, err
		}
		// Reward the executors for the work and the publisher for confirming.
		for _, uid := range dedupe(append(append([]string{}, t.ExecutorIDs...), t.PublisherID)) {
			dAbility := int64(0)
			if contains(t.ExecutorIDs, uid) {
				dAbility = abilityOnSettle
			}
			if err := e.recordScore(ctx, r, uid, t.ID, scoreReasonSettle, integrityOnSettle, dAbility); err != nil {
				return nil, err
			}
		}
		return dto, nil
	})
}
