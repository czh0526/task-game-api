-- SQLite schema for Task Game Open Protocol v0.1.
-- JSON columns are TEXT. The MySQL store keeps the same text columns.
-- INTEGER amounts are simulated credits. Timestamps are UTC, fixed-width RFC3339.

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    balance INTEGER NOT NULL,
    integrity INTEGER NOT NULL,
    ability INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    -- Password accounts only. API-key users (usr_publisher, usr_executor) leave both NULL.
    -- password_hash is bcrypt. Never store the plaintext password.
    -- Uniqueness is a partial index created in Open, so older files can ADD COLUMN first.
    email TEXT,
    password_hash TEXT,
    -- Display name. Empty means unset. Not unique, and not a login handle.
    nickname TEXT NOT NULL DEFAULT '',
    -- 720x720 JPEG set by PUT /v1/me/avatar. NULL means no avatar uploaded yet.
    avatar BLOB,
    -- RFC3339 timestamp of the last upload, used as an ETag / cache version.
    avatar_updated_at TEXT NOT NULL DEFAULT '',
    -- When set, the JPEG lives in the BlobStore and avatar is empty. Reads
    -- prefer the ref and fall back to the inline blob for legacy rows.
    avatar_ref TEXT NOT NULL DEFAULT '',
    -- Older name for 特长说明. New writes also fill specialty.
    skill_description TEXT NOT NULL DEFAULT '',
    legal_name TEXT NOT NULL DEFAULT '',
    gender TEXT NOT NULL DEFAULT '',
    age INTEGER NOT NULL DEFAULT 0,
    hukou TEXT NOT NULL DEFAULT '',
    id_number TEXT NOT NULL DEFAULT '',
    contact TEXT NOT NULL DEFAULT '',
    introduction TEXT NOT NULL DEFAULT '',
    specialty TEXT NOT NULL DEFAULT '',
    extra_note TEXT NOT NULL DEFAULT '',
    -- Account-bound Ed25519 public key. The private key never leaves the client.
    signing_alg TEXT NOT NULL DEFAULT '',
    signing_public_key TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    -- JSON array of task keywords (strings), used for homepage categorization.
    keywords TEXT NOT NULL DEFAULT '[]',
    -- JSON object of descriptive attributes (location, urgency, recurrence, executor_requirements).
    attributes TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL,
    publisher_id TEXT NOT NULL,
    payment_mode TEXT NOT NULL,
    payment_amount INTEGER NOT NULL,
    payment_conditions TEXT NOT NULL,
    milestones TEXT NOT NULL,
    acceptance_deadline TEXT NOT NULL,
    acceptance_quality TEXT NOT NULL,
    acceptance_constraints TEXT NOT NULL,
    review_hours INTEGER NOT NULL,
    assignee_policy TEXT NOT NULL,
    competitive TEXT,
    collaborative TEXT,
    executor_ids TEXT NOT NULL,
    winning_submission_id TEXT,
    review_deadline TEXT,
    escrow_id TEXT NOT NULL DEFAULT '',
    dispute_reason TEXT NOT NULL DEFAULT '',
    cancel_reason TEXT NOT NULL DEFAULT '',
    cancel_code TEXT NOT NULL DEFAULT '',
    cancelled_at TEXT,
    chat_id TEXT NOT NULL DEFAULT '',
    funded_at TEXT,
    start_deadline TEXT,
    winner_select_deadline TEXT,
    dispute_role_id TEXT NOT NULL DEFAULT '',
    resolve_json TEXT NOT NULL DEFAULT '',
    max_revisions INTEGER NOT NULL DEFAULT 3,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tasks_created ON tasks (created_at, id);
CREATE INDEX IF NOT EXISTS idx_tasks_review ON tasks (status, review_deadline);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks (status, created_at, id);

CREATE TABLE IF NOT EXISTS submissions (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    milestone_id TEXT NOT NULL DEFAULT '',
    executor_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    -- Large payloads (>4KB) live in the BlobStore and payload keeps '{}' so
    -- legacy readers still see valid JSON. Reads prefer the ref.
    payload_ref TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    role_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'current',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_submissions_task ON submissions (task_id, created_at, id);

CREATE TABLE IF NOT EXISTS escrow_accounts (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL UNIQUE,
    held INTEGER NOT NULL,
    frozen INTEGER NOT NULL,
    currency TEXT NOT NULL,
    -- Compare-and-swap token. Updates match the version they read.
    version INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS escrow_entries (
    id TEXT PRIMARY KEY,
    escrow_id TEXT NOT NULL,
    type TEXT NOT NULL,
    amount INTEGER NOT NULL,
    to_user_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_escrow_entries ON escrow_entries (escrow_id, created_at, id);

CREATE TABLE IF NOT EXISTS webhooks (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    url TEXT NOT NULL,
    secret TEXT NOT NULL,
    events TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_webhooks_owner ON webhooks (owner_id);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id TEXT PRIMARY KEY,
    webhook_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    -- body_ref points to the shared event body in the BlobStore when set,
    -- body is empty and the dispatcher reads the body from the blob. This
    -- de-amplifies one event into N small delivery rows.
    body_ref TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL,
    last_error TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    -- claim_token identifies the worker that moved the row to delivering.
    -- claimed_until is the lease. A crashed worker is retried after it passes.
    claim_token TEXT NOT NULL DEFAULT '',
    claimed_until TEXT
);

CREATE INDEX IF NOT EXISTS idx_deliveries_status ON webhook_deliveries (status, created_at);
-- idx_deliveries_claim is created in migrate after older files gain claimed_until.
-- A CREATE INDEX here fails when webhook_deliveries already exists without that column.

-- type is task (bound to task_id), direct (one row per friend pair), or group
-- (free-form member_ids, a new row on each POST). pair_low and pair_high are
-- set only for direct chats, in ascending user-id order. The unique index is
-- created in Open after older files gain these columns.
CREATE TABLE IF NOT EXISTS chats (
    id TEXT PRIMARY KEY,
    task_id TEXT,
    member_ids TEXT NOT NULL,
    created_at TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'group',
    pair_low TEXT NOT NULL DEFAULT '',
    pair_high TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_chats_task ON chats (task_id);

CREATE TABLE IF NOT EXISTS invites (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_invites_task ON invites (task_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_invites_user ON invites (user_id, status, created_at, id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_invites_task_user ON invites (task_id, user_id);

CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    sender_id TEXT NOT NULL,
    type TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    attachment_ref TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

-- Queries filter by chat_id and then compare the implicit rowid. rowid cannot be named in an index.
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages (chat_id);

-- One read cursor per member per chat. last_read_rowid is messages.rowid.
-- A message is unread when its sender is someone else and its rowid is greater.
-- GET /friends counts this only for type=direct. Task and group chats may store
-- a cursor, and those messages never add to a friend card.
CREATE TABLE IF NOT EXISTS chat_reads (
    user_id TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    last_read_rowid INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, chat_id),
    CHECK (last_read_rowid >= 0)
);

-- Message sharding prototype. Both tables stay empty unless Store.Shards > 1.
-- chat_shards is the global directory and message_outbox is the
-- transactional outbox projected to a shard database after commit.
CREATE TABLE IF NOT EXISTS chat_shards (
    chat_id TEXT PRIMARY KEY,
    shard INTEGER NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS message_outbox (
    id TEXT PRIMARY KEY,
    chat_id TEXT NOT NULL,
    shard INTEGER NOT NULL,
    sender_id TEXT NOT NULL,
    type TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    attachment_ref TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    projected INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS score_events (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    delta_integrity INTEGER NOT NULL,
    delta_ability INTEGER NOT NULL,
    reason TEXT NOT NULL,
    task_id TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_score_events_user ON score_events (user_id, created_at, id);

-- Friendships are mutual and stored once per pair (user_low < user_high).
-- friend_requests.pair_low / pair_high use the same order so only one pending
-- request can exist for a pair. Accepted, declined, and cancelled rows stay
-- so a later request can be created. Groups are personal folders: the other
-- person does not see them. Caps live in the engine (50 groups, 500 friends,
-- 100 pending outgoing requests, group names of 1–32 characters).

CREATE TABLE IF NOT EXISTS friend_requests (
    id TEXT PRIMARY KEY,
    from_user_id TEXT NOT NULL,
    to_user_id TEXT NOT NULL,
    pair_low TEXT NOT NULL,
    pair_high TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (pair_low < pair_high),
    CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled'))
);

CREATE INDEX IF NOT EXISTS idx_friend_req_to ON friend_requests (to_user_id, status, created_at, id);
CREATE INDEX IF NOT EXISTS idx_friend_req_from ON friend_requests (from_user_id, status, created_at, id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_friend_req_pending_pair
    ON friend_requests (pair_low, pair_high) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS friendships (
    user_low TEXT NOT NULL,
    user_high TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_low, user_high),
    CHECK (user_low < user_high)
);

CREATE INDEX IF NOT EXISTS idx_friendships_high ON friendships (user_high, user_low);

CREATE TABLE IF NOT EXISTS friend_groups (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    name TEXT NOT NULL,
    sort_order INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK (length(name) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_friend_groups_owner_name ON friend_groups (owner_id, name);
CREATE INDEX IF NOT EXISTS idx_friend_groups_owner_sort ON friend_groups (owner_id, sort_order, created_at, id);

CREATE TABLE IF NOT EXISTS friend_group_members (
    owner_id TEXT NOT NULL,
    friend_user_id TEXT NOT NULL,
    group_id TEXT NOT NULL,
    PRIMARY KEY (owner_id, friend_user_id)
);

CREATE INDEX IF NOT EXISTS idx_friend_group_members_group ON friend_group_members (group_id);

-- Work-resume entries belong to the worker (user_id). A signature is valid
-- only for the canonical payload stored in signed_payload. Content edits clear it.
CREATE TABLE IF NOT EXISTS resume_entries (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL,
    employer_name TEXT NOT NULL,
    employer_user_id TEXT NOT NULL DEFAULT '',
    start_ym TEXT NOT NULL,
    end_ym TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    employer_willing INTEGER NOT NULL DEFAULT 0,
    employer_phone TEXT NOT NULL DEFAULT '',
    signature TEXT NOT NULL DEFAULT '',
    signature_alg TEXT NOT NULL DEFAULT '',
    signer_user_id TEXT NOT NULL DEFAULT '',
    signer_public_key TEXT NOT NULL DEFAULT '',
    signed_payload TEXT NOT NULL DEFAULT '',
    signed_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_resume_entries_user ON resume_entries (user_id, start_ym, id);

CREATE TABLE IF NOT EXISTS resume_sign_requests (
    id TEXT PRIMARY KEY,
    entry_id TEXT NOT NULL,
    worker_user_id TEXT NOT NULL,
    employer_user_id TEXT NOT NULL,
    status TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_resume_req_worker ON resume_sign_requests (worker_user_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_resume_req_employer ON resume_sign_requests (employer_user_id, status, created_at, id);

CREATE TABLE IF NOT EXISTS resume_photos (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    sort_order INTEGER NOT NULL,
    image BLOB,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_resume_photos_user ON resume_photos (user_id, sort_order, id);

CREATE TABLE IF NOT EXISTS idempotency_keys (
    user_id TEXT NOT NULL,
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    idem_key TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    response_body TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, method, path, idem_key)
);
