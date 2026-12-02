package engine

import (
	"net/url"

	"taskgame/internal/biz"
	"taskgame/internal/id"
	"taskgame/internal/model"
	"taskgame/internal/types"
)

// maxKeywords bounds how many keywords a task can declare and how long each one is.
const maxKeywords = 20

func (e *Engine) buildTask(publisherID string, req *types.CreateTaskReq) (model.Task, error) {
	if req == nil {
		return model.Task{}, biz.Invalid("request body is required")
	}
	title := trim(req.Title)
	description := trim(req.Description)
	quality := trim(req.Acceptance.Quality)
	if title == "" || len(title) > 200 {
		return model.Task{}, biz.Invalid("title is required and must be at most 200 characters")
	}
	if description == "" || len(description) > 20000 {
		return model.Task{}, biz.Invalid("description is required and must be at most 20000 characters")
	}
	if quality == "" || len(quality) > 2000 {
		return model.Task{}, biz.Invalid("acceptance.quality is required and must be at most 2000 characters")
	}
	if req.Payment.Amount < 0 || req.Payment.Amount > maxMoney {
		return model.Task{}, biz.Invalid("payment.amount is out of range")
	}
	switch req.Payment.Mode {
	case model.PayOneShot, model.PayMilestone:
	default:
		return model.Task{}, biz.Invalid("payment.mode must be one_shot or milestone")
	}
	deadline, err := model.ParseTime(trim(req.Acceptance.Deadline))
	if err != nil {
		return model.Task{}, biz.Invalid("acceptance.deadline must be an RFC3339 timestamp")
	}
	if !deadline.After(e.now()) {
		return model.Task{}, biz.Invalid("acceptance.deadline must be in the future")
	}
	hours := int(req.Acceptance.ReviewHours)
	if hours == 0 {
		hours = defaultReviewHours
	}
	if hours < 1 || hours > maxReviewHours {
		return model.Task{}, biz.Invalid("review_hours must be between 1 and 2160")
	}
	maxRev := int(req.Acceptance.MaxRevisions)
	if maxRev == 0 {
		maxRev = defaultMaxRevisions
	}
	if maxRev < 1 || maxRev > 20 {
		return model.Task{}, biz.Invalid("max_revisions must be between 1 and 20")
	}
	keywords, err := cleanKeywords(req.Keywords)
	if err != nil {
		return model.Task{}, err
	}
	attributes, err := cleanAttributes(req.Attributes)
	if err != nil {
		return model.Task{}, err
	}
	conditions, err := cleanConditions(req.Payment.Conditions)
	if err != nil {
		return model.Task{}, err
	}
	constraints, err := cleanStrings(req.Acceptance.Constraints, 20, 500, "acceptance.constraints")
	if err != nil {
		return model.Task{}, err
	}
	milestones, err := cleanMilestones(req.Payment.Mode, req.Payment.Amount, req.Payment.Milestones)
	if err != nil {
		return model.Task{}, err
	}
	policy, err := cleanPolicy(req.AssigneePolicy)
	if err != nil {
		return model.Task{}, err
	}
	now := e.now()
	return model.Task{
		Title:          title,
		Description:    description,
		Keywords:       keywords,
		Attributes:     attributes,
		Status:         model.StatusDraft,
		PublisherID:    publisherID,
		Payment:        model.Payment{Mode: req.Payment.Mode, Amount: req.Payment.Amount, Milestones: milestones, Conditions: conditions},
		Acceptance:     model.Acceptance{Deadline: deadline, Quality: quality, Constraints: constraints, ReviewHours: hours, MaxRevisions: maxRev},
		AssigneePolicy: policy,
		ExecutorIDs:    []string{},
		CreatedAt:      now,
		UpdatedAt:      now,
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
// requirements are free-form tags (human, agent, experienced, ...) capped and
// deduped like keywords.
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

func cleanConditions(in []string) ([]string, error) {
	allowed := map[string]struct{}{
		"on_accept": {}, "on_milestone_pass": {}, "on_final_confirm": {},
	}
	out, err := cleanStrings(in, 3, 64, "payment.conditions")
	if err != nil {
		return nil, err
	}
	seen := map[string]struct{}{}
	for _, c := range out {
		if _, ok := allowed[c]; !ok {
			return nil, biz.Invalid("payment.conditions contains an unknown value")
		}
		if _, ok := seen[c]; ok {
			return nil, biz.Invalid("payment.conditions contains a duplicate")
		}
		seen[c] = struct{}{}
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

func cleanMilestones(mode string, amount int64, in []types.Milestone) ([]model.Milestone, error) {
	if mode == model.PayOneShot {
		if len(in) > 0 {
			return nil, biz.Invalid("milestones are only valid when payment.mode is milestone")
		}
		return []model.Milestone{}, nil
	}
	if len(in) == 0 || len(in) > 20 {
		return nil, biz.Invalid("milestone payments require between 1 and 20 milestones")
	}
	seen := map[string]struct{}{}
	var sum int64
	out := make([]model.Milestone, 0, len(in))
	for _, m := range in {
		if !id.ValidRefID(m.Id) {
			return nil, biz.Invalid("milestone id must match [A-Za-z0-9_-]{1,64}")
		}
		if _, ok := seen[m.Id]; ok {
			return nil, biz.Invalid("milestone ids must be unique")
		}
		seen[m.Id] = struct{}{}
		if m.Amount < 0 || m.Amount > maxMoney {
			return nil, biz.Invalid("milestone amount is out of range")
		}
		if sum > maxMoney-m.Amount {
			return nil, biz.Invalid("milestone amounts overflow")
		}
		sum += m.Amount
		cond := trim(m.Condition)
		if cond == "" || len(cond) > 500 {
			return nil, biz.Invalid("milestone condition is required")
		}
		if m.Status != "" && m.Status != model.MilestonePending {
			return nil, biz.Invalid("milestone status is assigned by the server")
		}
		out = append(out, model.Milestone{ID: m.Id, Amount: m.Amount, Condition: cond, Status: model.MilestonePending})
	}
	if sum != amount {
		return nil, biz.Invalid("milestone amounts must sum to payment.amount")
	}
	return out, nil
}

func cleanPolicy(p types.AssigneePolicy) (model.AssigneePolicy, error) {
	switch p.Type {
	case model.PolicySpecific:
		if p.MinAbility != nil {
			return model.AssigneePolicy{}, biz.Invalid("min_ability is only valid for criteria")
		}
		ids, err := cleanUserIDs(p.UserIds)
		if err != nil {
			return model.AssigneePolicy{}, err
		}
		if len(ids) == 0 {
			return model.AssigneePolicy{}, biz.Invalid("specific assignee_policy requires user_ids")
		}
		return model.AssigneePolicy{Type: p.Type, UserIDs: ids}, nil
	case model.PolicyCriteria:
		if len(p.UserIds) > 0 {
			return model.AssigneePolicy{}, biz.Invalid("user_ids is only valid for specific")
		}
		if p.MinAbility != nil && *p.MinAbility < 0 {
			return model.AssigneePolicy{}, biz.Invalid("min_ability must be >= 0")
		}
		return model.AssigneePolicy{Type: p.Type, MinAbility: p.MinAbility}, nil
	case model.PolicyOpen:
		if len(p.UserIds) > 0 || p.MinAbility != nil {
			return model.AssigneePolicy{}, biz.Invalid("open assignee_policy does not take user_ids or min_ability")
		}
		return model.AssigneePolicy{Type: p.Type}, nil
	default:
		return model.AssigneePolicy{}, biz.Invalid("assignee_policy.type must be specific, criteria, or open")
	}
}

func cleanUserIDs(in []string) ([]string, error) {
	if len(in) > 100 {
		return nil, biz.Invalid("user_ids has too many items")
	}
	out := make([]string, 0, len(in))
	for _, s := range in {
		s = trim(s)
		if !id.ValidUserID(s) {
			return nil, biz.Invalid("user_ids contains an invalid user id")
		}
		out = append(out, s)
	}
	return dedupe(out), nil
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
