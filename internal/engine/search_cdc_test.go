package engine

import (
	"context"
	"testing"

	"taskgame/internal/model"
	"taskgame/internal/search"
	"taskgame/internal/types"
)

// recordingSink is a TaskChangeRecorder that keeps the docs it was given.
type recordingSink struct {
	docs []search.TaskDoc
}

func (s *recordingSink) RecordTask(_ context.Context, doc search.TaskDoc) error {
	s.docs = append(s.docs, doc)
	return nil
}

func TestTaskWriteRecordsCDC(t *testing.T) {
	sink := &recordingSink{}
	e, _, clk := newEngineWith(t, 1_000_000, WithTaskChangeRecorder(sink))
	ctx := context.Background()

	task, err := e.CreateTask(ctx, "usr_publisher", exclusiveReq(clk))
	if err != nil {
		t.Fatal(err)
	}
	if len(sink.docs) != 1 {
		t.Fatalf("recorded docs: %d, want 1", len(sink.docs))
	}
	doc := sink.docs[0]
	if doc.ID != task.Id || doc.Title != task.Title || doc.Status != task.Status {
		t.Fatalf("recorded doc mismatch: %+v vs task %+v", doc, task)
	}
	if doc.CreatedAt == "" {
		t.Fatal("recorded doc has no created_at")
	}

	// Acceptance is still a write (it appends a candidate) and records another
	// upsert; the task moves to assigning until the publisher awards it.
	_, err = e.AcceptTask(ctx, "usr_executor", &types.AcceptTaskReq{TaskId: task.Id})
	if err != nil {
		t.Fatal(err)
	}
	if len(sink.docs) != 2 {
		t.Fatalf("recorded docs after accept: %d, want 2", len(sink.docs))
	}
	if sink.docs[1].Status != model.StatusAssigning {
		t.Fatalf("accept doc status: %q, want assigning", sink.docs[1].Status)
	}
	// Awarding transitions the task to active and records a third upsert.
	if _, err := e.AwardTask(ctx, "usr_publisher", &types.AwardTaskReq{TaskId: task.Id, UserId: "usr_executor"}); err != nil {
		t.Fatal(err)
	}
	if len(sink.docs) != 3 || sink.docs[2].Status != model.StatusActive {
		t.Fatalf("award docs: %+v", sink.docs)
	}
}

func TestTaskWriteWithoutRecorderIsNoop(t *testing.T) {
	e, _, clk := newEngineWith(t, 1_000_000)
	if _, err := e.CreateTask(context.Background(), "usr_publisher", exclusiveReq(clk)); err != nil {
		t.Fatal(err)
	}
	// No panic / no error when no recorder is attached (legacy path).
}
