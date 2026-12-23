package user

import (
	"net/http"

	"taskgame/internal/logic/user"
	"taskgame/internal/svc"

	"github.com/zeromicro/go-zero/rest/httpx"
)

func GetNotificationUnreadCountHandler(svcCtx *svc.ServiceContext) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		l := user.NewGetNotificationUnreadCountLogic(r.Context(), svcCtx)
		resp, err := l.GetNotificationUnreadCount()
		if err != nil {
			httpx.ErrorCtx(r.Context(), w, err)
		} else {
			httpx.OkJsonCtx(r.Context(), w, resp)
		}
	}
}
