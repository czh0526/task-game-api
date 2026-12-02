package engine

import (
	"encoding/json"
	"time"

	"taskgame/internal/model"
	"taskgame/internal/types"
)

func (e *Engine) toTask(t model.Task, acc *model.EscrowAccount, subs []model.Submission) types.Task {
	out := types.Task{
		Title:          t.Title,
		Description:    t.Description,
		Keywords:       append([]string{}, nonNil(t.Keywords)...),
		Attributes:     toAttributes(t.Attributes),
		Payment:        toPayment(t.Payment),
		Acceptance:     toAcceptance(t.Acceptance),
		AssigneePolicy: toPolicy(t.AssigneePolicy),
		Id:             t.ID,
		Status:         t.Status,
		PublisherId:    t.PublisherID,
		ExecutorIds:    append([]string{}, nonNil(t.ExecutorIDs)...),
		Submissions:    toSubmissions(subs),
		CreatedAt:      model.FormatTime(t.CreatedAt),
		UpdatedAt:      model.FormatTime(t.UpdatedAt),
	}
	if t.ReviewDeadline != nil {
		s := model.FormatTime(*t.ReviewDeadline)
		out.ReviewDeadline = &s
	}
	if deadline := e.openDeadline(t); deadline != nil {
		s := model.FormatTime(*deadline)
		out.OpenDeadline = &s
	}
	if t.ChatID != "" {
		id := t.ChatID
		out.ChatId = &id
	}
	if t.CancelReason != "" {
		s := t.CancelReason
		out.CancelReason = &s
	}
	if t.CancelCode != "" {
		s := t.CancelCode
		out.CancelCode = &s
	}
	if t.CancelledAt != nil {
		s := model.FormatTime(*t.CancelledAt)
		out.CancelledAt = &s
	}
	if props := resolveProposals(t.Resolve); len(props) > 0 {
		out.ResolveProposals = props
	}
	if acc != nil {
		out.Escrow = toEscrow(*acc)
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

func toPayment(p model.Payment) types.Payment {
	out := types.Payment{
		Mode:       p.Mode,
		Amount:     p.Amount,
		Conditions: nonNil(p.Conditions),
	}
	if len(p.Milestones) > 0 {
		out.Milestones = make([]types.Milestone, 0, len(p.Milestones))
		for _, m := range p.Milestones {
			out.Milestones = append(out.Milestones, types.Milestone{
				Id:        m.ID,
				Amount:    m.Amount,
				Condition: m.Condition,
				Status:    m.Status,
			})
		}
	}
	if len(out.Conditions) == 0 {
		out.Conditions = nil
	}
	return out
}

func toAcceptance(a model.Acceptance) types.Acceptance {
	maxRev := a.MaxRevisions
	if maxRev <= 0 {
		maxRev = defaultMaxRevisions
	}
	out := types.Acceptance{
		Deadline:     model.FormatTime(a.Deadline),
		Quality:      a.Quality,
		ReviewHours:  int64(a.ReviewHours),
		MaxRevisions: int64(maxRev),
		Constraints:  nonNil(a.Constraints),
	}
	if len(out.Constraints) == 0 {
		out.Constraints = nil
	}
	return out
}

func toPolicy(p model.AssigneePolicy) types.AssigneePolicy {
	out := types.AssigneePolicy{
		Type:       p.Type,
		MinAbility: p.MinAbility,
	}
	if len(p.UserIDs) > 0 {
		out.UserIds = append([]string{}, p.UserIDs...)
	}
	return out
}

func toEscrow(a model.EscrowAccount) *types.EscrowAccount {
	entries := make([]types.EscrowEntry, 0, len(a.Entries))
	for _, e := range a.Entries {
		entries = append(entries, toEntry(e))
	}
	return &types.EscrowAccount{
		Id:       a.ID,
		Held:     a.Held,
		Frozen:   a.Frozen,
		Currency: a.Currency,
		Entries:  entries,
	}
}

func toSubmissions(subs []model.Submission) []types.Submission {
	out := make([]types.Submission, 0, len(subs))
	for _, s := range subs {
		status := s.Status
		if status == "" {
			status = submissionStatusCurrent
		}
		item := types.Submission{
			Id:         s.ID,
			ExecutorId: s.ExecutorID,
			Note:       s.Note,
			Status:     status,
			CreatedAt:  model.FormatTime(s.CreatedAt),
			Payload:    map[string]any{},
		}
		if len(s.Payload) > 0 {
			_ = json.Unmarshal(s.Payload, &item.Payload)
		}
		if item.Payload == nil {
			item.Payload = map[string]any{}
		}
		if s.MilestoneID != "" {
			ms := s.MilestoneID
			item.MilestoneId = &ms
		}
		out = append(out, item)
	}
	return out
}

func resolveProposals(state model.ResolveState) []types.ResolveProposal {
	var out []types.ResolveProposal
	if state.Publisher != nil {
		out = append(out, toProposal("publisher", *state.Publisher))
	}
	if state.Executor != nil {
		out = append(out, toProposal("executor", *state.Executor))
	}
	return out
}

func toProposal(side string, p model.ResolveProposal) types.ResolveProposal {
	out := types.ResolveProposal{
		UserId:    p.UserID,
		Side:      side,
		Outcome:   p.Outcome,
		Reason:    p.Reason,
		CreatedAt: model.FormatTime(p.At),
	}
	for _, split := range p.Splits {
		out.Splits = append(out.Splits, types.SplitLine{UserId: split.UserID, Amount: split.Amount, ShareBps: split.ShareBps})
	}
	return out
}

func (e *Engine) openDeadline(t model.Task) *time.Time {
	if t.Status != model.StatusOpen || t.FundedAt == nil {
		return nil
	}
	deadline := t.FundedAt.Add(e.openTimeout())
	if !t.Acceptance.Deadline.IsZero() && t.Acceptance.Deadline.Before(deadline) {
		deadline = t.Acceptance.Deadline
	}
	return &deadline
}

func toEntry(e model.EscrowEntry) types.EscrowEntry {
	return types.EscrowEntry{
		Id:        e.ID,
		Type:      e.Type,
		Amount:    e.Amount,
		ToUserId:  e.ToUserID,
		CreatedAt: model.FormatTime(e.CreatedAt),
	}
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}
