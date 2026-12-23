package user

import (
	"context"

	"taskgame/internal/auth"
	"taskgame/internal/svc"
	"taskgame/internal/types"

	"github.com/zeromicro/go-zero/core/logx"
)

type GetNotificationUnreadCountLogic struct {
	logx.Logger
	ctx    context.Context
	svcCtx *svc.ServiceContext
}

func NewGetNotificationUnreadCountLogic(ctx context.Context, svcCtx *svc.ServiceContext) *GetNotificationUnreadCountLogic {
	return &GetNotificationUnreadCountLogic{
		Logger: logx.WithContext(ctx),
		ctx:    ctx,
		svcCtx: svcCtx,
	}
}

func (l *GetNotificationUnreadCountLogic) GetNotificationUnreadCount() (*types.NotificationUnreadCount, error) {
	userID, err := auth.Require(l.ctx)
	if err != nil {
		return nil, err
	}
	return l.svcCtx.Engine.NotificationUnreadCount(l.ctx, userID)
}
