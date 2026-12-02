package engine

import (
	"context"
	"net/http"
	"strings"

	"taskgame/internal/biz"
	"taskgame/internal/id"
	"taskgame/internal/model"
	"taskgame/internal/store"
	"taskgame/internal/types"
)

// notificationCursor is the opaque (created_at, id) pair used to page a
// recipient's history newest first. model.FormatTime is fixed-width, so the
// timestamp sorts lexicographically the same way it sorts chronologically.
func normalizeNotificationCursor(cursor string) (string, error) {
	if cursor == "" {
		return "", nil
	}
	parts := strings.SplitN(cursor, "|", 2)
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return "", biz.Invalid("invalid cursor")
	}
	t, err := model.ParseTime(parts[0])
	if err != nil {
		return "", biz.Invalid("invalid cursor")
	}
	return model.FormatTime(t) + "|" + parts[1], nil
}

func toNotification(n model.NotificationRecord) types.NotificationRecord {
	var readAt *string
	if n.ReadAt != nil {
		s := model.FormatTime(*n.ReadAt)
		readAt = &s
	}
	return types.NotificationRecord{
		Id:          n.ID,
		UserId:      n.UserID,
		Type:        n.Type,
		TaskId:      n.TaskID,
		ActorUserId: n.ActorUserID,
		ReadAt:      readAt,
		CreatedAt:   model.FormatTime(n.CreatedAt),
	}
}

// ListNotifications returns the signed-in user's notification history. task_id
// narrows the page to one task so a detail view can decide whether this user
// lost that task without scanning the whole inbox.
func (e *Engine) ListNotifications(ctx context.Context, userID string, req *types.ListNotificationsReq) (*types.NotificationList, error) {
	if !id.ValidUserID(userID) {
		return nil, biz.Invalid("userId is invalid")
	}
	if req.Limit < 0 || req.Limit > 100 {
		return nil, biz.Invalid("limit must be between 1 and 100")
	}
	limit := int(req.Limit)
	if limit == 0 {
		limit = 20
	}
	cursor, err := normalizeNotificationCursor(req.Cursor)
	if err != nil {
		return nil, err
	}
	rows, err := e.store.Notifications().ListByUser(ctx, userID, req.TaskId, limit+1, cursor)
	if err != nil {
		return nil, err
	}
	var next *string
	if len(rows) > limit {
		rows = rows[:limit]
		last := rows[len(rows)-1]
		c := model.FormatTime(last.CreatedAt) + "|" + last.ID
		next = &c
	}
	items := make([]types.NotificationRecord, 0, len(rows))
	for _, n := range rows {
		items = append(items, toNotification(n))
	}
	return &types.NotificationList{Items: items, NextCursor: next}, nil
}

// NotificationUnreadCount is the badge count for the signed-in user.
func (e *Engine) NotificationUnreadCount(ctx context.Context, userID string) (*types.NotificationUnreadCount, error) {
	if !id.ValidUserID(userID) {
		return nil, biz.Invalid("userId is invalid")
	}
	n, err := e.store.Notifications().CountUnread(ctx, userID)
	if err != nil {
		return nil, err
	}
	return &types.NotificationUnreadCount{UnreadCount: n}, nil
}

// MarkNotificationsRead stamps read_at on the caller's own rows. Exactly one
// of ids and all must be supplied. The write runs through call() so a replayed
// Idempotency-Key returns the first response instead of re-stamping rows.
func (e *Engine) MarkNotificationsRead(ctx context.Context, userID string, req *types.MarkNotificationsReadReq) (*types.MarkNotificationsReadResp, error) {
	if !id.ValidUserID(userID) {
		return nil, biz.Invalid("userId is invalid")
	}
	if req.All == (len(req.Ids) > 0) {
		return nil, biz.Invalid("provide exactly one of ids or all")
	}
	return call(e, ctx, userID, http.MethodPost, "/v1/me/notifications/read", req.IdempotencyKey, req, func(ctx context.Context, r store.Repos) (*types.MarkNotificationsReadResp, error) {
		n, err := r.Notifications().MarkRead(ctx, userID, req.Ids, req.All)
		if err != nil {
			return nil, err
		}
		return &types.MarkNotificationsReadResp{ReadCount: n}, nil
	})
}
