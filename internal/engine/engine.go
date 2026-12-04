// Package engine implements the task state machine and webhook enqueue.
package engine

import (
	"context"
	"encoding/json"
	"time"

	"taskgame/internal/id"
	"taskgame/internal/model"
	"taskgame/internal/search"
	"taskgame/internal/store"
	"taskgame/internal/types"
)

const (
	abilityOnSettle     int64 = 10
	integrityOnSettle   int64 = 1
	scoreReasonSettle         = "task_settled"
	scoreRecentLimit          = 20
)

// Engine is safe for concurrent use. Mutations run inside store transactions.
type Engine struct {
	store       store.Store
	now         func() time.Time
	notifier    SignalNotifier
	cdc         TaskChangeRecorder        // optional search-index change recorder
	taskIndex   search.TaskIndex          // optional read-side index for simple listings
	cursorEpoch CursorEpochSource         // optional per-chat generation for cursor invalidation
	bodyStore   EventBodyStore            // optional shared store for webhook event bodies
}

// EventBodyStore stores one copy of a webhook event body so N deliveries keep
// only a small reference. archive.BlobStore satisfies it.
type EventBodyStore interface {
	Put(ctx context.Context, key string, data []byte) (ref string, err error)
	Get(ctx context.Context, ref string) ([]byte, error)
}

// WithEventBodyStore enables de-amplified deliveries: one body blob per event,
// N delivery rows holding only its reference.
func WithEventBodyStore(s EventBodyStore) Option {
	return func(e *Engine) { e.bodyStore = s }
}

// CursorEpochSource reports a chat's cursor generation. A physical cutover
// bumps it so outstanding rowid/offset cursors are detected as stale.
type CursorEpochSource interface {
	Epoch(ctx context.Context, chatID string) (int64, error)
}

// TaskChangeRecorder records a task upsert after the business transaction has
// committed. It is intentionally best effort: the search index is a read
// model, and a full Rebuild can always repair missed changes.
type TaskChangeRecorder interface {
	RecordTask(ctx context.Context, doc search.TaskDoc) error
}

// Option configures an Engine.
type Option func(*Engine)

// WithTaskChangeRecorder attaches the search-index CDC recorder. When absent,
// task writes do not touch the index (the legacy path).
func WithTaskChangeRecorder(r TaskChangeRecorder) Option {
	return func(e *Engine) { e.cdc = r }
}

// WithTaskIndex attaches a read-side index. When present, simple "latest
// tasks" listings are answered from the index (one query) instead of
// scattering to every shard; complex filters still use the store.
func WithTaskIndex(idx search.TaskIndex) Option {
	return func(e *Engine) { e.taskIndex = idx }
}

// WithCursorEpoch attaches a per-chat cursor generation source. After a
// physical message cutover bumps a chat's epoch, ListMessages treats cursors
// minted under the old epoch as stale and restarts from the first page.
func WithCursorEpoch(src CursorEpochSource) Option {
	return func(e *Engine) { e.cursorEpoch = src }
}

// recordTaskDTO is called after a task write commits (from call). Failures are
// best effort: a periodic Rebuild repairs any missed upsert. Recording after
// commit—rather than inside the transaction—avoids ghost index rows when the
// business transaction rolls back.
func (e *Engine) recordTaskDTO(ctx context.Context, t *types.Task) {
	if e.cdc == nil || t == nil || t.Id == "" {
		return
	}
	doc := search.TaskDoc{
		ID: t.Id, Title: t.Title, Description: t.Description,
		Keywords: append([]string{}, t.Keywords...),
		Status:   t.Status, CreatedAt: t.CreatedAt,
	}
	_ = e.cdc.RecordTask(ctx, doc)
}

// IsArbiter is retained for the user DTO. Disputes and arbitration no longer
// exist, so nobody is an arbiter.
func (e *Engine) IsArbiter(userID string) bool { return false }

// WithClock overrides the clock. Tests use this to control time-dependent paths.
func WithClock(now func() time.Time) Option {
	return func(e *Engine) {
		if now != nil {
			e.now = now
		}
	}
}

// New builds an engine. The legacy currency argument is kept for call-site
// compatibility but no longer has any effect.
func New(st store.Store, _ string, opts ...Option) *Engine {
	e := &Engine{store: st, now: time.Now}
	for _, opt := range opts {
		opt(e)
	}
	return e
}

func taskPath(id, action string) string {
	p := "/v1/tasks/" + id
	if action != "" {
		p += "/" + action
	}
	return p
}

func (e *Engine) emit(ctx context.Context, r store.Repos, owners []string, eventType string, data any) error {
	owners = dedupe(owners)
	if len(owners) == 0 {
		return nil
	}
	hooks, err := r.Webhooks().ListByOwners(ctx, owners)
	if err != nil {
		return err
	}
	var matched []model.Webhook
	for _, h := range hooks {
		if contains(h.Events, eventType) {
			matched = append(matched, h)
		}
	}
	if len(matched) == 0 {
		return nil
	}
	now := e.now()
	env := map[string]any{
		"id":         id.New("evt_"),
		"type":       eventType,
		"created_at": model.FormatTime(now),
		"data":       data,
	}
	body, err := json.Marshal(env)
	if err != nil {
		return err
	}
	eventID, _ := env["id"].(string)
	// De-amplification: store the body once and let each delivery hold only a
	// small content-addressed reference. The blob write happens before any
	// delivery row, so a ref is never persisted without its body. Without a
	// store, fall back to the legacy one-full-body-per-delivery behaviour.
	bodyRef := ""
	if e.bodyStore != nil {
		ref, err := e.bodyStore.Put(ctx, "webhook-event:"+eventID, body)
		if err != nil {
			return err
		}
		bodyRef = ref
	}
	for _, h := range matched {
		deliveryBody := string(body)
		if bodyRef != "" {
			deliveryBody = ""
		}
		if err := r.Deliveries().Insert(ctx, model.Delivery{
			ID:        id.New("dlv_"),
			WebhookID: h.ID,
			EventID:   eventID,
			EventType: eventType,
			Body:      deliveryBody,
			BodyRef:   bodyRef,
			Status:    model.DeliveryPending,
			Attempts:  0,
			CreatedAt: now,
		}); err != nil {
			return err
		}
	}
	return nil
}

func (e *Engine) dto(ctx context.Context, r store.Repos, t model.Task) (*types.Task, error) {
	out := e.toTask(t)
	return &out, nil
}

func (e *Engine) recordScore(ctx context.Context, r store.Repos, userID, taskID, reason string, dInt, dAbi int64) error {
	u, err := r.Users().Ensure(ctx, userID, e.now())
	if err != nil {
		return err
	}
	if dInt != 0 || dAbi != 0 {
		if err := r.Users().ApplyScore(ctx, userID, dInt, dAbi); err != nil {
			return err
		}
		u.Integrity += dInt
		u.Ability += dAbi
	}
	ev := model.ScoreEvent{
		ID:             id.New("sco_"),
		UserID:         userID,
		DeltaIntegrity: dInt,
		DeltaAbility:   dAbi,
		Reason:         reason,
		TaskID:         taskID,
		CreatedAt:      e.now(),
	}
	if err := r.Users().AddScoreEvent(ctx, ev); err != nil {
		return err
	}
	return e.emit(ctx, r, []string{userID}, model.EventScoreUpdated, map[string]any{
		"user_id":         u.ID,
		"integrity":       u.Integrity,
		"ability":         u.Ability,
		"delta_integrity": dInt,
		"delta_ability":   dAbi,
		"reason":          reason,
		"task_id":         taskID,
	})
}
