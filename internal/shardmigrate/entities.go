package shardmigrate

import "taskgame/internal/plane"

// UserSpec is the user aggregate: everything addressed by user_id in the
// user domain. Friendships are copied but never deleted on the source — each
// member's shard keeps its own copy, so the source row may be the peer's only
// local view of the relationship.
var UserSpec = EntitySpec{
	Domain:    plane.DomainUser,
	Primary:   "users",
	KeyColumn: "id",
	Tables: []EntityTable{
		{
			Name: "users", Columns: []string{
				"id", "integrity", "ability", "created_at", "email",
				"password_hash", "nickname", "avatar", "avatar_updated_at", "avatar_ref",
			},
			Where: "id = ?", OrderBy: "id", PK: []string{"id"}, Cleanup: true,
		},
		{
			Name: "score_events", Columns: []string{
				"id", "user_id", "delta_integrity", "delta_ability", "reason", "task_id", "created_at",
			},
			Where: "user_id = ?", OrderBy: "id", PK: []string{"id"}, Cleanup: true,
		},
		{
			Name: "notification_records", Columns: []string{
				"id", "user_id", "type", "task_id", "actor_user_id", "read_at", "created_at",
			},
			Where: "user_id = ?", OrderBy: "id", PK: []string{"id"}, Cleanup: true,
		},
		{
			Name: "friend_requests", Columns: []string{
				"id", "from_user_id", "to_user_id", "pair_low", "pair_high",
				"status", "created_at", "updated_at",
			},
			// Requests are stored in the SENDER's shard. A recipient's incoming
			// list is a scatter read, so only from_user_id owns the row.
			Where: "from_user_id = ?", OrderBy: "id", PK: []string{"id"}, Cleanup: true,
		},
		{
			Name: "friendships", Columns: []string{"user_low", "user_high", "created_at"},
			Where: "user_low = ? OR user_high = ?", OrderBy: "user_low, user_high",
			PK: []string{"user_low", "user_high"}, Cleanup: false,
			Args: func(key string) []any { return []any{key, key} },
		},
		{
			Name: "friend_groups", Columns: []string{
				"id", "owner_id", "name", "sort_order", "created_at", "updated_at",
			},
			Where: "owner_id = ?", OrderBy: "id", PK: []string{"id"}, Cleanup: true,
		},
		{
			Name: "friend_group_members", Columns: []string{"owner_id", "friend_user_id", "group_id"},
			Where: "owner_id = ?", OrderBy: "owner_id, friend_user_id",
			PK: []string{"owner_id", "friend_user_id"}, Cleanup: true,
		},
		{
			Name: "idempotency_keys", Columns: []string{
				"user_id", "method", "path", "idem_key", "request_hash", "response_body", "created_at",
			},
			Where: "user_id = ?", OrderBy: "user_id, method, path, idem_key",
			PK: []string{"user_id", "method", "path", "idem_key"}, Cleanup: true,
		},
	},
}

// TaskSpec is the task aggregate: everything addressed by task_id in the
// task domain. webhooks and webhook_deliveries are intentionally absent: they
// are routed by owner id / delivery id, not by a task id, so they do not move
// with a task. They stay on their own shards and are reached by scatter reads.
var TaskSpec = EntitySpec{
	Domain:    plane.DomainTask,
	Primary:   "tasks",
	KeyColumn: "id",
	Tables: []EntityTable{
		{
			Name: "tasks", Columns: []string{
				"id", "title", "description", "keywords", "attributes", "status",
				"publisher_id", "acceptance_deadline", "acceptance_quality",
				"acceptance_constraints", "executor_ids", "review_deadline",
				"cancel_reason", "cancel_code", "cancelled_at", "chat_id",
				"created_at", "updated_at",
			},
			Where: "id = ?", OrderBy: "id", PK: []string{"id"}, Cleanup: true,
		},
	},
}

// EntitySpecFor resolves the CLI's -entity value.
func EntitySpecFor(name string) (EntitySpec, bool) {
	switch name {
	case "user":
		return UserSpec, true
	case "task":
		return TaskSpec, true
	default:
		return EntitySpec{}, false
	}
}
