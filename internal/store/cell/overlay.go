package cell

import (
	"context"
	"errors"
	"time"

	"taskgame/internal/model"
	"taskgame/internal/store"
)

// overlayRepos wraps the Repos handed to an InTx callback. Writes stay inside
// the single-cell transaction (no 2PC), but reads that reference a user or a
// webhook owned by another cell are resolved across the OTHER cells.
//
// The local cell is always read through the transaction itself. That matters
// for SQLite, which allows only one connection per database: opening a second
// query against the same database while the transaction holds that connection
// would deadlock.
type overlayRepos struct {
	s     *Store
	inner store.Repos
	cell  int
}

func (o *overlayRepos) Users() store.UserRepo {
	return &overlayUserRepo{s: o.s, inner: o.inner.Users(), cell: o.cell}
}
func (o *overlayRepos) Webhooks() store.WebhookRepo {
	return &overlayWebhookRepo{s: o.s, inner: o.inner.Webhooks(), cell: o.cell}
}
func (o *overlayRepos) Tasks() store.TaskRepo          { return o.inner.Tasks() }
func (o *overlayRepos) Deliveries() store.DeliveryRepo { return o.inner.Deliveries() }
func (o *overlayRepos) Chats() store.ChatRepo {
	return &overlayChatRepo{s: o.s, inner: o.inner.Chats(), cell: o.cell}
}
func (o *overlayRepos) Friends() store.FriendRepo {
	return &overlayFriendRepo{s: o.s, inner: o.inner.Friends(), cell: o.cell}
}
func (o *overlayRepos) Idem() store.IdemRepo { return o.inner.Idem() }
func (o *overlayRepos) Notifications() store.NotificationRepo {
	return &overlayNotificationRepo{s: o.s, inner: o.inner.Notifications(), cell: o.cell}
}

// overlayUserRepo routes reads to the cell that owns the user id, while all
// writes remain in the surrounding transaction's cell.
type overlayUserRepo struct {
	s     *Store
	inner store.UserRepo
	cell  int
}

func (r *overlayUserRepo) others() []store.Store {
	out := make([]store.Store, 0, len(r.s.cells)-1)
	for i, c := range r.s.cells {
		if i != r.cell {
			out = append(out, c)
		}
	}
	return out
}

// repoFor keeps all user-row writes in the cell that owns the user id. When
// that cell is also the transaction's cell we must use the transaction
// connection (SQLite allows only one connection per database). When it is a
// different cell we route through the Store, which writes to that cell only.
// These idempotent / commutative user updates are best-effort across cells:
// this is a cell-based prototype, not a 2PC transaction.
func (r *overlayUserRepo) repoFor(ctx context.Context, id string) store.UserRepo {
	if r.s.byKey(ctx, id, KindUser) == r.cell {
		return r.inner
	}
	return r.s.Users()
}

// Ensure creates the user row in the cell that owns the user id, not in
// whichever cell the current transaction happens to run in. Otherwise a
// cross-cell operation (accepting a task, opening a chat) would duplicate the
// peer's row into the task's cell and skew the user distribution.
func (r *overlayUserRepo) Ensure(ctx context.Context, id string, now time.Time) (model.User, error) {
	return r.repoFor(ctx, id).Ensure(ctx, id, now)
}

func (r *overlayUserRepo) Get(ctx context.Context, id string) (model.User, error) {
	u, err := r.inner.Get(ctx, id)
	if err == nil {
		return u, nil
	}
	if !errors.Is(err, store.ErrNotFound) {
		return u, err
	}
	for _, c := range r.others() {
		if u, gerr := c.Users().Get(ctx, id); gerr == nil {
			return u, nil
		}
	}
	return model.User{}, store.ErrNotFound
}

func (r *overlayUserRepo) InsertRegistered(ctx context.Context, id, email, passwordHash string, now time.Time) (model.User, error) {
	return r.inner.InsertRegistered(ctx, id, email, passwordHash, now)
}

func (r *overlayUserRepo) GetByEmail(ctx context.Context, email string) (model.User, error) {
	u, err := r.inner.GetByEmail(ctx, email)
	if err == nil {
		return u, nil
	}
	if !errors.Is(err, store.ErrNotFound) {
		return u, err
	}
	for _, c := range r.others() {
		if u, gerr := c.Users().GetByEmail(ctx, email); gerr == nil {
			return u, nil
		}
	}
	return model.User{}, store.ErrNotFound
}

func (r *overlayUserRepo) SetNickname(ctx context.Context, id, nickname string) error {
	return r.repoFor(ctx, id).SetNickname(ctx, id, nickname)
}

func (r *overlayUserRepo) SetAvatar(ctx context.Context, id string, jpeg []byte, updatedAt string) error {
	return r.repoFor(ctx, id).SetAvatar(ctx, id, jpeg, updatedAt)
}

func (r *overlayUserRepo) GetAvatar(ctx context.Context, id string) (model.UserAvatar, error) {
	a, err := r.inner.GetAvatar(ctx, id)
	if err == nil {
		return a, nil
	}
	if !errors.Is(err, store.ErrNotFound) {
		return a, err
	}
	for _, c := range r.others() {
		if a, gerr := c.Users().GetAvatar(ctx, id); gerr == nil {
			return a, nil
		}
	}
	return model.UserAvatar{}, store.ErrNotFound
}

func (r *overlayUserRepo) ApplyScore(ctx context.Context, id string, deltaIntegrity, deltaAbility int64) error {
	return r.repoFor(ctx, id).ApplyScore(ctx, id, deltaIntegrity, deltaAbility)
}

func (r *overlayUserRepo) AddScoreEvent(ctx context.Context, ev model.ScoreEvent) error {
	return r.repoFor(ctx, ev.UserID).AddScoreEvent(ctx, ev)
}

func (r *overlayUserRepo) ListScoreEvents(ctx context.Context, userID string, limit int) ([]model.ScoreEvent, error) {
	out, err := r.inner.ListScoreEvents(ctx, userID, limit)
	if err != nil || len(out) > 0 {
		return out, err
	}
	for _, c := range r.others() {
		if more, gerr := c.Users().ListScoreEvents(ctx, userID, limit); gerr == nil && len(more) > 0 {
			return more, nil
		}
	}
	return out, nil
}

func (r *overlayUserRepo) GetProfileExtras(ctx context.Context, id string) (model.ProfileExtras, error) {
	extra, err := r.repoFor(ctx, id).GetProfileExtras(ctx, id)
	if err == nil || !errors.Is(err, store.ErrNotFound) {
		return extra, err
	}
	for _, c := range r.others() {
		if extra, gerr := c.Users().GetProfileExtras(ctx, id); gerr == nil {
			return extra, nil
		}
	}
	return model.ProfileExtras{}, store.ErrNotFound
}

func (r *overlayUserRepo) SetPersonal(ctx context.Context, id string, personal model.Personal) error {
	return r.repoFor(ctx, id).SetPersonal(ctx, id, personal)
}

func (r *overlayUserRepo) SetSigningKey(ctx context.Context, id, alg, publicKey string) error {
	return r.repoFor(ctx, id).SetSigningKey(ctx, id, alg, publicKey)
}

func (r *overlayUserRepo) InsertResumeEntry(ctx context.Context, row model.ResumeEntry) error {
	return r.repoFor(ctx, row.UserID).InsertResumeEntry(ctx, row)
}

func (r *overlayUserRepo) UpdateResumeContent(ctx context.Context, row model.ResumeEntry) error {
	return r.repoFor(ctx, row.UserID).UpdateResumeContent(ctx, row)
}

func (r *overlayUserRepo) SetResumeSignature(ctx context.Context, row model.ResumeEntry) error {
	return r.repoFor(ctx, row.UserID).SetResumeSignature(ctx, row)
}

func (r *overlayUserRepo) GetResumeEntry(ctx context.Context, userID, entryID string) (model.ResumeEntry, error) {
	return r.repoFor(ctx, userID).GetResumeEntry(ctx, userID, entryID)
}

func (r *overlayUserRepo) ListResumeEntries(ctx context.Context, userID string) ([]model.ResumeEntry, error) {
	return r.repoFor(ctx, userID).ListResumeEntries(ctx, userID)
}

func (r *overlayUserRepo) DeleteResumeEntry(ctx context.Context, userID, entryID string) error {
	return r.repoFor(ctx, userID).DeleteResumeEntry(ctx, userID, entryID)
}

func (r *overlayUserRepo) InsertResumeRequest(ctx context.Context, row model.ResumeSignRequest) error {
	return r.repoFor(ctx, row.WorkerUserID).InsertResumeRequest(ctx, row)
}

func (r *overlayUserRepo) UpdateResumeRequest(ctx context.Context, row model.ResumeSignRequest) error {
	return r.repoFor(ctx, row.WorkerUserID).UpdateResumeRequest(ctx, row)
}

func (r *overlayUserRepo) GetResumeRequest(ctx context.Context, id string) (model.ResumeSignRequest, error) {
	row, err := r.inner.GetResumeRequest(ctx, id)
	if err == nil || !errors.Is(err, store.ErrNotFound) {
		return row, err
	}
	for _, c := range r.others() {
		if row, gerr := c.Users().GetResumeRequest(ctx, id); gerr == nil {
			return row, nil
		}
	}
	return model.ResumeSignRequest{}, store.ErrNotFound
}

func (r *overlayUserRepo) ListResumeRequestsByWorker(ctx context.Context, userID string) ([]model.ResumeSignRequest, error) {
	return r.repoFor(ctx, userID).ListResumeRequestsByWorker(ctx, userID)
}

func (r *overlayUserRepo) ListResumeRequestsByEmployer(ctx context.Context, userID string) ([]model.ResumeSignRequest, error) {
	out, err := r.inner.ListResumeRequestsByEmployer(ctx, userID)
	if err != nil {
		return nil, err
	}
	for _, c := range r.others() {
		part, gerr := c.Users().ListResumeRequestsByEmployer(ctx, userID)
		if gerr != nil {
			return nil, gerr
		}
		out = append(out, part...)
	}
	if out == nil {
		out = []model.ResumeSignRequest{}
	}
	return out, nil
}

func (r *overlayUserRepo) CancelPendingResumeRequests(ctx context.Context, workerID, entryID string, now time.Time) error {
	return r.repoFor(ctx, workerID).CancelPendingResumeRequests(ctx, workerID, entryID, now)
}

func (r *overlayUserRepo) DeleteResumeRequests(ctx context.Context, workerID, entryID string) error {
	return r.repoFor(ctx, workerID).DeleteResumeRequests(ctx, workerID, entryID)
}

func (r *overlayUserRepo) InsertResumePhoto(ctx context.Context, row model.ResumePhoto) error {
	return r.repoFor(ctx, row.UserID).InsertResumePhoto(ctx, row)
}

func (r *overlayUserRepo) DeleteResumePhoto(ctx context.Context, userID, photoID string) error {
	return r.repoFor(ctx, userID).DeleteResumePhoto(ctx, userID, photoID)
}

func (r *overlayUserRepo) ListResumePhotos(ctx context.Context, userID string) ([]model.ResumePhoto, error) {
	return r.repoFor(ctx, userID).ListResumePhotos(ctx, userID)
}

func (r *overlayUserRepo) GetResumePhoto(ctx context.Context, userID, photoID string) (model.ResumePhoto, error) {
	return r.repoFor(ctx, userID).GetResumePhoto(ctx, userID, photoID)
}

func (r *overlayUserRepo) SetResumePhotoOrder(ctx context.Context, userID, photoID string, sortOrder int64) error {
	return r.repoFor(ctx, userID).SetResumePhotoOrder(ctx, userID, photoID, sortOrder)
}

// overlayWebhookRepo finds subscriptions in every cell but writes the new
// webhook (and its deliveries) in the current transaction's cell.
type overlayWebhookRepo struct {
	s     *Store
	inner store.WebhookRepo
	cell  int
}

func (r *overlayWebhookRepo) Insert(ctx context.Context, w model.Webhook) error {
	return r.inner.Insert(ctx, w)
}

func (r *overlayWebhookRepo) ListByOwners(ctx context.Context, ownerIDs []string) ([]model.Webhook, error) {
	out, err := r.inner.ListByOwners(ctx, ownerIDs)
	if err != nil {
		return nil, err
	}
	for i, c := range r.s.cells {
		if i == r.cell {
			continue
		}
		part, gerr := c.Webhooks().ListByOwners(ctx, ownerIDs)
		if gerr != nil {
			return nil, gerr
		}
		out = append(out, part...)
	}
	return out, nil
}

// overlayNotificationRepo routes by the recipient's user_id exactly the way
// overlayUserRepo routes score events. A recipient in the transaction's own
// cell is written through the transaction connection (SQLite has one
// connection per database); a recipient in another cell is a best-effort,
// synchronous point write through the Store, outside this transaction.
type overlayNotificationRepo struct {
	s     *Store
	inner store.NotificationRepo
	cell  int
}

func (r *overlayNotificationRepo) repoFor(ctx context.Context, userID string) store.NotificationRepo {
	if r.s.byKey(ctx, userID, KindUser) == r.cell {
		return r.inner
	}
	return r.s.Notifications()
}

func (r *overlayNotificationRepo) Insert(ctx context.Context, n model.NotificationRecord) error {
	return r.repoFor(ctx, n.UserID).Insert(ctx, n)
}

func (r *overlayNotificationRepo) ListByUser(ctx context.Context, userID string, taskID string, limit int, cursor string) ([]model.NotificationRecord, error) {
	return r.repoFor(ctx, userID).ListByUser(ctx, userID, taskID, limit, cursor)
}

func (r *overlayNotificationRepo) CountUnread(ctx context.Context, userID string) (int, error) {
	return r.repoFor(ctx, userID).CountUnread(ctx, userID)
}

func (r *overlayNotificationRepo) MarkRead(ctx context.Context, userID string, ids []string, all bool) (int, error) {
	return r.repoFor(ctx, userID).MarkRead(ctx, userID, ids, all)
}
