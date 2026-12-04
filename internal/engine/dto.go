package engine

import (
	"taskgame/internal/model"
	"taskgame/internal/types"
)

func (e *Engine) toTask(t model.Task) types.Task {
	out := types.Task{
		Title:       t.Title,
		Description: t.Description,
		Keywords:    append([]string{}, nonNil(t.Keywords)...),
		Attributes:  toAttributes(t.Attributes),
		Id:          t.ID,
		Status:      t.Status,
		PublisherId: t.PublisherID,
		ExecutorIds: append([]string{}, nonNil(t.ExecutorIDs)...),
		CreatedAt:   model.FormatTime(t.CreatedAt),
		UpdatedAt:   model.FormatTime(t.UpdatedAt),
	}
	if t.ReviewDeadline != nil {
		s := model.FormatTime(*t.ReviewDeadline)
		out.ReviewDeadline = &s
	}
	return out
}

func toAttributes(a model.TaskAttributes) types.TaskAttributes {
	return types.TaskAttributes{
		Location:             a.Location,
		Latitude:             a.Latitude,
		Longitude:            a.Longitude,
		Urgency:              a.Urgency,
		Recurrence:           a.Recurrence,
		Employment:           a.Employment,
		ExecutorRequirements: append([]string{}, nonNil(a.ExecutorRequirements)...),
	}
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}
