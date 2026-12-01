package resume

import (
	"context"
	"errors"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"taskgame/internal/biz"
	"taskgame/internal/id"
	"taskgame/internal/model"
	"taskgame/internal/store"
)

const (
	maxRoleRunes = 40
	maxNameRunes = 80
	maxDescRunes = 1000
	maxEntries   = 30
)

var (
	monthPattern  = regexp.MustCompile(`^\d{4}-(0[1-9]|1[0-2])$`)
	mobilePhone   = regexp.MustCompile(`^1[3-9]\d{9}$`)
	landlinePhone = regexp.MustCompile(`^0\d{2,3}-?\d{7,8}$`)
	entryIDPat    = regexp.MustCompile(`^rsm_[A-Za-z0-9]+$`)
	requestIDPat  = regexp.MustCompile(`^rsq_[A-Za-z0-9]+$`)
)

// EntryInput is the worker-authored content of one resume row.
type EntryInput struct {
	Role            string
	EmployerName    string
	EmployerUserID  string
	Start           string
	End             string
	Description     string
	EmployerWilling bool
	EmployerPhone   string
}

// EntryView is a resume row plus the verification result anyone can recompute.
type EntryView struct {
	model.ResumeEntry
	Status         string
	Valid          bool
	SignerNickname string
	Canonical      string
}

// PhotoView is one gallery image without its bytes.
type PhotoView struct {
	ID        string
	UserID    string
	SortOrder int64
	URL       string
}

// ProfileView is a worker profile. IDNumber is full on the owner's profile
// and masked on the public profile.
type ProfileView struct {
	UserID           string
	Nickname         string
	Personal         model.Personal
	SigningAlg       string
	SigningPublicKey string
	Entries          []EntryView
	Photos           []PhotoView
}

// SigningKeyView is the public key bound to an account.
type SigningKeyView struct {
	Alg        string
	PublicKey  string
	Registered bool
}

// RequestView is a sign request plus the human-readable entry it refers to.
type RequestView struct {
	model.ResumeSignRequest
	WorkerNickname   string
	EmployerNickname string
	Role             string
	EmployerName     string
	Start            string
	End              string
	Description      string
	ContentMatches   bool
	EntryMissing     bool
}

// Service stores skills, resume entries, and employer signatures.
type Service struct {
	store store.Store
	now   func() time.Time
}

func New(st store.Store) *Service {
	return &Service{store: st, now: time.Now}
}

// MyProfile ensures the caller has a user row, then returns their profile
// with the full ID number.
func (s *Service) MyProfile(ctx context.Context, userID string) (ProfileView, error) {
	if err := s.ensureUser(ctx, userID); err != nil {
		return ProfileView{}, err
	}
	return s.loadProfile(ctx, userID, true)
}

// Profile is the public view of a worker. The ID number is masked.
func (s *Service) Profile(ctx context.Context, userID string) (ProfileView, error) {
	view, err := s.loadProfile(ctx, userID, false)
	return view, err
}

func (s *Service) loadProfile(ctx context.Context, userID string, fullID bool) (ProfileView, error) {
	if !id.ValidUserID(userID) {
		return ProfileView{}, biz.NotFound("user not found")
	}
	user, err := s.store.Users().Get(ctx, userID)
	if errors.Is(err, store.ErrNotFound) {
		return ProfileView{}, biz.NotFound("user not found")
	}
	if err != nil {
		return ProfileView{}, err
	}
	extra, err := s.store.Users().GetProfileExtras(ctx, userID)
	if errors.Is(err, store.ErrNotFound) {
		return ProfileView{}, biz.NotFound("user not found")
	}
	if err != nil {
		return ProfileView{}, err
	}
	entries, err := s.store.Users().ListResumeEntries(ctx, userID)
	if err != nil {
		return ProfileView{}, err
	}
	views := make([]EntryView, 0, len(entries))
	for _, entry := range entries {
		views = append(views, s.entryView(ctx, entry))
	}
	personal := extra.Personal
	personal.Age = AgeFromID(personal.IDNumber, s.now())
	if !fullID {
		personal.IDNumber = MaskIDNumber(personal.IDNumber)
	}
	photos, err := s.photoViews(ctx, user.ID)
	if err != nil {
		return ProfileView{}, err
	}
	return ProfileView{
		UserID:           user.ID,
		Nickname:         user.Nickname,
		Personal:         personal,
		SigningAlg:       extra.SigningAlg,
		SigningPublicKey: extra.SigningPublicKey,
		Entries:          views,
		Photos:           photos,
	}, nil
}

// SetPersonal replaces the resume header. It does not touch work entries or signatures.
func (s *Service) SetPersonal(ctx context.Context, userID string, in model.Personal) (ProfileView, error) {
	personal, err := normalizePersonal(in)
	if err != nil {
		return ProfileView{}, err
	}
	personal.Age = AgeFromID(personal.IDNumber, s.now())
	if err := s.ensureUser(ctx, userID); err != nil {
		return ProfileView{}, err
	}
	if err := s.store.Users().SetPersonal(ctx, userID, personal); err != nil {
		return ProfileView{}, err
	}
	return s.MyProfile(ctx, userID)
}

// RegisterSigningKey binds an Ed25519 public key to the caller.
// The private key is not accepted and is not stored.
func (s *Service) RegisterSigningKey(ctx context.Context, userID, alg, publicKey string) (SigningKeyView, error) {
	alg = strings.TrimSpace(alg)
	publicKey = strings.TrimSpace(publicKey)
	if !ValidPublicKey(alg, publicKey) {
		return SigningKeyView{}, biz.Invalid("signing key must be an Ed25519 public key, standard base64")
	}
	if err := s.ensureUser(ctx, userID); err != nil {
		return SigningKeyView{}, err
	}
	if err := s.store.Users().SetSigningKey(ctx, userID, alg, publicKey); err != nil {
		return SigningKeyView{}, err
	}
	return SigningKeyView{Alg: alg, PublicKey: publicKey, Registered: true}, nil
}

// CreateEntry appends an unsigned resume row for the caller.
func (s *Service) CreateEntry(ctx context.Context, userID string, in EntryInput) (EntryView, error) {
	norm, err := normalizeEntry(in)
	if err != nil {
		return EntryView{}, err
	}
	if err := s.ensureUser(ctx, userID); err != nil {
		return EntryView{}, err
	}
	if norm.EmployerUserID != "" {
		if err := s.requireOtherUser(ctx, userID, norm.EmployerUserID); err != nil {
			return EntryView{}, err
		}
	}
	existing, err := s.store.Users().ListResumeEntries(ctx, userID)
	if err != nil {
		return EntryView{}, err
	}
	if len(existing) >= maxEntries {
		return EntryView{}, biz.Invalid("at most 30 resume entries")
	}
	now := s.now().UTC()
	row := model.ResumeEntry{
		ID:              id.New("rsm_"),
		UserID:          userID,
		Role:            norm.Role,
		EmployerName:    norm.EmployerName,
		EmployerUserID:  norm.EmployerUserID,
		StartYM:         norm.Start,
		EndYM:           norm.End,
		Description:     norm.Description,
		EmployerWilling: norm.EmployerWilling,
		EmployerPhone:   norm.EmployerPhone,
		CreatedAt:       now,
		UpdatedAt:       now,
	}
	if err := s.store.Users().InsertResumeEntry(ctx, row); err != nil {
		return EntryView{}, err
	}
	return s.entryView(ctx, row), nil
}

// UpdateEntry replaces the visible work-history fields. Signatures are left
// as stored; the website no longer asks employers to sign these rows.
func (s *Service) UpdateEntry(ctx context.Context, userID, entryID string, in EntryInput) (EntryView, error) {
	current, err := s.ownedEntry(ctx, userID, entryID)
	if err != nil {
		return EntryView{}, err
	}
	norm, err := normalizeEntry(in)
	if err != nil {
		return EntryView{}, err
	}
	if norm.EmployerUserID != "" {
		if err := s.requireOtherUser(ctx, userID, norm.EmployerUserID); err != nil {
			return EntryView{}, err
		}
	}
	next := current
	next.Role = norm.Role
	next.EmployerName = norm.EmployerName
	next.EmployerUserID = norm.EmployerUserID
	next.StartYM = norm.Start
	next.EndYM = norm.End
	next.Description = norm.Description
	next.EmployerWilling = norm.EmployerWilling
	next.EmployerPhone = norm.EmployerPhone
	if sameContent(current, next) {
		return s.entryView(ctx, current), nil
	}
	next.UpdatedAt = s.now().UTC()
	if err := s.store.Users().UpdateResumeContent(ctx, next); err != nil {
		return EntryView{}, err
	}
	return s.entryView(ctx, next), nil
}

// DeleteEntry removes the row and its sign requests.
func (s *Service) DeleteEntry(ctx context.Context, userID, entryID string) error {
	if _, err := s.ownedEntry(ctx, userID, entryID); err != nil {
		return err
	}
	if err := s.store.Users().DeleteResumeRequests(ctx, userID, entryID); err != nil {
		return err
	}
	if err := s.store.Users().DeleteResumeEntry(ctx, userID, entryID); err != nil {
		return err
	}
	return nil
}

// RequestVerification asks a former employer to sign the entry's current content.
func (s *Service) RequestVerification(ctx context.Context, userID, entryID, employerUserID string) (RequestView, error) {
	entry, err := s.ownedEntry(ctx, userID, entryID)
	if err != nil {
		return RequestView{}, err
	}
	employerUserID = strings.TrimSpace(employerUserID)
	if employerUserID == "" {
		employerUserID = entry.EmployerUserID
	}
	if err := s.requireOtherUser(ctx, userID, employerUserID); err != nil {
		return RequestView{}, err
	}
	if entry.EmployerUserID != employerUserID {
		updated, err := s.UpdateEntry(ctx, userID, entryID, EntryInput{
			Role:           entry.Role,
			EmployerName:   entry.EmployerName,
			EmployerUserID: employerUserID,
			Start:          entry.StartYM,
			End:            entry.EndYM,
			Description:    entry.Description,
		})
		if err != nil {
			return RequestView{}, err
		}
		entry = updated.ResumeEntry
	}
	now := s.now().UTC()
	if err := s.store.Users().CancelPendingResumeRequests(ctx, userID, entryID, now); err != nil {
		return RequestView{}, err
	}
	payload := Canonical(RequestBody(entry, employerUserID))
	row := model.ResumeSignRequest{
		ID:             id.New("rsq_"),
		EntryID:        entry.ID,
		WorkerUserID:   userID,
		EmployerUserID: employerUserID,
		Status:         ReqPending,
		Payload:        payload,
		CreatedAt:      now,
		UpdatedAt:      now,
	}
	if err := s.store.Users().InsertResumeRequest(ctx, row); err != nil {
		return RequestView{}, err
	}
	return s.requestView(ctx, row), nil
}

// ListRequests returns inbox (requests to sign) or outbox (requests the caller sent).
func (s *Service) ListRequests(ctx context.Context, userID, box string) ([]RequestView, error) {
	if err := s.ensureUser(ctx, userID); err != nil {
		return nil, err
	}
	var rows []model.ResumeSignRequest
	var err error
	switch box {
	case "", "inbox":
		rows, err = s.store.Users().ListResumeRequestsByEmployer(ctx, userID)
	case "outbox":
		rows, err = s.store.Users().ListResumeRequestsByWorker(ctx, userID)
	default:
		return nil, biz.Invalid("box must be inbox or outbox")
	}
	if err != nil {
		return nil, err
	}
	out := make([]RequestView, 0, len(rows))
	for _, row := range rows {
		out = append(out, s.requestView(ctx, row))
	}
	return out, nil
}

// Sign checks the employer's signature and stores it on the entry.
func (s *Service) Sign(ctx context.Context, employerID, requestID, signature string) (EntryView, error) {
	req, err := s.openRequest(ctx, requestID)
	if err != nil {
		return EntryView{}, err
	}
	if req.EmployerUserID != employerID {
		return EntryView{}, biz.Forbidden("only the requested employer can sign")
	}
	if req.Status == ReqSigned {
		entry, err := s.store.Users().GetResumeEntry(ctx, req.WorkerUserID, req.EntryID)
		if err != nil {
			return EntryView{}, biz.NotFound("resume entry not found")
		}
		return s.entryView(ctx, entry), nil
	}
	if req.Status != ReqPending {
		return EntryView{}, biz.FailedPrecondition("verification request is not pending")
	}
	extra, err := s.store.Users().GetProfileExtras(ctx, employerID)
	if err != nil {
		return EntryView{}, err
	}
	if !ValidPublicKey(extra.SigningAlg, extra.SigningPublicKey) {
		return EntryView{}, biz.FailedPrecondition("register an Ed25519 signing key before signing")
	}
	signature = strings.TrimSpace(signature)
	if !VerifySignature(extra.SigningPublicKey, req.Payload, signature) {
		return EntryView{}, biz.Invalid("signature does not verify")
	}
	entry, err := s.store.Users().GetResumeEntry(ctx, req.WorkerUserID, req.EntryID)
	if errors.Is(err, store.ErrNotFound) {
		return EntryView{}, biz.NotFound("resume entry not found")
	}
	if err != nil {
		return EntryView{}, err
	}
	current := Canonical(RequestBody(entry, employerID))
	now := s.now().UTC()
	if current != req.Payload {
		req.Status = ReqStale
		req.UpdatedAt = now
		_ = s.store.Users().UpdateResumeRequest(ctx, req)
		return EntryView{}, biz.FailedPrecondition("resume entry changed; ask the worker to request verification again")
	}
	// Snapshot the public key that verified this signature. Later account key
	// changes must not be consulted when this entry is verified again.
	entry.Signature = signature
	entry.SignatureAlg = AlgEd25519
	entry.SignerUserID = employerID
	entry.SignerPublicKey = extra.SigningPublicKey
	entry.SignedPayload = req.Payload
	entry.SignedAt = model.FormatTime(now)
	entry.UpdatedAt = now
	if err := s.store.Users().SetResumeSignature(ctx, entry); err != nil {
		return EntryView{}, err
	}
	req.Status = ReqSigned
	req.UpdatedAt = now
	if err := s.store.Users().UpdateResumeRequest(ctx, req); err != nil {
		return EntryView{}, err
	}
	return s.entryView(ctx, entry), nil
}

// Decline marks a pending request declined. Only the requested employer may do it.
func (s *Service) Decline(ctx context.Context, employerID, requestID string) (RequestView, error) {
	req, err := s.openRequest(ctx, requestID)
	if err != nil {
		return RequestView{}, err
	}
	if req.EmployerUserID != employerID {
		return RequestView{}, biz.Forbidden("only the requested employer can decline")
	}
	if req.Status != ReqPending {
		return RequestView{}, biz.FailedPrecondition("verification request is not pending")
	}
	req.Status = ReqDeclined
	req.UpdatedAt = s.now().UTC()
	if err := s.store.Users().UpdateResumeRequest(ctx, req); err != nil {
		return RequestView{}, err
	}
	return s.requestView(ctx, req), nil
}

// Verify recomputes the verdict for one entry. Anyone may call it.
func (s *Service) Verify(ctx context.Context, userID, entryID string) (EntryView, error) {
	if !id.ValidUserID(userID) || !entryIDPat.MatchString(entryID) {
		return EntryView{}, biz.NotFound("resume entry not found")
	}
	entry, err := s.store.Users().GetResumeEntry(ctx, userID, entryID)
	if errors.Is(err, store.ErrNotFound) {
		return EntryView{}, biz.NotFound("resume entry not found")
	}
	if err != nil {
		return EntryView{}, err
	}
	return s.entryView(ctx, entry), nil
}

func (s *Service) ensureUser(ctx context.Context, userID string) error {
	if !id.ValidUserID(userID) {
		return biz.Unauthorized("invalid bearer token")
	}
	_, err := s.store.Users().Ensure(ctx, userID, s.now().UTC())
	return err
}

func (s *Service) requireOtherUser(ctx context.Context, self, other string) error {
	if !id.ValidUserID(other) {
		return biz.Invalid("employer is not a platform user")
	}
	if other == self {
		return biz.Invalid("employer must be a different user")
	}
	_, err := s.store.Users().Get(ctx, other)
	if errors.Is(err, store.ErrNotFound) {
		return biz.Invalid("employer is not a platform user")
	}
	return err
}

func (s *Service) ownedEntry(ctx context.Context, userID, entryID string) (model.ResumeEntry, error) {
	if !entryIDPat.MatchString(entryID) {
		return model.ResumeEntry{}, biz.NotFound("resume entry not found")
	}
	entry, err := s.store.Users().GetResumeEntry(ctx, userID, entryID)
	if errors.Is(err, store.ErrNotFound) {
		return model.ResumeEntry{}, biz.NotFound("resume entry not found")
	}
	if err != nil {
		return model.ResumeEntry{}, err
	}
	return entry, nil
}

func (s *Service) openRequest(ctx context.Context, requestID string) (model.ResumeSignRequest, error) {
	if !requestIDPat.MatchString(requestID) {
		return model.ResumeSignRequest{}, biz.NotFound("verification request not found")
	}
	req, err := s.store.Users().GetResumeRequest(ctx, requestID)
	if errors.Is(err, store.ErrNotFound) {
		return model.ResumeSignRequest{}, biz.NotFound("verification request not found")
	}
	if err != nil {
		return model.ResumeSignRequest{}, err
	}
	return req, nil
}

func (s *Service) entryView(ctx context.Context, entry model.ResumeEntry) EntryView {
	status, valid := Assess(entry)
	nick := ""
	if entry.SignerUserID != "" {
		nick = s.nickname(ctx, entry.SignerUserID)
	}
	canon := entry.SignedPayload
	if canon == "" {
		canon = Canonical(BodyFromEntry(entry))
	}
	return EntryView{
		ResumeEntry:    entry,
		Status:         status,
		Valid:          valid,
		SignerNickname: nick,
		Canonical:      canon,
	}
}

func (s *Service) requestView(ctx context.Context, req model.ResumeSignRequest) RequestView {
	view := RequestView{ResumeSignRequest: req}
	view.WorkerNickname = s.nickname(ctx, req.WorkerUserID)
	view.EmployerNickname = s.nickname(ctx, req.EmployerUserID)
	entry, err := s.store.Users().GetResumeEntry(ctx, req.WorkerUserID, req.EntryID)
	if err != nil {
		view.EntryMissing = true
		return view
	}
	view.Role = entry.Role
	view.EmployerName = entry.EmployerName
	view.Start = entry.StartYM
	view.End = entry.EndYM
	view.Description = entry.Description
	view.ContentMatches = Canonical(RequestBody(entry, req.EmployerUserID)) == req.Payload
	return view
}

func (s *Service) nickname(ctx context.Context, userID string) string {
	user, err := s.store.Users().Get(ctx, userID)
	if err != nil {
		return ""
	}
	return user.Nickname
}

func sameContent(a, b model.ResumeEntry) bool {
	return a.Role == b.Role && a.EmployerName == b.EmployerName && a.EmployerUserID == b.EmployerUserID &&
		a.StartYM == b.StartYM && a.EndYM == b.EndYM && a.Description == b.Description &&
		a.EmployerWilling == b.EmployerWilling && a.EmployerPhone == b.EmployerPhone
}

func normalizeEntry(in EntryInput) (EntryInput, error) {
	role, err := normalizeText(in.Role, maxRoleRunes, true)
	if err != nil {
		return EntryInput{}, biz.Invalid("role must be at most 40 characters")
	}
	name, err := normalizeText(in.EmployerName, maxNameRunes, true)
	if err != nil {
		return EntryInput{}, biz.Invalid("employer name must be at most 80 characters")
	}
	desc, err := normalizeText(in.Description, maxDescRunes, true)
	if err != nil {
		return EntryInput{}, biz.Invalid("description must be at most 1000 characters")
	}
	start := strings.TrimSpace(in.Start)
	end := strings.TrimSpace(in.End)
	if !monthPattern.MatchString(start) {
		return EntryInput{}, biz.Invalid("start must be YYYY-MM")
	}
	if end != "" && !monthPattern.MatchString(end) {
		return EntryInput{}, biz.Invalid("end must be YYYY-MM or empty")
	}
	if end != "" && end < start {
		return EntryInput{}, biz.Invalid("end must not be before start")
	}
	employer := strings.TrimSpace(in.EmployerUserID)
	phone := ""
	if in.EmployerWilling {
		phone, err = normalizeEmployerPhone(in.EmployerPhone)
		if err != nil {
			return EntryInput{}, err
		}
	}
	return EntryInput{
		Role:            role,
		EmployerName:    name,
		EmployerUserID:  employer,
		Start:           start,
		End:             end,
		Description:     desc,
		EmployerWilling: in.EmployerWilling,
		EmployerPhone:   phone,
	}, nil
}

// Chinese mobile is 11 digits starting with 1. Landline is a 0 area code of
// 3 or 4 digits, an optional hyphen, then 7 or 8 digits.
func normalizeEmployerPhone(raw string) (string, error) {
	phone := strings.TrimSpace(raw)
	phone = strings.ReplaceAll(phone, " ", "")
	if mobilePhone.MatchString(phone) || landlinePhone.MatchString(phone) {
		return phone, nil
	}
	return "", biz.Invalid("employer phone must be a Chinese mobile or landline")
}

// normalizeText trims and rejects control characters other than newline and tab.
// emptyOK allows a blank result.
func normalizeText(raw string, maxRunes int, emptyOK bool) (string, error) {
	text := strings.TrimSpace(raw)
	if text == "" {
		if emptyOK {
			return "", nil
		}
		return "", errors.New("empty")
	}
	if utf8.RuneCountInString(text) > maxRunes {
		return "", errors.New("too long")
	}
	for _, r := range text {
		if r == '\n' || r == '\t' {
			continue
		}
		if unicode.IsControl(r) {
			return "", errors.New("control")
		}
	}
	return text, nil
}
