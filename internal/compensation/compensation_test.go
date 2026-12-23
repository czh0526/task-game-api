package compensation

import (
	"context"
	"errors"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
)

const testKind = "test.operation"

func testLog(t *testing.T) *SQLLog {
	t.Helper()
	dsn := "file:" + filepath.Join(t.TempDir(), "saga.db") + "?mode=rwc&_pragma=busy_timeout(5000)"
	l, err := OpenSQLLog(context.Background(), "sqlite", dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = l.Close() })
	return l
}

type fakeHandler struct {
	forwardErr    error
	compensateErr error
	forwardN      atomic.Int64
	compensateN   atomic.Int64
	mu            sync.Mutex
}

func (f *fakeHandler) Forward(context.Context, Record) error {
	f.forwardN.Add(1)
	return f.forwardErr
}
func (f *fakeHandler) Compensate(context.Context, Record) error {
	f.compensateN.Add(1)
	return f.compensateErr
}

func TestCoordinatorExecuteDone(t *testing.T) {
	ctx := context.Background()
	l := testLog(t)
	h := &fakeHandler{}
	c := NewCoordinator(l, "api-1", WithHandler(testKind, h))
	rec := Record{ID: "s1", Kind: testKind, UserID: "usr_a", TaskID: "tsk_1"}
	if err := c.Execute(ctx, rec); err != nil {
		t.Fatal(err)
	}
	got, err := l.Get(ctx, "s1")
	if err != nil || got.State != StateDone {
		t.Fatalf("state: %+v err=%v", got, err)
	}
	// Replay is idempotent.
	if err := c.Execute(ctx, rec); err != nil {
		t.Fatal(err)
	}
	if h.forwardN.Load() != 1 {
		t.Fatalf("forward replayed %d times", h.forwardN.Load())
	}
}

func TestCoordinatorExecuteCompensates(t *testing.T) {
	ctx := context.Background()
	l := testLog(t)
	h := &fakeHandler{forwardErr: errors.New("downstream down")}
	c := NewCoordinator(l, "api-1", WithHandler(testKind, h))
	rec := Record{ID: "s2", Kind: testKind}
	if err := c.Execute(ctx, rec); err == nil {
		t.Fatal("expected forward error")
	}
	got, _ := l.Get(ctx, "s2")
	if got.State != StateCompensated || h.compensateN.Load() != 1 {
		t.Fatalf("state=%s compensateN=%d", got.State, h.compensateN.Load())
	}
}

func TestCoordinatorReconcileLeaseAndRetry(t *testing.T) {
	ctx := context.Background()
	l := testLog(t)
	h := &fakeHandler{compensateErr: errors.New("undo failed")}
	c := NewCoordinator(l, "api-1", WithHandler(testKind, h), WithMaxRetries(2))
	if err := c.Begin(ctx, Record{ID: "s3", Kind: testKind, State: StateCompensating}); err != nil {
		t.Fatal(err)
	}
	n, err := c.ReconcileOnce(ctx, 10)
	if err != nil || n != 1 {
		t.Fatalf("reconcile: n=%d err=%v", n, err)
	}
	got, _ := l.Get(ctx, "s3")
	if got.Attempts != 1 || got.State != StateCompensating {
		t.Fatalf("after retry: %+v", got)
	}
	// Second failure reaches max retries and leaves a visible failed record.
	if _, err := c.ReconcileOnce(ctx, 10); err != nil {
		t.Fatal(err)
	}
	got, _ = l.Get(ctx, "s3")
	if got.Attempts != 2 {
		t.Fatalf("attempts=%d", got.Attempts)
	}
	// Terminal states are never re-claimed.
	if err := l.MarkCompensated(ctx, "s3"); err != nil {
		t.Fatal(err)
	}
	n, _ = c.ReconcileOnce(ctx, 10)
	if n != 0 {
		t.Fatalf("reclaimed terminal saga: %d", n)
	}
}
