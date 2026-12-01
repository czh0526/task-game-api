package sqlstore

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"taskgame/internal/model"
	"taskgame/internal/store"
)

func (r *userRepo) GetProfileExtras(ctx context.Context, id string) (model.ProfileExtras, error) {
	var out model.ProfileExtras
	err := r.q.QueryRowContext(ctx, `
		SELECT COALESCE(legal_name, ''), COALESCE(gender, ''), COALESCE(age, 0),
			COALESCE(hukou, ''), COALESCE(id_number, ''), COALESCE(contact, ''),
			COALESCE(introduction, ''),
			CASE WHEN COALESCE(specialty, '') != '' THEN specialty ELSE COALESCE(skill_description, '') END,
			COALESCE(extra_note, ''),
			COALESCE(signing_alg, ''), COALESCE(signing_public_key, '')
		FROM users WHERE id = ?`, id).Scan(
		&out.LegalName, &out.Gender, &out.Age, &out.Hukou, &out.IDNumber, &out.Contact,
		&out.Introduction, &out.Specialty, &out.Extra, &out.SigningAlg, &out.SigningPublicKey,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return model.ProfileExtras{}, store.ErrNotFound
	}
	if err != nil {
		return model.ProfileExtras{}, err
	}
	out.UserID = id
	return out, nil
}

func (r *userRepo) SetPersonal(ctx context.Context, id string, personal model.Personal) error {
	return execTouch(ctx, r.q, `
		UPDATE users SET
			legal_name = ?, gender = ?, age = ?, hukou = ?, id_number = ?, contact = ?,
			introduction = ?, specialty = ?, skill_description = ?, extra_note = ?
		WHERE id = ?`,
		personal.LegalName, personal.Gender, personal.Age, personal.Hukou, personal.IDNumber, personal.Contact,
		personal.Introduction, personal.Specialty, personal.Specialty, personal.Extra, id)
}

func (r *userRepo) SetSigningKey(ctx context.Context, id, alg, publicKey string) error {
	return execTouch(ctx, r.q, `UPDATE users SET signing_alg = ?, signing_public_key = ? WHERE id = ?`, alg, publicKey, id)
}

func (r *userRepo) InsertResumeEntry(ctx context.Context, row model.ResumeEntry) error {
	_, err := r.q.ExecContext(ctx, `
		INSERT INTO resume_entries (
			id, user_id, role, employer_name, employer_user_id, start_ym, end_ym, description,
			employer_willing, employer_phone,
			signature, signature_alg, signer_user_id, signer_public_key, signed_payload, signed_at,
			created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', '', '', '', '', ?, ?)`,
		row.ID, row.UserID, row.Role, row.EmployerName, row.EmployerUserID, row.StartYM, row.EndYM, row.Description,
		boolInt(row.EmployerWilling), row.EmployerPhone,
		model.FormatTime(row.CreatedAt), model.FormatTime(row.UpdatedAt))
	return err
}

func (r *userRepo) UpdateResumeContent(ctx context.Context, row model.ResumeEntry) error {
	return execTouch(ctx, r.q, `
		UPDATE resume_entries SET
			role = ?, employer_name = ?, employer_user_id = ?, start_ym = ?, end_ym = ?, description = ?,
			employer_willing = ?, employer_phone = ?, updated_at = ?
		WHERE id = ? AND user_id = ?`,
		row.Role, row.EmployerName, row.EmployerUserID, row.StartYM, row.EndYM, row.Description,
		boolInt(row.EmployerWilling), row.EmployerPhone,
		model.FormatTime(row.UpdatedAt), row.ID, row.UserID)
}

func (r *userRepo) SetResumeSignature(ctx context.Context, row model.ResumeEntry) error {
	return execTouch(ctx, r.q, `
		UPDATE resume_entries SET
			signature = ?, signature_alg = ?, signer_user_id = ?, signer_public_key = ?,
			signed_payload = ?, signed_at = ?, updated_at = ?
		WHERE id = ? AND user_id = ?`,
		row.Signature, row.SignatureAlg, row.SignerUserID, row.SignerPublicKey,
		row.SignedPayload, row.SignedAt, model.FormatTime(row.UpdatedAt), row.ID, row.UserID)
}

func (r *userRepo) GetResumeEntry(ctx context.Context, userID, entryID string) (model.ResumeEntry, error) {
	row := r.q.QueryRowContext(ctx, `
		SELECT id, user_id, role, employer_name, employer_user_id, start_ym, end_ym, description,
			COALESCE(employer_willing, 0), COALESCE(employer_phone, ''),
			COALESCE(signature, ''), COALESCE(signature_alg, ''), COALESCE(signer_user_id, ''),
			COALESCE(signer_public_key, ''), COALESCE(signed_payload, ''), COALESCE(signed_at, ''),
			created_at, updated_at
		FROM resume_entries WHERE user_id = ? AND id = ?`, userID, entryID)
	entry, err := scanResumeEntry(row)
	if errors.Is(err, sql.ErrNoRows) {
		return model.ResumeEntry{}, store.ErrNotFound
	}
	return entry, err
}

func (r *userRepo) ListResumeEntries(ctx context.Context, userID string) ([]model.ResumeEntry, error) {
	rows, err := r.q.QueryContext(ctx, `
		SELECT id, user_id, role, employer_name, employer_user_id, start_ym, end_ym, description,
			COALESCE(employer_willing, 0), COALESCE(employer_phone, ''),
			COALESCE(signature, ''), COALESCE(signature_alg, ''), COALESCE(signer_user_id, ''),
			COALESCE(signer_public_key, ''), COALESCE(signed_payload, ''), COALESCE(signed_at, ''),
			created_at, updated_at
		FROM resume_entries WHERE user_id = ?
		ORDER BY start_ym DESC, id DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []model.ResumeEntry
	for rows.Next() {
		entry, err := scanResumeEntry(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, entry)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if out == nil {
		out = []model.ResumeEntry{}
	}
	return out, nil
}

func (r *userRepo) DeleteResumeEntry(ctx context.Context, userID, entryID string) error {
	return execTouch(ctx, r.q, `DELETE FROM resume_entries WHERE user_id = ? AND id = ?`, userID, entryID)
}

func (r *userRepo) InsertResumeRequest(ctx context.Context, row model.ResumeSignRequest) error {
	_, err := r.q.ExecContext(ctx, `
		INSERT INTO resume_sign_requests (
			id, entry_id, worker_user_id, employer_user_id, status, payload, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		row.ID, row.EntryID, row.WorkerUserID, row.EmployerUserID, row.Status, row.Payload,
		model.FormatTime(row.CreatedAt), model.FormatTime(row.UpdatedAt))
	return err
}

func (r *userRepo) UpdateResumeRequest(ctx context.Context, row model.ResumeSignRequest) error {
	return execTouch(ctx, r.q, `
		UPDATE resume_sign_requests SET status = ?, updated_at = ?
		WHERE id = ? AND worker_user_id = ?`,
		row.Status, model.FormatTime(row.UpdatedAt), row.ID, row.WorkerUserID)
}

func (r *userRepo) GetResumeRequest(ctx context.Context, id string) (model.ResumeSignRequest, error) {
	row := r.q.QueryRowContext(ctx, `
		SELECT id, entry_id, worker_user_id, employer_user_id, status, payload, created_at, updated_at
		FROM resume_sign_requests WHERE id = ?`, id)
	req, err := scanResumeRequest(row)
	if errors.Is(err, sql.ErrNoRows) {
		return model.ResumeSignRequest{}, store.ErrNotFound
	}
	return req, err
}

func (r *userRepo) ListResumeRequestsByWorker(ctx context.Context, userID string) ([]model.ResumeSignRequest, error) {
	return r.listResumeRequests(ctx, `WHERE worker_user_id = ?`, userID)
}

func (r *userRepo) ListResumeRequestsByEmployer(ctx context.Context, userID string) ([]model.ResumeSignRequest, error) {
	return r.listResumeRequests(ctx, `WHERE employer_user_id = ?`, userID)
}

func (r *userRepo) listResumeRequests(ctx context.Context, where, userID string) ([]model.ResumeSignRequest, error) {
	rows, err := r.q.QueryContext(ctx, `
		SELECT id, entry_id, worker_user_id, employer_user_id, status, payload, created_at, updated_at
		FROM resume_sign_requests `+where+` ORDER BY created_at DESC, id DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []model.ResumeSignRequest
	for rows.Next() {
		req, err := scanResumeRequest(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, req)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if out == nil {
		out = []model.ResumeSignRequest{}
	}
	return out, nil
}

func (r *userRepo) CancelPendingResumeRequests(ctx context.Context, workerID, entryID string, now time.Time) error {
	_, err := r.q.ExecContext(ctx, `
		UPDATE resume_sign_requests SET status = 'cancelled', updated_at = ?
		WHERE worker_user_id = ? AND entry_id = ? AND status = 'pending'`,
		model.FormatTime(now), workerID, entryID)
	return err
}

func (r *userRepo) DeleteResumeRequests(ctx context.Context, workerID, entryID string) error {
	_, err := r.q.ExecContext(ctx, `
		DELETE FROM resume_sign_requests WHERE worker_user_id = ? AND entry_id = ?`, workerID, entryID)
	return err
}

func (r *userRepo) InsertResumePhoto(ctx context.Context, row model.ResumePhoto) error {
	_, err := r.q.ExecContext(ctx, `
		INSERT INTO resume_photos (id, user_id, sort_order, image, created_at)
		VALUES (?, ?, ?, ?, ?)`,
		row.ID, row.UserID, row.SortOrder, row.Data, model.FormatTime(row.CreatedAt))
	return err
}

func (r *userRepo) DeleteResumePhoto(ctx context.Context, userID, photoID string) error {
	return execTouch(ctx, r.q, `DELETE FROM resume_photos WHERE user_id = ? AND id = ?`, userID, photoID)
}

func (r *userRepo) ListResumePhotos(ctx context.Context, userID string) ([]model.ResumePhoto, error) {
	rows, err := r.q.QueryContext(ctx, `
		SELECT id, user_id, sort_order, created_at
		FROM resume_photos WHERE user_id = ?
		ORDER BY sort_order ASC, id ASC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []model.ResumePhoto
	for rows.Next() {
		photo, err := scanResumePhoto(rows, false)
		if err != nil {
			return nil, err
		}
		out = append(out, photo)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if out == nil {
		out = []model.ResumePhoto{}
	}
	return out, nil
}

func (r *userRepo) GetResumePhoto(ctx context.Context, userID, photoID string) (model.ResumePhoto, error) {
	row := r.q.QueryRowContext(ctx, `
		SELECT id, user_id, sort_order, created_at, image
		FROM resume_photos WHERE user_id = ? AND id = ?`, userID, photoID)
	photo, err := scanResumePhoto(row, true)
	if errors.Is(err, sql.ErrNoRows) {
		return model.ResumePhoto{}, store.ErrNotFound
	}
	if err != nil {
		return model.ResumePhoto{}, err
	}
	if len(photo.Data) == 0 {
		return model.ResumePhoto{}, store.ErrNotFound
	}
	return photo, nil
}

func (r *userRepo) SetResumePhotoOrder(ctx context.Context, userID, photoID string, sortOrder int64) error {
	return execTouch(ctx, r.q, `
		UPDATE resume_photos SET sort_order = ? WHERE user_id = ? AND id = ?`,
		sortOrder, userID, photoID)
}

func scanResumePhoto(row rowScanner, withImage bool) (model.ResumePhoto, error) {
	var photo model.ResumePhoto
	var created string
	var err error
	if withImage {
		err = row.Scan(&photo.ID, &photo.UserID, &photo.SortOrder, &created, &photo.Data)
	} else {
		err = row.Scan(&photo.ID, &photo.UserID, &photo.SortOrder, &created)
	}
	if err != nil {
		return model.ResumePhoto{}, err
	}
	photo.CreatedAt, err = model.ParseTime(created)
	if err != nil {
		return model.ResumePhoto{}, err
	}
	return photo, nil
}

func scanResumeEntry(row rowScanner) (model.ResumeEntry, error) {
	var e model.ResumeEntry
	var created, updated string
	var willing int
	err := row.Scan(
		&e.ID, &e.UserID, &e.Role, &e.EmployerName, &e.EmployerUserID, &e.StartYM, &e.EndYM, &e.Description,
		&willing, &e.EmployerPhone,
		&e.Signature, &e.SignatureAlg, &e.SignerUserID, &e.SignerPublicKey, &e.SignedPayload, &e.SignedAt,
		&created, &updated,
	)
	e.EmployerWilling = willing != 0
	if err != nil {
		return model.ResumeEntry{}, err
	}
	e.CreatedAt, err = model.ParseTime(created)
	if err != nil {
		return model.ResumeEntry{}, err
	}
	e.UpdatedAt, err = model.ParseTime(updated)
	if err != nil {
		return model.ResumeEntry{}, err
	}
	return e, nil
}

func scanResumeRequest(row rowScanner) (model.ResumeSignRequest, error) {
	var req model.ResumeSignRequest
	var created, updated string
	err := row.Scan(
		&req.ID, &req.EntryID, &req.WorkerUserID, &req.EmployerUserID, &req.Status, &req.Payload, &created, &updated,
	)
	if err != nil {
		return model.ResumeSignRequest{}, err
	}
	req.CreatedAt, err = model.ParseTime(created)
	if err != nil {
		return model.ResumeSignRequest{}, err
	}
	req.UpdatedAt, err = model.ParseTime(updated)
	if err != nil {
		return model.ResumeSignRequest{}, err
	}
	return req, nil
}

func boolInt(v bool) int {
	if v {
		return 1
	}
	return 0
}

func execTouch(ctx context.Context, q querier, query string, args ...any) error {
	res, err := q.ExecContext(ctx, query, args...)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return store.ErrNotFound
	}
	return nil
}
