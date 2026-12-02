package integration

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"

	"taskgame/internal/auth"
	"taskgame/internal/biz"
	"taskgame/internal/config"
	"taskgame/internal/handler"
	"taskgame/internal/middleware"
	"taskgame/internal/svc"

	"github.com/zeromicro/go-zero/core/conf"
	"github.com/zeromicro/go-zero/core/logx"
	"github.com/zeromicro/go-zero/core/proc"
	"github.com/zeromicro/go-zero/rest"
	"github.com/zeromicro/go-zero/rest/httpx"
)

// startNotificationServer starts a fresh API process with both API-key and
// JWT credentials, so each new endpoint can be exercised over real HTTP.
func startNotificationServer(t *testing.T) (base, jwtSecret string) {
	t.Helper()
	httpx.SetErrorHandlerCtx(func(ctx context.Context, err error) (int, any) {
		var be *biz.Error
		if errors.As(err, &be) {
			return be.Status, be.Body()
		}
		logx.WithContext(ctx).Errorf("internal: %v", err)
		return http.StatusInternalServerError, map[string]string{"code": "internal", "message": "internal error"}
	})

	dir := t.TempDir()
	port := freePort(t)
	dsn := "file:" + filepath.Join(dir, "notifications.db") + "?mode=rwc&_pragma=busy_timeout(5000)&_pragma=foreign_keys(1)&_txlock=immediate"
	cfgPath := filepath.Join(dir, "taskgame.yaml")
	body := fmt.Sprintf(`
Name: taskgame-api
Host: 127.0.0.1
Port: %d
Mode: test
Timeout: 10000
MaxBytes: 3145728
CpuThreshold: 0
Log:
  Mode: console
  Encoding: plain
  Level: error
  Stat: false
Auth:
  JwtSecret: dev-jwt-secret-change-me-32b
  TokenTTL: 24h
  ApiKeys:
    - Key: dev-publisher-key
      UserId: usr_publisher
    - Key: dev-executor-key
      UserId: usr_executor
Store:
  Driver: sqlite
  DSN: %q
Webhook:
  Mode: log
  Interval: 1s
  Timeout: 1s
  MaxAttempts: 2
`, port, dsn)
	if err := os.WriteFile(cfgPath, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	var c config.Config
	if err := conf.Load(cfgPath, &c); err != nil {
		t.Fatal(err)
	}
	server, err := rest.NewServer(c.RestConf, middleware.LocalDevCORS())
	if err != nil {
		t.Fatal(err)
	}
	sc, err := svc.NewServiceContext(c)
	if err != nil {
		t.Fatal(err)
	}
	handler.RegisterHandlers(server, sc)
	go server.Start()
	t.Cleanup(func() {
		proc.Shutdown()
		_ = sc.Close()
	})
	base = fmt.Sprintf("http://127.0.0.1:%d", port)
	waitHealthy(t, base)
	return base, c.Auth.JwtSecret
}

type notificationItem struct {
	Id          string  `json:"id"`
	UserId      string  `json:"user_id"`
	Type        string  `json:"type"`
	TaskId      string  `json:"task_id"`
	ActorUserId string  `json:"actor_user_id"`
	ReadAt      *string `json:"read_at"`
	CreatedAt   string  `json:"created_at"`
}

type notificationPage struct {
	Items      []notificationItem `json:"items"`
	NextCursor *string            `json:"next_cursor"`
}

func notificationList(t *testing.T, raw []byte) notificationPage {
	t.Helper()
	var out notificationPage
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("decode notification list %s: %v", raw, err)
	}
	return out
}

func TestNotificationEndpointsHTTP(t *testing.T) {
	base, jwtSecret := startNotificationServer(t)

	// Anonymous callers are rejected on all three endpoints.
	for _, tc := range []struct {
		method, path string
		body         any
	}{
		{http.MethodGet, "/v1/me/notifications", nil},
		{http.MethodGet, "/v1/me/notifications/unread-count", nil},
		{http.MethodPost, "/v1/me/notifications/read", map[string]any{"all": true}},
	} {
		status, raw := do(t, tc.method, base+tc.path, "", tc.body)
		if status != http.StatusUnauthorized {
			t.Fatalf("anonymous %s %s: %d %s", tc.method, tc.path, status, raw)
		}
	}

	// Create a task, accept it with a JWT and award it with an API key so the
	// publisher and the executor both have a notification to read back.
	status, raw := do(t, http.MethodPost, base+"/v1/tasks", "dev-publisher-key", map[string]any{
		"title": "Translate release notes", "description": "HTTP notification smoke test",
	}, "Idempotency-Key", "ntf-http-create")
	if status != http.StatusCreated {
		t.Fatalf("create %d %s", status, raw)
	}
	var created struct {
		Id string `json:"id"`
	}
	if err := json.Unmarshal(raw, &created); err != nil || created.Id == "" {
		t.Fatalf("create body %s", raw)
	}
	token, err := auth.SignHS256(jwtSecret, "usr_executor", time.Hour, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	status, raw = doBearer(t, http.MethodPost, base+"/v1/tasks/"+created.Id+"/accept", token, map[string]any{})
	if status != http.StatusOK {
		t.Fatalf("accept %d %s", status, raw)
	}
	status, raw = do(t, http.MethodPost, base+"/v1/tasks/"+created.Id+"/award", "dev-publisher-key", map[string]any{"userId": "usr_executor"})
	if status != http.StatusOK {
		t.Fatalf("award %d %s", status, raw)
	}

	// API-key chain: list the publisher's applied notification, with query
	// parameters and a task_id filter that really reaches the server.
	status, raw = do(t, http.MethodGet, base+"/v1/me/notifications?limit=10&task_id="+created.Id, "dev-publisher-key", nil)
	if status != http.StatusOK {
		t.Fatalf("list notifications %d %s", status, raw)
	}
	page := notificationList(t, raw)
	if len(page.Items) != 1 {
		t.Fatalf("list items %+v", page)
	}
	applied := page.Items[0]
	if applied.Type != "task.applied" || applied.UserId != "usr_publisher" || applied.TaskId != created.Id || applied.ActorUserId != "usr_executor" {
		t.Fatalf("applied item %+v", applied)
	}
	if applied.ReadAt != nil || applied.CreatedAt == "" {
		t.Fatalf("applied timestamps %+v", applied)
	}
	status, raw = do(t, http.MethodGet, base+"/v1/me/notifications?task_id=tsk_none", "dev-publisher-key", nil)
	if status != http.StatusOK || len(notificationList(t, raw).Items) != 0 {
		t.Fatalf("task_id filter %d %s", status, raw)
	}

	// JWT chain: read the executor's awarded notification, then mark it read.
	status, raw = doBearer(t, http.MethodGet, base+"/v1/me/notifications/unread-count", token, nil)
	if status != http.StatusOK {
		t.Fatalf("unread count %d %s", status, raw)
	}
	var count struct {
		UnreadCount int `json:"unread_count"`
	}
	if err := json.Unmarshal(raw, &count); err != nil || count.UnreadCount != 1 {
		t.Fatalf("unread body %s %v", raw, err)
	}
	status, raw = doBearer(t, http.MethodGet, base+"/v1/me/notifications?limit=5", token, nil)
	if status != http.StatusOK {
		t.Fatalf("jwt list %d %s", status, raw)
	}
	awarded := notificationList(t, raw)
	if len(awarded.Items) != 1 || awarded.Items[0].Type != "task.awarded" || awarded.Items[0].UserId != "usr_executor" {
		t.Fatalf("jwt list %+v", awarded)
	}
	status, raw = call(t, http.MethodPost, base+"/v1/me/notifications/read",
		map[string]any{"ids": []string{awarded.Items[0].Id}}, func(req *http.Request) {
			req.Header.Set("Authorization", "Bearer "+token)
			req.Header.Set("Idempotency-Key", "ntf-http-read")
		})
	if status != http.StatusOK {
		t.Fatalf("mark read %d %s", status, raw)
	}
	var marked struct {
		ReadCount int `json:"read_count"`
	}
	if err := json.Unmarshal(raw, &marked); err != nil || marked.ReadCount != 1 {
		t.Fatalf("mark read body %s %v", raw, err)
	}
	status, raw = doBearer(t, http.MethodGet, base+"/v1/me/notifications/unread-count", token, nil)
	if status != http.StatusOK {
		t.Fatalf("unread after read %d %s", status, raw)
	}
	if err := json.Unmarshal(raw, &count); err != nil || count.UnreadCount != 0 {
		t.Fatalf("unread after read body %s %v", raw, err)
	}
}
