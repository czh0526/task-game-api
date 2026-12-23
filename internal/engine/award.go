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

// AwardTask lets the publisher select one candidate from executor_ids. The
// task moves from assigning (or a legacy open task with candidates) to active
// and executor_ids collapses to the winner, so
// only that user can complete it. Unselected candidates stay in the task chat
// but receive task.unselected and lose their claim on the task.
func (e *Engine) AwardTask(ctx context.Context, userID string, req *types.AwardTaskReq) (*types.Task, error) {
	// awarded and losers are set only when fn actually runs. An idempotent
	// replay returns the cached response and must not notify anyone twice.
	var awarded *types.Task
	var losers []string
	out, err := call(e, ctx, userID, http.MethodPost, taskPath(req.TaskId, "award"), "", req, func(ctx context.Context, r store.Repos) (*types.Task, error) {
		t, err := loadTask(ctx, r, req.TaskId)
		if err != nil {
			return nil, err
		}
		if userID != t.PublisherID {
			return nil, biz.Forbidden("only the publisher can award a task")
		}
		if t.Status != model.StatusAssigning && t.Status != model.StatusOpen {
			return nil, biz.Conflict("task is not awaiting an award")
		}
		if req.UserId == "" {
			return nil, biz.Invalid("userId is required")
		}
		if !contains(t.ExecutorIDs, req.UserId) {
			return nil, biz.NotFound("user has not accepted this task")
		}
		if req.UserId == t.PublisherID {
			return nil, biz.Invalid("publisher cannot be selected as executor")
		}

		// Copy the losers before executor_ids is replaced so the two slices
		// never share backing storage.
		losers = make([]string, 0, len(t.ExecutorIDs)-1)
		for _, uid := range t.ExecutorIDs {
			if uid != req.UserId {
				losers = append(losers, uid)
			}
		}

		t.ExecutorIDs = []string{req.UserId}
		t.Status = model.StatusActive
		t.UpdatedAt = e.now()
		if err := r.Tasks().Update(ctx, t); err != nil {
			return nil, err
		}
		dto, err := e.dto(ctx, r, t)
		if err != nil {
			return nil, err
		}
		if err := e.emit(ctx, r, parties(t), model.EventTaskAwarded, map[string]any{"task": dto}); err != nil {
			return nil, err
		}
		// Persist notifications inside fn so an idempotent replay never writes
		// them twice. Winners and losers are routed to their own user shards,
		// which may differ from this task's transaction shard; like score
		// events those writes are best effort and synchronous, not atomic with
		// the award. Failures are ignored so an auxiliary notification can
		// never roll back the award itself.
		now := e.now()
		_ = r.Notifications().Insert(ctx, model.NotificationRecord{
			ID:          id.New("ntf_"),
			UserID:      req.UserId,
			Type:        notify.SignalTaskAwarded,
			TaskID:      t.ID,
			ActorUserID: userID,
			CreatedAt:   now,
		})
		for _, uid := range losers {
			_ = r.Notifications().Insert(ctx, model.NotificationRecord{
				ID:          id.New("ntf_"),
				UserID:      uid,
				Type:        notify.SignalTaskUnselected,
				TaskID:      t.ID,
				ActorUserID: userID,
				CreatedAt:   now,
			})
		}
		awarded = dto
		return dto, nil
	})
	if err != nil {
		return nil, err
	}
	// Notify only after the transaction committed, so a client that re-reads
	// the task immediately sees active status and the single executor.
	if awarded != nil {
		e.publishTaskSignal([]string{req.UserId}, notify.SignalTaskAwarded, awarded.Id, awarded.PublisherId)
		e.publishTaskSignal(losers, notify.SignalTaskUnselected, awarded.Id, awarded.PublisherId)
	}
	return out, nil
}
