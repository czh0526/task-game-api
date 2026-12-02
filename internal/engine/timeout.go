package engine

import (
	"context"
	"errors"

	"taskgame/internal/model"
	"taskgame/internal/store"

	"github.com/zeromicro/go-zero/core/logx"
)

// sweepTimeouts closes recruiting and idle-executor timeouts.
func (e *Engine) sweepTimeouts(ctx context.Context) (int, error) {
	n := 0
	afterCreated, afterID := "", ""
	for pages := 0; pages < 10000; pages++ {
		rows, err := e.store.Tasks().ListSweep(ctx, afterCreated, afterID, 50)
		if err != nil {
			return n, err
		}
		if len(rows) == 0 {
			break
		}
		for _, row := range rows {
			afterCreated = model.FormatTime(row.CreatedAt)
			afterID = row.ID
			changed := false
			err := e.store.InTx(ctx, func(ctx context.Context, r store.Repos) error {
				t, err := r.Tasks().TryLock(ctx, row.ID)
				if errors.Is(err, store.ErrNotFound) || errors.Is(err, store.ErrBusy) {
					return nil
				}
				if err != nil {
					return err
				}
				ok, err := e.applyTimeout(ctx, r, t)
				changed = ok
				return err
			})
			if err != nil {
				logx.Errorf("timeout %s: %v", row.ID, err)
				continue
			}
			if changed {
				n++
			}
		}
		if len(rows) < 50 {
			break
		}
	}
	return n, nil
}

func (e *Engine) applyTimeout(ctx context.Context, r store.Repos, t model.Task) (bool, error) {
	if t.Status == model.StatusDisputed {
		return false, nil
	}
	now := e.now()
	if t.Status == model.StatusOpen {
		if deadline := e.openDeadline(t); deadline != nil && !now.Before(*deadline) {
			if _, err := e.cancelRefundAll(ctx, r, t, model.CancelOpenTimeout, model.CancelOpenTimeout); err != nil {
				return false, err
			}
			return true, nil
		}
	}
	subs, err := r.Submissions().ListByTask(ctx, t.ID)
	if err != nil {
		return false, err
	}
	current := currentSubmissions(subs)
	if t.Status == model.StatusActive && len(current) == 0 && !t.Acceptance.Deadline.IsZero() && !now.Before(t.Acceptance.Deadline) {
		if _, err := e.cancelRefundAll(ctx, r, t, model.CancelOpenTimeout, model.CancelOpenTimeout); err != nil {
			return false, err
		}
		return true, nil
	}
	return false, nil
}
