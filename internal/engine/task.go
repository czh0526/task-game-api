package engine

import (
	"context"
	"errors"
	"net/http"

	"taskgame/internal/biz"
	"taskgame/internal/id"
	"taskgame/internal/model"
	"taskgame/internal/store"
	"taskgame/internal/types"
)

func loadTask(ctx context.Context, r store.Repos, taskID string) (model.Task, error) {
	if !id.ValidTaskID(taskID) {
		return model.Task{}, biz.Invalid("taskId must match ^tsk_")
	}
	t, err := r.Tasks().Lock(ctx, taskID)
	if errors.Is(err, store.ErrNotFound) {
		return model.Task{}, biz.NotFound("task not found")
	}
	return t, err
}

// CreateTask stores an open task. Any user may accept it; there is no draft,
// funding, or assignee policy.
func (e *Engine) CreateTask(ctx context.Context, userID string, req *types.CreateTaskReq) (*types.Task, error) {
	return call(e, ctx, userID, http.MethodPost, "/v1/tasks", req.IdempotencyKey, req, func(ctx context.Context, r store.Repos) (*types.Task, error) {
		if _, err := r.Users().Ensure(ctx, userID, e.now()); err != nil {
			return nil, err
		}
		t, err := e.buildTask(userID, req)
		if err != nil {
			return nil, err
		}
		t.ID = id.New("tsk_")
		if err := r.Tasks().Insert(ctx, t); err != nil {
			return nil, err
		}
		return e.dto(ctx, r, t)
	})
}

// GetTask returns one task.
func (e *Engine) GetTask(ctx context.Context, taskID string) (*types.Task, error) {
	t, err := loadTask(ctx, e.store, taskID)
	if err != nil {
		return nil, err
	}
	return e.dto(ctx, e.store, t)
}

// ListTasks filters the marketplace. Cursor is an opaque offset.
func (e *Engine) ListTasks(ctx context.Context, userID string, req *types.ListTasksReq) (*types.TaskList, error) {
	if scope := trim(req.Scope); scope != "" && userID == "" {
		return nil, biz.Unauthorized("login required for scope")
	}
	if req.Limit < 0 || req.Limit > 100 {
		return nil, biz.Invalid("limit must be between 1 and 100")
	}
	limit := int(req.Limit)
	if limit == 0 {
		limit = 20
	}
	offset, err := decodeCursor(req.Cursor)
	if err != nil {
		return nil, err
	}
	filter, err := taskFilterFromReq(req, userID)
	if err != nil {
		return nil, err
	}
	// When a read-side index is available and the request only uses filters the
	// index understands, answer from the index in one query instead of
	// scattering to every shard. Complex filters fall through to the store.
	if e.taskIndex != nil {
		if list, ok, err := e.listViaIndex(ctx, filter, limit, offset); ok || err != nil {
			return list, err
		}
	}
	filter.Limit = limit + 1
	filter.Offset = offset
	total, err := e.store.Tasks().Count(ctx, filter)
	if err != nil {
		return nil, err
	}
	rows, err := e.store.Tasks().List(ctx, filter)
	if err != nil {
		return nil, err
	}
	var next *string
	if len(rows) > limit {
		rows = rows[:limit]
		next = encodeCursor(offset + limit)
	}
	items := make([]types.Task, 0, len(rows))
	for _, t := range rows {
		dto, err := e.dto(ctx, e.store, t)
		if err != nil {
			return nil, err
		}
		items = append(items, *dto)
	}
	return &types.TaskList{Items: items, Total: total, NextCursor: next}, nil
}

// taskFilterFromReq validates the search parameters carried by a list request
// and maps them onto a store filter. Distance filtering requires both a center
// coordinate and a positive radius.
func taskFilterFromReq(req *types.ListTasksReq, userID string) (model.TaskFilter, error) {
	f := model.TaskFilter{
		Q:                   trim(req.Q),
		Status:              trim(req.Status),
		Keyword:             trim(req.Keyword),
		Urgency:             trim(req.Urgency),
		Recurrence:          trim(req.Recurrence),
		Employment:          trim(req.Employment),
		ExecutorRequirement: trim(req.ExecutorRequirement),
		Sort:                trim(req.Sort),
		Latitude:            req.Latitude,
		Longitude:           req.Longitude,
		RadiusKm:            req.RadiusKm,
	}
	// Scope narrows the listing to a relationship with the signed-in user and
	// is consumed here so it never leaks into another filter.
	switch trim(req.Scope) {
	case "":
		// Public market: no relationship filter.
	case "published":
		f.PublisherID = userID
	case "available":
		// Server forces the two accepting stages, ignoring any status supplied
		// by the caller. The publisher cannot accept their own task, so hide
		// those too.
		f.Status = ""
		f.Statuses = []string{model.StatusOpen, model.StatusAssigning}
		f.ExcludePublisherID = userID
		f.ExcludeExecutorID = userID
	case "applied":
		f.ExecutorID = userID
		f.Status = ""
		f.Statuses = []string{model.StatusOpen, model.StatusAssigning, model.StatusActive, model.StatusInReview}
		if requested := trim(req.Status); requested != "" {
			switch requested {
			case model.StatusOpen, model.StatusAssigning, model.StatusActive, model.StatusInReview:
				f.Statuses = []string{requested}
			default:
				// Out-of-progress status is not an error here: an unmatched
				// status yields an empty page instead.
				f.Statuses = []string{"__none__"}
			}
		}
	default:
		return model.TaskFilter{}, biz.Invalid("unknown scope")
	}
	switch f.Sort {
	case "", "recent", "deadline_asc", "distance_asc":
	default:
		return model.TaskFilter{}, biz.Invalid("unknown sort")
	}
	if (req.Latitude == nil) != (req.Longitude == nil) {
		return model.TaskFilter{}, biz.Invalid("latitude and longitude must be set together")
	}
	if req.Latitude != nil {
		if *req.Latitude < -90 || *req.Latitude > 90 || *req.Longitude < -180 || *req.Longitude > 180 {
			return model.TaskFilter{}, biz.Invalid("invalid coordinates")
		}
		if req.RadiusKm <= 0 || req.RadiusKm > 20015 {
			return model.TaskFilter{}, biz.Invalid("radius_km must be between 0 and 20015")
		}
	}
	return f, nil
}
