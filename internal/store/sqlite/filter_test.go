package sqlite

import (
	"context"
	"path/filepath"
	"sort"
	"testing"
	"time"

	"taskgame/internal/model"
	"taskgame/internal/store/sqlstore"
)

func f64(v float64) *float64 { return &v }

// seedFilterTasks inserts a few tasks around Beijing with known coordinates.
func seedFilterTasks(t *testing.T, st *sqlstore.DB) {
	t.Helper()
	ctx := context.Background()
	now := time.Date(2026, 11, 17, 10, 0, 0, 0, time.UTC)
	tasks := []model.Task{
		{
			ID: "tsk_beijing", Title: "Beijing task", Description: "d",
			Status: model.StatusOpen, PublisherID: "usr_publisher",
			Keywords:   []string{"design", "urgent"},
			Attributes: model.TaskAttributes{Location: "Beijing", Latitude: f64(39.9042), Longitude: f64(116.4074), Urgency: model.UrgencyWithin3Days, Recurrence: model.RecurrenceOneTime, Employment: model.EmploymentFullTime, ExecutorRequirements: []string{"human", "experienced"}},
			CreatedAt:  now, UpdatedAt: now,
		},
		{
			ID: "tsk_shanghai", Title: "Shanghai task", Description: "d",
			Status: model.StatusOpen, PublisherID: "usr_publisher",
			Keywords:   []string{"design"},
			Attributes: model.TaskAttributes{Latitude: f64(31.2304), Longitude: f64(121.4737), Urgency: model.UrgencyWithinWeek, Employment: model.EmploymentPartTime, ExecutorRequirements: []string{"agent"}},
			CreatedAt:  now.Add(time.Minute), UpdatedAt: now,
		},
		{
			ID: "tsk_remote", Title: "Remote task", Description: "d",
			Status: model.StatusOpen, PublisherID: "usr_publisher",
			Attributes: model.TaskAttributes{Recurrence: model.RecurrenceWeekly},
			CreatedAt:  now.Add(2 * time.Minute), UpdatedAt: now,
		},
	}
	for _, task := range tasks {
		if err := st.Tasks().Insert(ctx, task); err != nil {
			t.Fatalf("insert %s: %v", task.ID, err)
		}
	}
}

func TestTaskListFilters(t *testing.T) {
	path := filepath.Join(t.TempDir(), "filter.db")
	st, err := Open("file:"+path+"?mode=rwc", 1000)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	seedFilterTasks(t, st)
	ctx := context.Background()

	ids := func(f model.TaskFilter) []string {
		f.Limit = 100
		rows, err := st.Tasks().List(ctx, f)
		if err != nil {
			t.Fatal(err)
		}
		out := make([]string, 0, len(rows))
		for _, r := range rows {
			out = append(out, r.ID)
		}
		return out
	}

	if got := ids(model.TaskFilter{}); len(got) != 3 {
		t.Fatalf("all tasks: %v", got)
	}

	if got := ids(model.TaskFilter{Keyword: "design"}); len(got) != 2 {
		t.Fatalf("keyword design: %v", got)
	}
	if got := ids(model.TaskFilter{Urgency: model.UrgencyWithin3Days}); len(got) != 1 || got[0] != "tsk_beijing" {
		t.Fatalf("urgency: %v", got)
	}
	if got := ids(model.TaskFilter{Employment: model.EmploymentFullTime}); len(got) != 1 || got[0] != "tsk_beijing" {
		t.Fatalf("employment full_time: %v", got)
	}
	if got := ids(model.TaskFilter{Employment: model.EmploymentPartTime}); len(got) != 1 || got[0] != "tsk_shanghai" {
		t.Fatalf("employment part_time: %v", got)
	}
	if got := ids(model.TaskFilter{ExecutorRequirement: "agent"}); len(got) != 1 || got[0] != "tsk_shanghai" {
		t.Fatalf("executor requirement: %v", got)
	}
	// Beijing center: only the Beijing task within 50 km.
	near := ids(model.TaskFilter{Latitude: f64(39.9042), Longitude: f64(116.4074), RadiusKm: 50, Sort: "distance_asc"})
	if len(near) != 1 || near[0] != "tsk_beijing" {
		t.Fatalf("distance 50km: %v", near)
	}
	// Wide radius: all three coordinates-bearing tasks, nearest first.
	wide := ids(model.TaskFilter{Latitude: f64(39.9042), Longitude: f64(116.4074), RadiusKm: 20000, Sort: "distance_asc"})
	if len(wide) != 2 || wide[0] != "tsk_beijing" || wide[1] != "tsk_shanghai" {
		t.Fatalf("distance 20000km: %v", wide)
	}

	n, err := st.Tasks().Count(ctx, model.TaskFilter{Keyword: "design"})
	if err != nil || n != 2 {
		t.Fatalf("count design: %d %v", n, err)
	}
}

// TestTaskRelationshipFilters exercises the publisher/executor predicates
// added for the list scope. executor_ids is stored as a JSON array, so these
// assertions also cover the dialect's json_each / JSON_CONTAINS path.
func TestTaskRelationshipFilters(t *testing.T) {
	path := filepath.Join(t.TempDir(), "relationship.db")
	st, err := Open("file:"+path+"?mode=rwc", 1000)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	ctx := context.Background()
	now := time.Date(2026, 12, 2, 10, 0, 0, 0, time.UTC)

	tasks := []model.Task{
		{ID: "tsk_me_open", Title: "me/open", Status: model.StatusOpen, PublisherID: "usr_me", ExecutorIDs: []string{}, CreatedAt: now, UpdatedAt: now},
		{ID: "tsk_me_applied", Title: "me/applied", Status: model.StatusOpen, PublisherID: "usr_me", ExecutorIDs: []string{"usr_applicant"}, CreatedAt: now, UpdatedAt: now},
		{ID: "tsk_me_settled", Title: "me/settled", Status: model.StatusSettled, PublisherID: "usr_me", ExecutorIDs: []string{"usr_applicant"}, CreatedAt: now, UpdatedAt: now},
		{ID: "tsk_me_other_won", Title: "me/other-won", Status: model.StatusActive, PublisherID: "usr_me", ExecutorIDs: []string{"usr_other"}, CreatedAt: now, UpdatedAt: now},
		{ID: "tsk_other_open", Title: "other/open", Status: model.StatusOpen, PublisherID: "usr_other", ExecutorIDs: []string{}, CreatedAt: now, UpdatedAt: now},
		{ID: "tsk_other_applied", Title: "other/applied", Status: model.StatusOpen, PublisherID: "usr_other", ExecutorIDs: []string{"usr_applicant", "usr_other"}, CreatedAt: now, UpdatedAt: now},
	}
	for _, task := range tasks {
		if err := st.Tasks().Insert(ctx, task); err != nil {
			t.Fatalf("insert %s: %v", task.ID, err)
		}
	}

	ids := func(f model.TaskFilter) []string {
		f.Limit = 100
		rows, err := st.Tasks().List(ctx, f)
		if err != nil {
			t.Fatal(err)
		}
		out := make([]string, 0, len(rows))
		for _, r := range rows {
			out = append(out, r.ID)
		}
		return out
	}
		assertIDs := func(name string, f model.TaskFilter, want ...string) {
		t.Helper()
		got := ids(f)
		sort.Strings(got)
		expected := append([]string(nil), want...)
		sort.Strings(expected)
		if len(got) != len(expected) {
			t.Fatalf("%s: got %v, want %v", name, got, want)
		}
		for i := range expected {
			if got[i] != expected[i] {
				t.Fatalf("%s: got %v, want %v", name, got, want)
			}
		}
		n, err := st.Tasks().Count(ctx, f)
		if err != nil || n != int64(len(want)) {
			t.Fatalf("%s count: %d %v, want %d", name, n, err, len(want))
		}
	}

	// Publisher only: every task of that publisher, regardless of status.
	assertIDs("publisher", model.TaskFilter{PublisherID: "usr_me"},
		"tsk_me_applied", "tsk_me_open", "tsk_me_other_won", "tsk_me_settled")

	// Exclude publisher: a publisher never sees their own tasks as claimable.
	assertIDs("exclude publisher", model.TaskFilter{ExcludePublisherID: "usr_me"},
		"tsk_other_applied", "tsk_other_open")

	// Executor contains: the JSON array membership must match individual ids.
	assertIDs("executor", model.TaskFilter{ExecutorID: "usr_applicant"},
		"tsk_other_applied", "tsk_me_applied", "tsk_me_settled")
	assertIDs("executor multi", model.TaskFilter{ExecutorID: "usr_other"},
		"tsk_other_applied", "tsk_me_other_won")

	// Exclude executor: tasks where the JSON array does not contain the id.
	assertIDs("exclude executor", model.TaskFilter{ExcludeExecutorID: "usr_applicant"},
		"tsk_other_open", "tsk_me_other_won", "tsk_me_open")

	// Relationships compose with status / statuses exactly as scopes require.
	assertIDs("published + open", model.TaskFilter{PublisherID: "usr_me", Status: model.StatusOpen},
		"tsk_me_applied", "tsk_me_open")
	assertIDs("applied in progress", model.TaskFilter{ExecutorID: "usr_applicant",
		Statuses: []string{model.StatusOpen, model.StatusActive, model.StatusInReview}},
		"tsk_other_applied", "tsk_me_applied")
	assertIDs("available", model.TaskFilter{Status: model.StatusOpen, ExcludePublisherID: "usr_me",
		ExcludeExecutorID: "usr_applicant"}, "tsk_other_open")
	assertIDs("published + exclude", model.TaskFilter{PublisherID: "usr_me", Status: model.StatusOpen,
		ExcludeExecutorID: "usr_applicant"}, "tsk_me_open")
}

func TestTaskEmploymentFilterNewValues(t *testing.T) {
	path := filepath.Join(t.TempDir(), "employment.db")
	st, err := Open("file:"+path+"?mode=rwc", 1000)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	ctx := context.Background()
	now := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)

	cases := []struct {
		id         string
		employment string
	}{
		{"tsk_hourly", model.EmploymentHourly},
		{"tsk_piece", model.EmploymentPieceRate},
		{"tsk_other", model.EmploymentOther},
	}
	for _, tc := range cases {
		task := model.Task{
			ID: tc.id, Title: tc.id, Description: "d",
			Status: model.StatusOpen, PublisherID: "usr_publisher",
			Attributes: model.TaskAttributes{Employment: tc.employment},
			CreatedAt:  now, UpdatedAt: now,
		}
		if err := st.Tasks().Insert(ctx, task); err != nil {
			t.Fatalf("insert %s: %v", tc.id, err)
		}
	}
	for _, tc := range cases {
		rows, err := st.Tasks().List(ctx, model.TaskFilter{Employment: tc.employment, Limit: 100})
		if err != nil {
			t.Fatal(err)
		}
		if len(rows) != 1 || rows[0].ID != tc.id {
			t.Fatalf("employment %s: got %v", tc.employment, rows)
		}
	}
}

func TestTaskFullTextSearch(t *testing.T) {
	path := filepath.Join(t.TempDir(), "q.db")
	st, err := Open("file:"+path+"?mode=rwc", 1000)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	ctx := context.Background()

	now := time.Date(2026, 11, 17, 10, 0, 0, 0, time.UTC)
	tasks := []model.Task{
		{ID: "tsk_title", Title: "Deliver a website", Description: "Build a landing page",
			Status: model.StatusOpen, PublisherID: "usr_publisher", Keywords: []string{"design"},
			CreatedAt: now, UpdatedAt: now},
		{ID: "tsk_desc", Title: "Write docs", Description: "Translate the manual to French",
			Status: model.StatusOpen, PublisherID: "usr_publisher", Keywords: []string{"writing"},
			CreatedAt: now, UpdatedAt: now},
		{ID: "tsk_kw", Title: "Fix bug", Description: "d",
			Status: model.StatusOpen, PublisherID: "usr_publisher", Keywords: []string{"french"},
			CreatedAt: now, UpdatedAt: now},
	}
	for _, task := range tasks {
		if err := st.Tasks().Insert(ctx, task); err != nil {
			t.Fatalf("insert %s: %v", task.ID, err)
		}
	}

	ids := func(q string) []string {
		f := model.TaskFilter{Q: q, Limit: 100}
		rows, err := st.Tasks().List(ctx, f)
		if err != nil {
			t.Fatal(err)
		}
		out := make([]string, 0, len(rows))
		for _, r := range rows {
			out = append(out, r.ID)
		}
		return out
	}

	// Case-insensitive match in title.
	if got := ids("WEBSITE"); len(got) != 1 || got[0] != "tsk_title" {
		t.Fatalf("q title: %v", got)
	}
	// Match in description.
	if got := ids("translate"); len(got) != 1 || got[0] != "tsk_desc" {
		t.Fatalf("q description: %v", got)
	}
	// Match in keywords.
	if got := ids("French"); len(got) != 2 {
		t.Fatalf("q keywords (desc + kw): %v", got)
	}
	// LIKE metacharacters are treated literally.
	if got := ids("%"); len(got) != 0 {
		t.Fatalf("q literal percent: %v", got)
	}
	// Count applies the full-text filter too.
	n, err := st.Tasks().Count(ctx, model.TaskFilter{Q: "French"})
	if err != nil || n != 2 {
		t.Fatalf("count q: %d %v", n, err)
	}
}
