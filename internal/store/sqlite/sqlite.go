// Package sqlite is the default Store. It uses modernc.org/sqlite (no cgo).
// One connection is used so SQLite writers cannot interleave.
package sqlite

import (
	"context"
	"database/sql"
	"embed"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"taskgame/internal/store/sqlstore"

	_ "modernc.org/sqlite"
)

//go:embed schema.sql
var schemaFS embed.FS

func schemaText() (string, error) {
	b, err := schemaFS.ReadFile("schema.sql")
	if err != nil {
		return "", err
	}
	return string(b), nil
}

// Open creates the database file, applies schema, and returns a Store.
// One connection is used so SQLite writers cannot interleave.
func Open(dsn string, initialBalance int64) (*sqlstore.DB, error) {
	if err := mkdirForDSN(dsn); err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("sqlite open: %w", err)
	}
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)
	ctx := context.Background()
	script, err := schemaText()
	if err != nil {
		_ = db.Close()
		return nil, err
	}
	if err := execScript(ctx, db, script); err != nil {
		_ = db.Close()
		return nil, err
	}
	if err := migrate(ctx, db); err != nil {
		_ = db.Close()
		return nil, err
	}
	for _, pragma := range []string{
		`PRAGMA journal_mode=WAL`,
		`PRAGMA busy_timeout=5000`,
		`PRAGMA foreign_keys=ON`,
	} {
		if _, err := db.ExecContext(ctx, pragma); err != nil {
			_ = db.Close()
			return nil, fmt.Errorf("sqlite %s: %w", pragma, err)
		}
	}
	return sqlstore.New(db, initialBalance, dialect{}), nil
}

// migrate adds columns on databases created before they existed.
// CREATE TABLE IF NOT EXISTS does not alter an existing users table.
func migrate(ctx context.Context, db *sql.DB) error {
	cols, err := userColumns(ctx, db)
	if err != nil {
		return err
	}
	if _, ok := cols["email"]; !ok {
		if _, err := db.ExecContext(ctx, `ALTER TABLE users ADD COLUMN email TEXT`); err != nil {
			return fmt.Errorf("migrate users.email: %w", err)
		}
	}
	if _, ok := cols["password_hash"]; !ok {
		if _, err := db.ExecContext(ctx, `ALTER TABLE users ADD COLUMN password_hash TEXT`); err != nil {
			return fmt.Errorf("migrate users.password_hash: %w", err)
		}
	}
	if _, ok := cols["nickname"]; !ok {
		if _, err := db.ExecContext(ctx, `ALTER TABLE users ADD COLUMN nickname TEXT NOT NULL DEFAULT ''`); err != nil {
			return fmt.Errorf("migrate users.nickname: %w", err)
		}
	}
	// Avatar columns are additive, so older database files get them on startup.
	if err := addColumns(ctx, db, "users", map[string]string{
		"avatar":             "BLOB",
		"avatar_updated_at":  "TEXT NOT NULL DEFAULT ''",
		"avatar_ref":         "TEXT NOT NULL DEFAULT ''",
		"skill_description":  "TEXT NOT NULL DEFAULT ''",
		"legal_name":         "TEXT NOT NULL DEFAULT ''",
		"gender":             "TEXT NOT NULL DEFAULT ''",
		"age":                "INTEGER NOT NULL DEFAULT 0",
		"hukou":              "TEXT NOT NULL DEFAULT ''",
		"id_number":          "TEXT NOT NULL DEFAULT ''",
		"contact":            "TEXT NOT NULL DEFAULT ''",
		"introduction":       "TEXT NOT NULL DEFAULT ''",
		"specialty":          "TEXT NOT NULL DEFAULT ''",
		"extra_note":         "TEXT NOT NULL DEFAULT ''",
		"signing_alg":        "TEXT NOT NULL DEFAULT ''",
		"signing_public_key": "TEXT NOT NULL DEFAULT ''",
	}); err != nil {
		return err
	}
	_, err = db.ExecContext(ctx, `
		CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email
		ON users (email) WHERE email IS NOT NULL AND email != ''`)
	if err != nil {
		return fmt.Errorf("migrate users email index: %w", err)
	}
	if err := addColumns(ctx, db, "resume_entries", map[string]string{
		"employer_willing": "INTEGER NOT NULL DEFAULT 0",
		"employer_phone":   "TEXT NOT NULL DEFAULT ''",
	}); err != nil {
		return err
	}
	if err := addColumns(ctx, db, "tasks", map[string]string{
		"keywords":               "TEXT NOT NULL DEFAULT '[]'",
		"attributes":             "TEXT NOT NULL DEFAULT '{}'",
		"cancel_reason":          "TEXT NOT NULL DEFAULT ''",
		"cancel_code":            "TEXT NOT NULL DEFAULT ''",
		"cancelled_at":           "TEXT",
		"chat_id":                "TEXT NOT NULL DEFAULT ''",
		"funded_at":              "TEXT",
		"start_deadline":         "TEXT",
		"winner_select_deadline": "TEXT",
		"dispute_role_id":        "TEXT NOT NULL DEFAULT ''",
		"resolve_json":           "TEXT NOT NULL DEFAULT ''",
		"max_revisions":          "INTEGER NOT NULL DEFAULT 3",
	}); err != nil {
		return err
	}
	if err := addColumns(ctx, db, "submissions", map[string]string{
		"role_id":     "TEXT NOT NULL DEFAULT ''",
		"status":      "TEXT NOT NULL DEFAULT 'current'",
		"payload_ref": "TEXT NOT NULL DEFAULT ''",
	}); err != nil {
		return err
	}
	// Collaborative invitations bind to a materialized seat. Older databases
	// get the column on startup and keep their task-level invites (empty role).
	if err := addColumns(ctx, db, "invites", map[string]string{
		"role_id": "TEXT NOT NULL DEFAULT ''",
	}); err != nil {
		return err
	}
	// Older chat tables have no type. Group is the historical free-form row.
	// A non-empty task_id is the task thread funding already created.
	if err := addColumns(ctx, db, "chats", map[string]string{
		"type":      "TEXT NOT NULL DEFAULT 'group'",
		"pair_low":  "TEXT NOT NULL DEFAULT ''",
		"pair_high": "TEXT NOT NULL DEFAULT ''",
	}); err != nil {
		return err
	}
	if _, err := db.ExecContext(ctx, `
		UPDATE chats SET type = 'task'
		WHERE task_id IS NOT NULL AND task_id != '' AND (type = '' OR type = 'group')`); err != nil {
		return fmt.Errorf("migrate chats.type: %w", err)
	}
	if _, err := db.ExecContext(ctx, `
		CREATE UNIQUE INDEX IF NOT EXISTS idx_chats_direct_pair
		ON chats (pair_low, pair_high)
		WHERE type = 'direct' AND pair_low != ''`); err != nil {
		return fmt.Errorf("migrate chats direct pair: %w", err)
	}
	if err := addColumns(ctx, db, "escrow_accounts", map[string]string{
		"version": "INTEGER NOT NULL DEFAULT 0",
	}); err != nil {
		return err
	}
	if err := addColumns(ctx, db, "webhook_deliveries", map[string]string{
		"claim_token":   "TEXT NOT NULL DEFAULT ''",
		"claimed_until": "TEXT",
		"body_ref":      "TEXT NOT NULL DEFAULT ''",
	}); err != nil {
		return err
	}
	if _, err := db.ExecContext(ctx, `
		CREATE INDEX IF NOT EXISTS idx_deliveries_claim
		ON webhook_deliveries (status, claimed_until, created_at, id)`); err != nil {
		return fmt.Errorf("migrate deliveries claim index: %w", err)
	}
	return nil
}

func addColumns(ctx context.Context, db *sql.DB, table string, cols map[string]string) error {
	have, err := tableColumns(ctx, db, table)
	if err != nil {
		return err
	}
	names := make([]string, 0, len(cols))
	for name := range cols {
		names = append(names, name)
	}
	sortStrings(names)
	for _, name := range names {
		if _, ok := have[name]; ok {
			continue
		}
		stmt := fmt.Sprintf("ALTER TABLE %s ADD COLUMN %s %s", table, name, cols[name])
		if _, err := db.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("migrate %s.%s: %w", table, name, err)
		}
	}
	return nil
}

func sortStrings(ss []string) {
	for i := 1; i < len(ss); i++ {
		j := i
		for j > 0 && ss[j] < ss[j-1] {
			ss[j], ss[j-1] = ss[j-1], ss[j]
			j--
		}
	}
}

func userColumns(ctx context.Context, db *sql.DB) (map[string]struct{}, error) {
	return tableColumns(ctx, db, "users")
}

func tableColumns(ctx context.Context, db *sql.DB, table string) (map[string]struct{}, error) {
	rows, err := db.QueryContext(ctx, `PRAGMA table_info(`+table+`)`)
	if err != nil {
		return nil, fmt.Errorf("pragma table_info %s: %w", table, err)
	}
	defer rows.Close()
	cols := map[string]struct{}{}
	for rows.Next() {
		var cid int
		var name, colType string
		var notNull, pk int
		var dflt sql.NullString
		if err := rows.Scan(&cid, &name, &colType, &notNull, &dflt, &pk); err != nil {
			return nil, err
		}
		cols[name] = struct{}{}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(cols) == 0 {
		return nil, fmt.Errorf("%s table is missing after schema apply", table)
	}
	return cols, nil
}

func execScript(ctx context.Context, db *sql.DB, script string) error {
	for _, stmt := range strings.Split(script, ";") {
		stmt = strings.TrimSpace(stmt)
		if stmt == "" {
			continue
		}
		if _, err := db.ExecContext(ctx, stmt); err != nil {
			return fmt.Errorf("schema: %w", err)
		}
	}
	return nil
}

func mkdirForDSN(dsn string) error {
	path := sqliteFile(dsn)
	if path == "" {
		return nil
	}
	dir := filepath.Dir(path)
	if dir == "" || dir == "." {
		return nil
	}
	return os.MkdirAll(dir, 0o755)
}

func sqliteFile(dsn string) string {
	s := dsn
	if i := strings.IndexByte(s, '?'); i >= 0 {
		s = s[:i]
	}
	s = strings.TrimPrefix(s, "file:")
	if s == "" || strings.HasPrefix(s, ":memory:") {
		return ""
	}
	return s
}
