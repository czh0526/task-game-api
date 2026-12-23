package engine

import (
	"net/url"

	"taskgame/internal/biz"
	"taskgame/internal/model"
	"taskgame/internal/types"
)

// maxKeywords bounds how many keywords a task can declare and how long each one is.
const maxKeywords = 20

// buildTask validates a create request and builds a task that is immediately
// open for any user to accept. There is no draft, funding, or assignment policy.
func (e *Engine) buildTask(publisherID string, req *types.CreateTaskReq) (model.Task, error) {
	if req == nil {
		return model.Task{}, biz.Invalid("request body is required")
	}
	title := trim(req.Title)
	description := trim(req.Description)
	if title == "" || len(title) > 200 {
		return model.Task{}, biz.Invalid("title is required and must be at most 200 characters")
	}
	if description == "" || len(description) > 20000 {
		return model.Task{}, biz.Invalid("description is required and must be at most 20000 characters")
	}
	keywords, err := cleanKeywords(req.Keywords)
	if err != nil {
		return model.Task{}, err
	}
	attributes, err := cleanAttributes(req.Attributes)
	if err != nil {
		return model.Task{}, err
	}
	now := e.now()
	return model.Task{
		Title:       title,
		Description: description,
		Keywords:    keywords,
		Attributes:  attributes,
		Status:      model.StatusOpen,
		PublisherID: publisherID,
		ExecutorIDs: []string{},
		CreatedAt:   now,
		UpdatedAt:   now,
	}, nil
}

// cleanKeywords trims, validates and dedupes keywords. Each keyword is at most
// 64 bytes; an empty list is allowed and stored as [].
func cleanKeywords(in []string) ([]string, error) {
	out, err := cleanStrings(in, maxKeywords, 64, "keywords")
	if err != nil {
		return nil, err
	}
	out = dedupe(out)
	if out == nil {
		out = []string{}
	}
	return out, nil
}

// cleanAttributes validates the descriptive task attributes. Urgency and
// recurrence default to "other" / "one_time" when omitted. Executor
// requirements are free-form tags capped and deduped like keywords.
func cleanAttributes(in types.TaskAttributes) (model.TaskAttributes, error) {
	out := model.TaskAttributes{Location: trim(in.Location)}
	if len(out.Location) > 128 {
		return model.TaskAttributes{}, biz.Invalid("attributes.location is too long")
	}
	if (in.Latitude == nil) != (in.Longitude == nil) {
		return model.TaskAttributes{}, biz.Invalid("attributes.latitude and longitude must be set together")
	}
	if in.Latitude != nil {
		if *in.Latitude < -90 || *in.Latitude > 90 {
			return model.TaskAttributes{}, biz.Invalid("attributes.latitude must be between -90 and 90")
		}
		if *in.Longitude < -180 || *in.Longitude > 180 {
			return model.TaskAttributes{}, biz.Invalid("attributes.longitude must be between -180 and 180")
		}
		lat, lng := *in.Latitude, *in.Longitude
		out.Latitude, out.Longitude = &lat, &lng
	}
	urgency := trim(in.Urgency)
	if urgency == "" {
		urgency = model.UrgencyOther
	}
	switch urgency {
	case model.UrgencyWithin3Days, model.UrgencyWithinWeek, model.UrgencyOther:
	default:
		return model.TaskAttributes{}, biz.Invalid("attributes.urgency must be within_3_days, within_week, or other")
	}
	out.Urgency = urgency
	recurrence := trim(in.Recurrence)
	if recurrence == "" {
		recurrence = model.RecurrenceOneTime
	}
	switch recurrence {
	case model.RecurrenceOneTime, model.RecurrenceDaily, model.RecurrenceWeekly, model.RecurrenceMonthly:
	default:
		return model.TaskAttributes{}, biz.Invalid("attributes.recurrence must be one_time, daily, weekly, or monthly")
	}
	out.Recurrence = recurrence
	employment := trim(in.Employment)
	switch employment {
	case "", model.EmploymentFullTime, model.EmploymentPartTime, model.EmploymentHourly, model.EmploymentPieceRate, model.EmploymentOther:
	default:
		return model.TaskAttributes{}, biz.Invalid("attributes.employment must be full_time, part_time, hourly, piece_rate, or other")
	}
	out.Employment = employment
	requirements, err := cleanStrings(in.ExecutorRequirements, maxKeywords, 64, "attributes.executor_requirements")
	if err != nil {
		return model.TaskAttributes{}, err
	}
	out.ExecutorRequirements = dedupe(requirements)
	if out.ExecutorRequirements == nil {
		out.ExecutorRequirements = []string{}
	}
	return out, nil
}

func cleanStrings(in []string, maxN, maxLen int, field string) ([]string, error) {
	if len(in) > maxN {
		return nil, biz.Invalid(field + " has too many items")
	}
	out := make([]string, 0, len(in))
	for _, s := range in {
		s = trim(s)
		if s == "" || len(s) > maxLen {
			return nil, biz.Invalid(field + " contains an empty or oversized item")
		}
		out = append(out, s)
	}
	return out, nil
}

func validateWebhookURL(raw string) error {
	u, err := url.ParseRequestURI(raw)
	if err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return biz.Invalid("url must be an absolute http or https URL")
	}
	if len(raw) > 2048 {
		return biz.Invalid("url is too long")
	}
	return nil
}
