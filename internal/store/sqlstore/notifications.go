package sqlstore

import (
	"context"
	"database/sql"
	"strings"
	"time"

	"taskgame/internal/model"
)

// notificationRepo is the SQL implementation of store.NotificationRepo. The
// recipient's user_id is the shard key, so every query here is a point read on
// one physical shard (or one tx connection inside a transaction).
type notificationRepo struct {
	q querier
}

func (r *notificationRepo) Insert(ctx context.Context, n model.NotificationRecord) error {
	_, err := r.q.ExecContext(ctx, `
		INSERT INTO notification_records (id, user_id, type, task_id, actor_user_id, read_at, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)`,
		n.ID, n.UserID, n.Type, n.TaskID, n.ActorUserID, formatNullTime(n.ReadAt), model.FormatTime(n.CreatedAt))
	return err
}

// ListByUser walks notifications newest first. cursor is the opaque
// "created_at|id" pair minted from the last row of the previous page; the
// engine normalizes its timestamp before passing it here. A malformed cursor
// is treated as the first page rather than as an error.
func (r *notificationRepo) ListByUser(ctx context.Context, userID string, taskID string, limit int, cursor string) ([]model.NotificationRecord, error) {
	if limit <= 0 {
		limit = 20
	}
	q := `SELECT id, user_id, type, task_id, actor_user_id, read_at, created_at
		FROM notification_records WHERE user_id = ?`
	args := []any{userID}
	if taskID != "" {
		q += ` AND task_id = ?`
		args = append(args, taskID)
	}
	if parts := strings.SplitN(cursor, "|", 2); len(parts) == 2 && parts[0] != "" && parts[1] != "" {
		q += ` AND (created_at < ? OR (created_at = ? AND id < ?))`
		args = append(args, parts[0], parts[0], parts[1])
	}
	q += ` ORDER BY created_at DESC, id DESC LIMIT ?`
	args = append(args, limit)
	rows, err := r.q.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []model.NotificationRecord{}
	for rows.Next() {
		var n model.NotificationRecord
		var created string
		var readAt sql.NullString
		if err := rows.Scan(&n.ID, &n.UserID, &n.Type, &n.TaskID, &n.ActorUserID, &readAt, &created); err != nil {
			return nil, err
		}
		n.CreatedAt, err = model.ParseTime(created)
		if err != nil {
			return nil, err
		}
		n.ReadAt, err = parseNullTime(readAt)
		if err != nil {
			return nil, err
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

func (r *notificationRepo) CountUnread(ctx context.Context, userID string) (int, error) {
	var n int
	err := r.q.QueryRowContext(ctx, `
		SELECT COUNT(*) FROM notification_records WHERE user_id = ? AND read_at IS NULL`, userID).Scan(&n)
	return n, err
}

// MarkRead only touches rows that belong to userID and are still unread, so a
// replay or a concurrent request cannot change another recipient's state and
// read_count is the number of rows that actually became read.
func (r *notificationRepo) MarkRead(ctx context.Context, userID string, ids []string, all bool) (int, error) {
	now := model.FormatTime(time.Now())
	q := `UPDATE notification_records SET read_at = ? WHERE user_id = ? AND read_at IS NULL`
	args := []any{now, userID}
	if !all {
		if len(ids) == 0 {
			return 0, nil
		}
		q += ` AND id IN (` + placeholders(len(ids)) + `)`
		for _, id := range ids {
			args = append(args, id)
		}
	}
	res, err := r.q.ExecContext(ctx, q, args...)
	if err != nil {
		return 0, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return 0, err
	}
	return int(n), nil
}
