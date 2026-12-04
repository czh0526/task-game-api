package domain

import (
	"context"

	"taskgame/internal/model"
)

// notificationRepo resolves the recipient's user shard from the control-plane
// directory on every call, the same way userRepo.AddScoreEvent does. Writes to
// a recipient outside the current transaction's shard are best-effort and
// synchronous, not part of the business transaction.
type notificationRepo struct{ s *Store }

func (r *notificationRepo) Insert(ctx context.Context, n model.NotificationRecord) error {
	repos, err := r.s.userRepos(ctx, n.UserID, false)
	if err != nil {
		return err
	}
	return repos.Notifications().Insert(ctx, n)
}

func (r *notificationRepo) ListByUser(ctx context.Context, userID string, taskID string, limit int, cursor string) ([]model.NotificationRecord, error) {
	repos, err := r.s.userRepos(ctx, userID, false)
	if err != nil {
		return nil, err
	}
	return repos.Notifications().ListByUser(ctx, userID, taskID, limit, cursor)
}

func (r *notificationRepo) CountUnread(ctx context.Context, userID string) (int, error) {
	repos, err := r.s.userRepos(ctx, userID, false)
	if err != nil {
		return 0, err
	}
	return repos.Notifications().CountUnread(ctx, userID)
}

func (r *notificationRepo) MarkRead(ctx context.Context, userID string, ids []string, all bool) (int, error) {
	repos, err := r.s.userRepos(ctx, userID, false)
	if err != nil {
		return 0, err
	}
	return repos.Notifications().MarkRead(ctx, userID, ids, all)
}
