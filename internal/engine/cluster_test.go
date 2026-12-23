package engine

import (
	"context"
	"sync"
	"testing"
	"time"

	"taskgame/internal/model"
	"taskgame/internal/store"
	"taskgame/internal/store/mysql"
)

func TestConcurrentIdempotentCreate(t *testing.T) {
	t.Run("sqlite", func(t *testing.T) {
		eng, st, clk := newEngine(t, 1_000_000)
		eng2 := New(st, "credits", WithClock(clk.Now))
		assertOneIdempotentCreate(t, eng, eng2, st, clk)
	})
	t.Run("mysql", func(t *testing.T) {
		st := mysql.OpenIsolated(t, 1_000_000)
		clk := &clock{t: time.Date(2026, 11, 4, 12, 0, 0, 0, time.UTC)}
		eng := New(st, "credits", WithClock(clk.Now))
		eng2 := New(st, "credits", WithClock(clk.Now))
		assertOneIdempotentCreate(t, eng, eng2, st, clk)
	})
}

func assertOneIdempotentCreate(t *testing.T, eng, eng2 *Engine, st store.Store, clk *clock) {
	t.Helper()
	ctx := context.Background()
	req := exclusiveReq(clk)
	req.IdempotencyKey = "same-create"
	var (
		wg   sync.WaitGroup
		ids  [2]string
		errs [2]error
	)
	wg.Add(2)
	go func() {
		defer wg.Done()
		task, err := eng.CreateTask(ctx, "usr_publisher", req)
		errs[0] = err
		if task != nil {
			ids[0] = task.Id
		}
	}()
	go func() {
		defer wg.Done()
		task, err := eng2.CreateTask(ctx, "usr_publisher", req)
		errs[1] = err
		if task != nil {
			ids[1] = task.Id
		}
	}()
	wg.Wait()
	if errs[0] != nil || errs[1] != nil {
		t.Fatalf("errs %v %v", errs[0], errs[1])
	}
	if ids[0] == "" || ids[0] != ids[1] {
		t.Fatalf("ids %q %q", ids[0], ids[1])
	}
	n, err := st.Tasks().Count(ctx, model.TaskFilter{})
	if err != nil || n != 1 {
		t.Fatalf("tasks %d %v", n, err)
	}
}
