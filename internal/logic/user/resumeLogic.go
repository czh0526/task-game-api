package user

import (
	"context"

	"taskgame/internal/auth"
	"taskgame/internal/biz"
	"taskgame/internal/model"
	"taskgame/internal/resume"
	"taskgame/internal/svc"
	"taskgame/internal/types"

	"github.com/zeromicro/go-zero/core/logx"
)

type ResumeLogic struct {
	logx.Logger
	ctx    context.Context
	svcCtx *svc.ServiceContext
}

func NewResumeLogic(ctx context.Context, svcCtx *svc.ServiceContext) *ResumeLogic {
	return &ResumeLogic{Logger: logx.WithContext(ctx), ctx: ctx, svcCtx: svcCtx}
}

func (l *ResumeLogic) GetMyProfile() (*types.WorkerProfile, error) {
	userID, err := auth.Require(l.ctx)
	if err != nil {
		return nil, err
	}
	view, err := l.svcCtx.Resume.MyProfile(l.ctx, userID)
	if err != nil {
		return nil, err
	}
	return profileDTO(view), nil
}

func (l *ResumeLogic) UpdateMyProfile(req *types.PatchMyProfileReq) (*types.WorkerProfile, error) {
	userID, err := auth.Require(l.ctx)
	if err != nil {
		return nil, err
	}
	if req == nil {
		req = &types.PatchMyProfileReq{}
	}
	view, err := l.svcCtx.Resume.SetPersonal(l.ctx, userID, model.Personal{
		LegalName:    req.LegalName,
		Gender:       req.Gender,
		Age:          req.Age,
		Hukou:        req.Hukou,
		IDNumber:     req.IDNumber,
		Contact:      req.Contact,
		Introduction: req.Introduction,
		Specialty:    req.Specialty,
		Extra:        req.Extra,
	})
	if err != nil {
		return nil, err
	}
	return profileDTO(view), nil
}

func (l *ResumeLogic) PutSigningKey(req *types.PutSigningKeyReq) (*types.SigningKey, error) {
	userID, err := auth.Require(l.ctx)
	if err != nil {
		return nil, err
	}
	if req == nil {
		req = &types.PutSigningKeyReq{}
	}
	view, err := l.svcCtx.Resume.RegisterSigningKey(l.ctx, userID, req.Alg, req.PublicKey)
	if err != nil {
		return nil, err
	}
	return &types.SigningKey{Alg: view.Alg, PublicKey: view.PublicKey, Registered: view.Registered}, nil
}

func (l *ResumeLogic) CreateEntry(req *types.CreateResumeEntryReq) (*types.ResumeEntry, error) {
	userID, err := auth.Require(l.ctx)
	if err != nil {
		return nil, err
	}
	if req == nil {
		req = &types.CreateResumeEntryReq{}
	}
	view, err := l.svcCtx.Resume.CreateEntry(l.ctx, userID, inputFromCreate(req))
	if err != nil {
		return nil, err
	}
	dto := entryDTO(view)
	return &dto, nil
}

func (l *ResumeLogic) UpdateEntry(req *types.UpdateResumeEntryReq) (*types.ResumeEntry, error) {
	userID, err := auth.Require(l.ctx)
	if err != nil {
		return nil, err
	}
	if req == nil {
		req = &types.UpdateResumeEntryReq{}
	}
	view, err := l.svcCtx.Resume.UpdateEntry(l.ctx, userID, req.EntryId, resume.EntryInput{
		Role:            req.Role,
		EmployerName:    req.EmployerName,
		EmployerUserID:  req.EmployerUserId,
		Start:           req.Start,
		End:             req.End,
		Description:     req.Description,
		EmployerWilling: req.EmployerWilling,
		EmployerPhone:   req.EmployerPhone,
	})
	if err != nil {
		return nil, err
	}
	dto := entryDTO(view)
	return &dto, nil
}

func (l *ResumeLogic) DeleteEntry(req *types.DeleteResumeEntryReq) (*types.DeletedResumeEntry, error) {
	userID, err := auth.Require(l.ctx)
	if err != nil {
		return nil, err
	}
	if req == nil {
		req = &types.DeleteResumeEntryReq{}
	}
	if err := l.svcCtx.Resume.DeleteEntry(l.ctx, userID, req.EntryId); err != nil {
		return nil, err
	}
	return &types.DeletedResumeEntry{Id: req.EntryId}, nil
}

func (l *ResumeLogic) CreateVerification(req *types.CreateResumeVerificationReq) (*types.ResumeVerificationRequest, error) {
	userID, err := auth.Require(l.ctx)
	if err != nil {
		return nil, err
	}
	if req == nil {
		req = &types.CreateResumeVerificationReq{}
	}
	view, err := l.svcCtx.Resume.RequestVerification(l.ctx, userID, req.EntryId, req.EmployerUserId)
	if err != nil {
		return nil, err
	}
	dto := requestDTO(view)
	return &dto, nil
}

func (l *ResumeLogic) ListVerifications(req *types.ListResumeVerificationReq) (*types.ResumeVerificationRequestList, error) {
	userID, err := auth.Require(l.ctx)
	if err != nil {
		return nil, err
	}
	box := ""
	if req != nil {
		box = req.Box
	}
	views, err := l.svcCtx.Resume.ListRequests(l.ctx, userID, box)
	if err != nil {
		return nil, err
	}
	items := make([]types.ResumeVerificationRequest, 0, len(views))
	for _, view := range views {
		items = append(items, requestDTO(view))
	}
	return &types.ResumeVerificationRequestList{Items: items}, nil
}

func (l *ResumeLogic) Sign(req *types.SignResumeVerificationReq) (*types.ResumeEntry, error) {
	userID, err := auth.Require(l.ctx)
	if err != nil {
		return nil, err
	}
	if req == nil {
		req = &types.SignResumeVerificationReq{}
	}
	view, err := l.svcCtx.Resume.Sign(l.ctx, userID, req.RequestId, req.Signature)
	if err != nil {
		return nil, err
	}
	dto := entryDTO(view)
	return &dto, nil
}

func (l *ResumeLogic) Decline(req *types.DeclineResumeVerificationReq) (*types.ResumeVerificationRequest, error) {
	userID, err := auth.Require(l.ctx)
	if err != nil {
		return nil, err
	}
	if req == nil {
		req = &types.DeclineResumeVerificationReq{}
	}
	view, err := l.svcCtx.Resume.Decline(l.ctx, userID, req.RequestId)
	if err != nil {
		return nil, err
	}
	dto := requestDTO(view)
	return &dto, nil
}

func (l *ResumeLogic) GetUserProfile(req *types.GetUserProfileReq) (*types.WorkerProfile, error) {
	if req == nil {
		req = &types.GetUserProfileReq{}
	}
	view, err := l.svcCtx.Resume.Profile(l.ctx, req.UserId)
	if err != nil {
		return nil, err
	}
	return profileDTO(view), nil
}

func (l *ResumeLogic) CreatePhoto(req *types.CreateResumePhotoReq) (*types.ResumePhoto, error) {
	userID, err := auth.Require(l.ctx)
	if err != nil {
		return nil, err
	}
	if req == nil {
		return nil, biz.Invalid("image is required")
	}
	raw, err := decodeAvatarImage(req.Image)
	if err != nil {
		return nil, biz.Invalid(err.Error())
	}
	view, err := l.svcCtx.Resume.AddPhoto(l.ctx, userID, raw)
	if err != nil {
		return nil, err
	}
	return &types.ResumePhoto{Id: view.ID, SortOrder: view.SortOrder, Url: view.URL}, nil
}

func (l *ResumeLogic) DeletePhoto(req *types.DeleteResumePhotoReq) (*types.DeletedResumeEntry, error) {
	userID, err := auth.Require(l.ctx)
	if err != nil {
		return nil, err
	}
	if req == nil {
		req = &types.DeleteResumePhotoReq{}
	}
	if err := l.svcCtx.Resume.DeletePhoto(l.ctx, userID, req.PhotoId); err != nil {
		return nil, err
	}
	return &types.DeletedResumeEntry{Id: req.PhotoId}, nil
}

func (l *ResumeLogic) ReorderPhotos(req *types.ReorderResumePhotosReq) (*types.ResumePhotoList, error) {
	userID, err := auth.Require(l.ctx)
	if err != nil {
		return nil, err
	}
	if req == nil {
		req = &types.ReorderResumePhotosReq{}
	}
	views, err := l.svcCtx.Resume.ReorderPhotos(l.ctx, userID, req.PhotoIds)
	if err != nil {
		return nil, err
	}
	return &types.ResumePhotoList{Items: photoDTOs(views)}, nil
}

func (l *ResumeLogic) PhotoJPEG(req *types.GetResumePhotoReq) ([]byte, error) {
	if req == nil {
		req = &types.GetResumePhotoReq{}
	}
	return l.svcCtx.Resume.PhotoJPEG(l.ctx, req.UserId, req.PhotoId)
}

func (l *ResumeLogic) Verify(req *types.VerifyResumeEntryReq) (*types.ResumeEntry, error) {
	if req == nil {
		req = &types.VerifyResumeEntryReq{}
	}
	view, err := l.svcCtx.Resume.Verify(l.ctx, req.UserId, req.EntryId)
	if err != nil {
		return nil, err
	}
	dto := entryDTO(view)
	return &dto, nil
}

func inputFromCreate(req *types.CreateResumeEntryReq) resume.EntryInput {
	return resume.EntryInput{
		Role:            req.Role,
		EmployerName:    req.EmployerName,
		EmployerUserID:  req.EmployerUserId,
		Start:           req.Start,
		End:             req.End,
		Description:     req.Description,
		EmployerWilling: req.EmployerWilling,
		EmployerPhone:   req.EmployerPhone,
	}
}

func profileDTO(view resume.ProfileView) *types.WorkerProfile {
	entries := make([]types.ResumeEntry, 0, len(view.Entries))
	for _, entry := range view.Entries {
		entries = append(entries, entryDTO(entry))
	}
	return &types.WorkerProfile{
		UserId:       view.UserID,
		Nickname:     view.Nickname,
		LegalName:    view.Personal.LegalName,
		Gender:       view.Personal.Gender,
		Age:          view.Personal.Age,
		Hukou:        view.Personal.Hukou,
		IDNumber:     view.Personal.IDNumber,
		Contact:      view.Personal.Contact,
		Introduction: view.Personal.Introduction,
		Specialty:    view.Personal.Specialty,
		Extra:        view.Personal.Extra,
		SigningKey: types.SigningKey{
			Alg:        view.SigningAlg,
			PublicKey:  view.SigningPublicKey,
			Registered: view.SigningAlg != "" && view.SigningPublicKey != "",
		},
		Resume: entries,
		Photos: photoDTOs(view.Photos),
	}
}

func photoDTOs(photos []resume.PhotoView) []types.ResumePhoto {
	out := make([]types.ResumePhoto, 0, len(photos))
	for _, photo := range photos {
		out = append(out, types.ResumePhoto{Id: photo.ID, SortOrder: photo.SortOrder, Url: photo.URL})
	}
	return out
}

func entryDTO(view resume.EntryView) types.ResumeEntry {
	return types.ResumeEntry{
		Id:              view.ID,
		UserId:          view.UserID,
		Role:            view.Role,
		EmployerName:    view.EmployerName,
		EmployerUserId:  view.EmployerUserID,
		Start:           view.StartYM,
		End:             view.EndYM,
		Description:     view.Description,
		EmployerWilling: view.EmployerWilling,
		EmployerPhone:   view.EmployerPhone,
		CreatedAt:       model.FormatTime(view.CreatedAt),
		UpdatedAt:       model.FormatTime(view.UpdatedAt),
		Verification: types.ResumeVerification{
			Status:           view.Status,
			Valid:            view.Valid,
			Alg:              view.SignatureAlg,
			Signature:        view.Signature,
			PublicKey:        view.SignerPublicKey,
			SignerUserId:     view.SignerUserID,
			SignerNickname:   view.SignerNickname,
			SignedAt:         view.SignedAt,
			CanonicalPayload: view.Canonical,
		},
	}
}

func requestDTO(view resume.RequestView) types.ResumeVerificationRequest {
	return types.ResumeVerificationRequest{
		Id:               view.ID,
		EntryId:          view.EntryID,
		WorkerUserId:     view.WorkerUserID,
		WorkerNickname:   view.WorkerNickname,
		EmployerUserId:   view.EmployerUserID,
		EmployerNickname: view.EmployerNickname,
		Status:           view.Status,
		Payload:          view.Payload,
		Role:             view.Role,
		EmployerName:     view.EmployerName,
		Start:            view.Start,
		End:              view.End,
		Description:      view.Description,
		ContentMatches:   view.ContentMatches,
		EntryMissing:     view.EntryMissing,
		CreatedAt:        model.FormatTime(view.CreatedAt),
		UpdatedAt:        model.FormatTime(view.UpdatedAt),
	}
}
