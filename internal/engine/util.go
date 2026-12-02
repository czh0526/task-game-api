package engine

import (
	"encoding/base64"
	"strconv"
	"strings"
	"time"

	"taskgame/internal/biz"
	"taskgame/internal/model"
)

func hoursDuration(hours int) time.Duration {
	return time.Duration(hours) * time.Hour
}

func contains(ss []string, s string) bool {
	for _, x := range ss {
		if x == s {
			return true
		}
	}
	return false
}

func dedupe(ss []string) []string {
	seen := make(map[string]struct{}, len(ss))
	out := make([]string, 0, len(ss))
	for _, s := range ss {
		if s == "" {
			continue
		}
		if _, ok := seen[s]; ok {
			continue
		}
		seen[s] = struct{}{}
		out = append(out, s)
	}
	return out
}

func parties(t model.Task, extra ...string) []string {
	ids := []string{t.PublisherID}
	ids = append(ids, t.ExecutorIDs...)
	ids = append(ids, extra...)
	return dedupe(ids)
}

func encodeCursor(offset int) *string {
	s := base64.RawURLEncoding.EncodeToString([]byte(strconv.Itoa(offset)))
	return &s
}

// encodeCursorWithEpoch emits a v2 cursor carrying the chat's cursor generation.
// plane.ParseCursor reads both this and the legacy bare-offset form.
func encodeCursorWithEpoch(offset int, epoch int64) *string {
	s := base64.RawURLEncoding.EncodeToString(
		[]byte("v2|" + strconv.FormatInt(epoch, 10) + "|" + strconv.Itoa(offset)))
	return &s
}

func decodeCursor(s string) (int, error) {
	if s == "" {
		return 0, nil
	}
	b, err := base64.RawURLEncoding.DecodeString(s)
	if err != nil {
		return 0, biz.Invalid("invalid cursor")
	}
	n, err := strconv.Atoi(string(b))
	if err != nil || n < 0 {
		return 0, biz.Invalid("invalid cursor")
	}
	return n, nil
}

func trim(s string) string { return strings.TrimSpace(s) }

func submissionCurrent(s model.Submission) bool {
	return s.Status == "" || s.Status == submissionStatusCurrent
}

func currentSubmissions(subs []model.Submission) []model.Submission {
	out := make([]model.Submission, 0, len(subs))
	for _, s := range subs {
		if submissionCurrent(s) {
			out = append(out, s)
		}
	}
	return out
}

func taskDisputed(t model.Task) bool {
	return t.Status == model.StatusDisputed
}

func clearReview(t *model.Task) {
	t.ReviewDeadline = nil
}

// armReview starts the review clock (default 72h) after a submission.
func (e *Engine) armReview(t *model.Task) {
	hours := t.Acceptance.ReviewHours
	if hours <= 0 {
		hours = defaultReviewHours
	}
	deadline := e.now().Add(hoursDuration(hours))
	t.ReviewDeadline = &deadline
}
