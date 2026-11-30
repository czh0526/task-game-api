package user

import (
	"net/http"

	"taskgame/internal/biz"
	logic "taskgame/internal/logic/user"
	"taskgame/internal/svc"
	"taskgame/internal/types"

	"github.com/zeromicro/go-zero/rest/httpx"
)

func GetMyProfileHandler(svcCtx *svc.ServiceContext) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		l := logic.NewResumeLogic(r.Context(), svcCtx)
		resp, err := l.GetMyProfile()
		writeResume(r, w, resp, err)
	}
}

func UpdateMyProfileHandler(svcCtx *svc.ServiceContext) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req types.PatchMyProfileReq
		if err := httpx.Parse(r, &req); err != nil {
			httpx.ErrorCtx(r.Context(), w, biz.Invalid(err.Error()))
			return
		}
		l := logic.NewResumeLogic(r.Context(), svcCtx)
		resp, err := l.UpdateMyProfile(&req)
		writeResume(r, w, resp, err)
	}
}

func PutSigningKeyHandler(svcCtx *svc.ServiceContext) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req types.PutSigningKeyReq
		if err := httpx.Parse(r, &req); err != nil {
			httpx.ErrorCtx(r.Context(), w, biz.Invalid(err.Error()))
			return
		}
		l := logic.NewResumeLogic(r.Context(), svcCtx)
		resp, err := l.PutSigningKey(&req)
		writeResume(r, w, resp, err)
	}
}

func CreateResumeEntryHandler(svcCtx *svc.ServiceContext) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req types.CreateResumeEntryReq
		if err := httpx.Parse(r, &req); err != nil {
			httpx.ErrorCtx(r.Context(), w, biz.Invalid(err.Error()))
			return
		}
		l := logic.NewResumeLogic(r.Context(), svcCtx)
		resp, err := l.CreateEntry(&req)
		if err != nil {
			httpx.ErrorCtx(r.Context(), w, err)
			return
		}
		httpx.WriteJsonCtx(r.Context(), w, http.StatusCreated, resp)
	}
}

func UpdateResumeEntryHandler(svcCtx *svc.ServiceContext) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req types.UpdateResumeEntryReq
		if err := httpx.Parse(r, &req); err != nil {
			httpx.ErrorCtx(r.Context(), w, biz.Invalid(err.Error()))
			return
		}
		l := logic.NewResumeLogic(r.Context(), svcCtx)
		resp, err := l.UpdateEntry(&req)
		writeResume(r, w, resp, err)
	}
}

func DeleteResumeEntryHandler(svcCtx *svc.ServiceContext) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req types.DeleteResumeEntryReq
		if err := httpx.Parse(r, &req); err != nil {
			httpx.ErrorCtx(r.Context(), w, biz.Invalid(err.Error()))
			return
		}
		l := logic.NewResumeLogic(r.Context(), svcCtx)
		resp, err := l.DeleteEntry(&req)
		writeResume(r, w, resp, err)
	}
}

func CreateResumeVerificationHandler(svcCtx *svc.ServiceContext) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req types.CreateResumeVerificationReq
		if err := httpx.Parse(r, &req); err != nil {
			httpx.ErrorCtx(r.Context(), w, biz.Invalid(err.Error()))
			return
		}
		l := logic.NewResumeLogic(r.Context(), svcCtx)
		resp, err := l.CreateVerification(&req)
		if err != nil {
			httpx.ErrorCtx(r.Context(), w, err)
			return
		}
		httpx.WriteJsonCtx(r.Context(), w, http.StatusCreated, resp)
	}
}

func ListResumeVerificationsHandler(svcCtx *svc.ServiceContext) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req types.ListResumeVerificationReq
		if err := httpx.Parse(r, &req); err != nil {
			httpx.ErrorCtx(r.Context(), w, biz.Invalid(err.Error()))
			return
		}
		l := logic.NewResumeLogic(r.Context(), svcCtx)
		resp, err := l.ListVerifications(&req)
		writeResume(r, w, resp, err)
	}
}

func SignResumeVerificationHandler(svcCtx *svc.ServiceContext) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req types.SignResumeVerificationReq
		if err := httpx.Parse(r, &req); err != nil {
			httpx.ErrorCtx(r.Context(), w, biz.Invalid(err.Error()))
			return
		}
		l := logic.NewResumeLogic(r.Context(), svcCtx)
		resp, err := l.Sign(&req)
		writeResume(r, w, resp, err)
	}
}

func DeclineResumeVerificationHandler(svcCtx *svc.ServiceContext) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req types.DeclineResumeVerificationReq
		if err := httpx.Parse(r, &req); err != nil {
			httpx.ErrorCtx(r.Context(), w, biz.Invalid(err.Error()))
			return
		}
		l := logic.NewResumeLogic(r.Context(), svcCtx)
		resp, err := l.Decline(&req)
		writeResume(r, w, resp, err)
	}
}

func GetUserProfileHandler(svcCtx *svc.ServiceContext) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req types.GetUserProfileReq
		if err := httpx.Parse(r, &req); err != nil {
			httpx.ErrorCtx(r.Context(), w, biz.Invalid(err.Error()))
			return
		}
		l := logic.NewResumeLogic(r.Context(), svcCtx)
		resp, err := l.GetUserProfile(&req)
		writeResume(r, w, resp, err)
	}
}

func VerifyResumeEntryHandler(svcCtx *svc.ServiceContext) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req types.VerifyResumeEntryReq
		if err := httpx.Parse(r, &req); err != nil {
			httpx.ErrorCtx(r.Context(), w, biz.Invalid(err.Error()))
			return
		}
		l := logic.NewResumeLogic(r.Context(), svcCtx)
		resp, err := l.Verify(&req)
		writeResume(r, w, resp, err)
	}
}

func writeResume(r *http.Request, w http.ResponseWriter, resp any, err error) {
	if err != nil {
		httpx.ErrorCtx(r.Context(), w, err)
		return
	}
	httpx.OkJsonCtx(r.Context(), w, resp)
}
