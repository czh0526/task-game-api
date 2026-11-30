package resume

import (
	"context"
	"errors"
	"regexp"

	"taskgame/internal/avatar"
	"taskgame/internal/biz"
	"taskgame/internal/id"
	"taskgame/internal/model"
	"taskgame/internal/store"
)

const MaxPhotos = 5

var photoIDPat = regexp.MustCompile(`^rph_[A-Za-z0-9]+$`)

func photoURL(userID, photoID string) string {
	return "/v1/users/" + userID + "/resume-photos/" + photoID
}

func (s *Service) photoViews(ctx context.Context, userID string) ([]PhotoView, error) {
	rows, err := s.store.Users().ListResumePhotos(ctx, userID)
	if err != nil {
		return nil, err
	}
	out := make([]PhotoView, 0, len(rows))
	for _, row := range rows {
		out = append(out, PhotoView{
			ID:        row.ID,
			UserID:    row.UserID,
			SortOrder: row.SortOrder,
			URL:       photoURL(row.UserID, row.ID),
		})
	}
	return out, nil
}

// AddPhoto stores one gallery JPEG. An empty gallery is allowed; this only
// rejects a seventh photo. Work-entry signatures are not touched.
func (s *Service) AddPhoto(ctx context.Context, userID string, raw []byte) (PhotoView, error) {
	if len(raw) > avatar.PhotoMaxInputBytes {
		return PhotoView{}, biz.Invalid("单张照片不能超过 1MB")
	}
	jpeg, _, _, err := avatar.FitJPEG(raw)
	if err != nil {
		return PhotoView{}, biz.Invalid(err.Error())
	}
	if err := s.ensureUser(ctx, userID); err != nil {
		return PhotoView{}, err
	}
	existing, err := s.store.Users().ListResumePhotos(ctx, userID)
	if err != nil {
		return PhotoView{}, err
	}
	if len(existing) >= MaxPhotos {
		return PhotoView{}, biz.Invalid("最多 5 张履历照片")
	}
	sortOrder := int64(0)
	if len(existing) > 0 {
		sortOrder = existing[len(existing)-1].SortOrder + 1
	}
	row := model.ResumePhoto{
		ID:        id.New("rph_"),
		UserID:    userID,
		SortOrder: sortOrder,
		CreatedAt: s.now().UTC(),
		Data:      jpeg,
	}
	if err := s.store.Users().InsertResumePhoto(ctx, row); err != nil {
		return PhotoView{}, err
	}
	return PhotoView{ID: row.ID, UserID: userID, SortOrder: sortOrder, URL: photoURL(userID, row.ID)}, nil
}

// DeletePhoto removes one of the caller's gallery images.
func (s *Service) DeletePhoto(ctx context.Context, userID, photoID string) error {
	if !photoIDPat.MatchString(photoID) {
		return biz.NotFound("resume photo not found")
	}
	err := s.store.Users().DeleteResumePhoto(ctx, userID, photoID)
	if errors.Is(err, store.ErrNotFound) {
		return biz.NotFound("resume photo not found")
	}
	return err
}

// ReorderPhotos sets the gallery order to ids. The set must match the current photos.
func (s *Service) ReorderPhotos(ctx context.Context, userID string, ids []string) ([]PhotoView, error) {
	existing, err := s.store.Users().ListResumePhotos(ctx, userID)
	if err != nil {
		return nil, err
	}
	if len(ids) != len(existing) {
		return nil, biz.Invalid("photo_ids must list every resume photo once")
	}
	have := map[string]struct{}{}
	for _, photo := range existing {
		have[photo.ID] = struct{}{}
	}
	seen := map[string]struct{}{}
	for _, photoID := range ids {
		if _, ok := have[photoID]; !ok {
			return nil, biz.Invalid("photo_ids must list every resume photo once")
		}
		if _, dup := seen[photoID]; dup {
			return nil, biz.Invalid("photo_ids must list every resume photo once")
		}
		seen[photoID] = struct{}{}
	}
	for i, photoID := range ids {
		if err := s.store.Users().SetResumePhotoOrder(ctx, userID, photoID, int64(i)); err != nil {
			return nil, err
		}
	}
	return s.photoViews(ctx, userID)
}

// PhotoJPEG returns the stored JPEG for a public gallery image.
func (s *Service) PhotoJPEG(ctx context.Context, userID, photoID string) ([]byte, error) {
	if !id.ValidUserID(userID) || !photoIDPat.MatchString(photoID) {
		return nil, biz.NotFound("resume photo not found")
	}
	photo, err := s.store.Users().GetResumePhoto(ctx, userID, photoID)
	if errors.Is(err, store.ErrNotFound) {
		return nil, biz.NotFound("resume photo not found")
	}
	if err != nil {
		return nil, err
	}
	return photo.Data, nil
}
