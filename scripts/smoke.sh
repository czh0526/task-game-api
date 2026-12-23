#!/usr/bin/env bash
# End-to-end smoke against a running server (default http://127.0.0.1:8891).
#
#   basic:          create (open) → first accept (assigning) → second accept
#                   (still assigning, both in executor_ids) → publisher award
#                   (active, single executor)
#                   → complete (in_review) → confirm (settled), with an
#                   idempotency replay, task chat, scores, and webhook. A
#                   non-publisher award is rejected with 403.
#   workflow:       cancel from open / assigning / active, rejected in in_review
#                   transitions (confirm before review, complete by a non-executor).
#                   Active states are reached through award, not acceptance.
#   friends:        two registered users request, accept, group, unfriend, request again.
#                   direct chat: one thread per pair. A non-friend can open it.
#                   A later call and an unfriended pair reuse that id. Yourself is 400.
#                   History survives unfriend.
#                   unread: a direct message shows on the recipient's friend card, mark-read
#                   clears it, and task chats / group chats / non-friends do not change it.
#   profile:        optional nickname on register, PATCH /me, GET /me, public friend and
#                   score views, duplicate display names, and rejected values.
#
# Start the databases and the API first, from the repo root:
#   docker compose up -d                    # 3 independent MySQL cell databases + Redis
#   CGO_ENABLED=0 go run .                  # loads etc/taskgame.yaml by default
#   # or: make run
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

BASE="${BASE:-http://127.0.0.1:8891}"
PUB_KEY="${PUB_KEY:-dev-publisher-key}"
EXE_KEY="${EXE_KEY:-dev-executor-key}"
CONFIG="${CONFIG:-etc/taskgame.yaml}"
export CGO_ENABLED=0

if ! command -v python3 >/dev/null 2>&1; then
  echo "python3 is required to read JSON responses" >&2
  exit 1
fi
if ! command -v curl >/dev/null 2>&1; then
  echo "curl is required" >&2
  exit 1
fi
if [[ ! -f "$CONFIG" ]]; then
  echo "config not found: $CONFIG (set CONFIG to the yaml the server was started with)" >&2
  exit 1
fi

STAMP="$(date +%s)_$$"

RESP_CODE=""
RESP_BODY=""

request() {
  local method="$1" url="$2" auth_kind="$3" auth_val="$4" body="${5-}" idem="${6-}"
  local tmp code
  tmp="$(mktemp)"
  local -a args
  args=(-sS -o "$tmp" -w '%{http_code}' -X "$method" "$url")
  case "$auth_kind" in
    key) args+=(-H "X-Api-Key: ${auth_val}") ;;
    bearer) args+=(-H "Authorization: Bearer ${auth_val}") ;;
    none) ;;
    *)
      echo "bad auth kind ${auth_kind}" >&2
      rm -f "$tmp"
      exit 1
      ;;
  esac
  if [[ -n "$idem" ]]; then
    args+=(-H "Idempotency-Key: ${idem}")
  fi
  if [[ -n "$body" ]]; then
    args+=(-H "Content-Type: application/json" --data-binary "$body")
  fi
  if ! code="$(curl "${args[@]}")"; then
    RESP_CODE="000"
    RESP_BODY="$(cat "$tmp" 2>/dev/null || true)"
    rm -f "$tmp"
    return 1
  fi
  RESP_CODE="$code"
  RESP_BODY="$(cat "$tmp")"
  rm -f "$tmp"
}

expect_code() {
  local want="$1" what="$2"
  if [[ "$RESP_CODE" != "$want" ]]; then
    echo "${what}: expected HTTP ${want}, got ${RESP_CODE}" >&2
    printf '%s\n' "$RESP_BODY" >&2
    exit 1
  fi
}

# check BODY OP [args...] — python exits non-zero with the payload on stderr.
check() {
  python3 - "$@" <<'PY'
import json, sys

doc = json.loads(sys.argv[1])
op = sys.argv[2]
args = sys.argv[3:]

def fail(msg):
    print(msg, file=sys.stderr)
    print(json.dumps(doc, ensure_ascii=False)[:4000], file=sys.stderr)
    sys.exit(1)

if op == "health_ok":
    if doc.get("status") != "ok":
        fail("health status")
elif op == "status":
    if doc.get("status") != args[0]:
        fail("expected status %s" % args[0])
elif op == "executors_include":
    got = doc.get("executor_ids") or []
    for uid in args:
        if uid not in got:
            fail("executor_ids missing %s (%s)" % (uid, got))
elif op == "executors_eq":
    got = doc.get("executor_ids") or []
    if got != list(args):
        fail("executor_ids %s want %s" % (got, list(args)))
elif op == "settled_ok":
    if doc.get("status") != "settled":
        fail("expected settled")
elif op == "chat_bound":
    chat_id = doc.get("chat_id")
    if not chat_id:
        fail("missing chat_id")
    print(chat_id)
elif op == "members_include":
    if args[0] not in (doc.get("member_ids") or []):
        fail("missing member %s" % args[0])
elif op == "chat_type":
    if doc.get("type") != args[0]:
        fail("chat type %s" % doc.get("type"))
    if args[0] == "task" and not doc.get("task_id"):
        fail("task chat missing task_id")
    if args[0] != "task" and doc.get("task_id"):
        fail("non-task chat has task_id %s" % doc.get("task_id"))
elif op == "list_chat_type":
    items = doc.get("items") or []
    if not items:
        fail("empty chat list")
    for item in items:
        if item.get("type") != args[0]:
            fail("list chat type %s" % item.get("type"))
        if args[0] == "task" and not item.get("task_id"):
            fail("listed task chat missing task_id")
elif op == "message_text":
    items = doc.get("items") or []
    texts = [m.get("text") for m in items]
    if args[0] not in texts:
        fail("missing message %s in %s" % (args[0], texts))
elif op == "note_types":
    types = [item.get("type") for item in (doc.get("items") or [])]
    for want in args:
        if want not in types:
            fail("notification types %s missing %s" % (types, want))
elif op == "note_task_only":
    task_id = args[0]
    for item in (doc.get("items") or []):
        if item.get("task_id") != task_id:
            fail("notification from another task %s" % item.get("task_id"))
elif op == "list_has":
    ids = [item.get("id") for item in (doc.get("items") or [])]
    if args[0] not in ids:
        fail("list missing %s" % args[0])
elif op == "list_lacks":
    ids = [item.get("id") for item in (doc.get("items") or [])]
    if args[0] in ids:
        fail("list unexpectedly has %s" % args[0])
elif op == "error_has":
    code, needle = args[0], args[1]
    if doc.get("code") != code or needle not in str(doc.get("message") or ""):
        fail("expected %s containing %r, got %s %s" % (code, needle, doc.get("code"), doc.get("message")))
elif op == "code":
    if doc.get("code") != args[0]:
        fail("expected code %s" % args[0])
elif op == "eq":
    if str(doc.get(args[0])) != args[1]:
        fail("expected %s=%s got %s" % (args[0], args[1], doc.get(args[0])))
elif op == "gt":
    if not isinstance(doc.get(args[0]), (int, float)) or doc[args[0]] <= float(args[1]):
        fail("expected %s > %s got %s" % (args[0], args[1], doc.get(args[0])))
elif op == "friend_in":
    uid, where = args[0], args[1]
    def ids(bucket):
        return [item.get("user_id") for item in (bucket or [])]
    ungrouped = ids(doc.get("ungrouped"))
    grouped = {}
    for group in doc.get("groups") or []:
        grouped[group.get("name")] = ids(group.get("friends"))
    if where == "ungrouped":
        if uid not in ungrouped:
            fail("%s not ungrouped" % uid)
        for name, members in grouped.items():
            if uid in members:
                fail("%s also in %s" % (uid, name))
    elif uid not in grouped.get(where, []):
        fail("%s not in group %s (%s)" % (uid, where, grouped))
elif op == "no_friend":
    uid = args[0]
    found = [item.get("user_id") for item in (doc.get("ungrouped") or [])]
    for group in doc.get("groups") or []:
        found.extend(item.get("user_id") for item in (group.get("friends") or []))
    if uid in found:
        fail("still friends with %s" % uid)
elif op == "no_group":
    names = [group.get("name") for group in (doc.get("groups") or [])]
    if args[0] in names:
        fail("group %s is visible" % args[0])
elif op == "no_private":
    blob = json.dumps(doc)
    for word in ("email", "password"):
        if word in blob:
            fail("private field %s" % word)
elif op == "friend_unread":
    uid, want = args[0], int(args[1])
    card = None
    buckets = list(doc.get("ungrouped") or [])
    for group in doc.get("groups") or []:
        buckets.extend(group.get("friends") or [])
    for item in buckets:
        if item.get("user_id") != uid:
            continue
        if card is not None:
            fail("%s listed twice" % uid)
        card = item
    if card is None:
        fail("friend %s missing" % uid)
    if card.get("unread_count") != want:
        fail("unread for %s is %s want %s" % (uid, card.get("unread_count"), want))
    if len(args) >= 3:
        expect = args[2]
        got = card.get("direct_chat_id")
        if expect == "none":
            if got not in (None, ""):
                fail("direct_chat_id %s" % got)
        elif got != expect:
            fail("direct_chat_id %s want %s" % (got, expect))
elif op == "has_request":
    ids = [item.get("id") for item in (doc.get("items") or [])]
    if args[0] not in ids:
        fail("request list missing %s" % args[0])
elif op == "user_field":
    got = (doc.get("user") or {}).get(args[0])
    if str(got) != args[1]:
        fail("user.%s %s want %s" % (args[0], got, args[1]))
elif op == "absent":
    if args[0] in doc:
        fail("field %s should be absent" % args[0])
elif op == "friend_nickname":
    uid, want = args[0], args[1]
    card = None
    buckets = list(doc.get("ungrouped") or [])
    for group in doc.get("groups") or []:
        buckets.extend(group.get("friends") or [])
    for item in buckets:
        if item.get("user_id") == uid:
            card = item
            break
    if card is None:
        fail("friend %s missing" % uid)
    if "nickname" not in card:
        fail("friend %s has no nickname field" % uid)
    if card.get("nickname") != want:
        fail("nickname for %s is %s want %s" % (uid, card.get("nickname"), want))
    if "email" in card or "password" in card:
        fail("friend card leaked a private field")
else:
    fail("unknown check %s" % op)
PY
}

task_body() {
  python3 - "$@" <<'PY'
import json, sys
title, desc = sys.argv[1], sys.argv[2]
doc = {
    "title": title,
    "description": desc,
    "keywords": ["smoke"],
}
print(json.dumps(doc, separators=(",", ":")))
PY
}

mint() {
  local user="$1" tok
  if ! tok="$(go run ./cmd/token -f "$CONFIG" -user "$user")"; then
    echo "failed to mint JWT for ${user}" >&2
    exit 1
  fi
  tok="${tok//$'\n'/}"
  if [[ "$tok" != *.*.* ]]; then
    echo "token command did not print a JWT for ${user}" >&2
    printf '%s\n' "$tok" >&2
    exit 1
  fi
  printf '%s' "$tok"
}

json_id() {
  python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])' <<<"$1"
}

wait_health() {
  local i
  echo "health ${BASE}/health"
  # Cold `go run` can take a while to listen. Bail out with the start command
  # if nothing answers. An already-running server returns on the first try.
  for i in $(seq 1 60); do
    if request GET "${BASE}/health" none ""; then
      if [[ "$RESP_CODE" == "200" ]]; then
        check "$RESP_BODY" health_ok
        echo "health ok"
        return 0
      fi
    fi
    sleep 0.5
  done
  echo "No server at ${BASE}/health." >&2
  echo "Start it in another shell from the repo root:" >&2
  echo "  docker compose up -d" >&2
  echo "  CGO_ENABLED=0 go run ." >&2
  echo "  # or: make run" >&2
  exit 1
}

run_basic() {
  local idem="smoke-basic-${STAMP}" body id replay_id chat_id second_tok
  echo "== basic create/multi-accept/award/complete/confirm =="
  body="$(task_body "Translate release notes" "Translate the v0.1 notes from Chinese to English.")"
  request POST "${BASE}/v1/tasks" key "$PUB_KEY" "$body" "$idem"
  expect_code 201 "create"
  id="$(json_id "$RESP_BODY")"
  check "$RESP_BODY" status open
  echo "created ${id} open"

  # Relationship scopes: my published tasks, open tasks I can still claim.
  request GET "${BASE}/v1/tasks?scope=published" key "$PUB_KEY"
  expect_code 200 "published scope"
  check "$RESP_BODY" list_has "$id"
  request GET "${BASE}/v1/tasks?scope=published" key "$EXE_KEY"
  expect_code 200 "published scope hides other publishers"
  check "$RESP_BODY" list_lacks "$id"
  request GET "${BASE}/v1/tasks?scope=available" key "$EXE_KEY"
  expect_code 200 "available scope"
  check "$RESP_BODY" list_has "$id"
  request GET "${BASE}/v1/tasks?scope=available" key "$PUB_KEY"
  expect_code 200 "available scope hides own tasks"
  check "$RESP_BODY" list_lacks "$id"
  request GET "${BASE}/v1/tasks?scope=published" none ""
  expect_code 401 "anonymous scope rejected"

  request POST "${BASE}/v1/tasks" key "$PUB_KEY" "$body" "$idem"
  expect_code 201 "idempotency replay"
  replay_id="$(json_id "$RESP_BODY")"
  if [[ "$replay_id" != "$id" ]]; then
    echo "idempotency replay returned ${replay_id}" >&2
    exit 1
  fi

  # The publisher opens a task chat; candidates join it as they apply.
  request POST "${BASE}/v1/chats" key "$PUB_KEY" "{\"task_id\":\"${id}\",\"member_ids\":[\"usr_executor\"]}" "chat-${idem}"
  expect_code 201 "bind task chat"
  chat_id="$(json_id "$RESP_BODY")"
  check "$RESP_BODY" chat_type task
  echo "task chat=${chat_id}"
  request GET "${BASE}/v1/chats/${chat_id}" key "$PUB_KEY"
  expect_code 200 "publisher reads bound chat"
  check "$RESP_BODY" chat_type task
  request GET "${BASE}/v1/chats/${chat_id}/messages" key "$PUB_KEY"
  expect_code 200 "empty chat history"
  request POST "${BASE}/v1/chats/${chat_id}/messages" key "$PUB_KEY" '{"type":"text","text":"hello"}' "msg-${idem}"
  expect_code 201 "chat message"
  request GET "${BASE}/v1/chats/${chat_id}/messages" key "$PUB_KEY"
  expect_code 200 "chat history"
  check "$RESP_BODY" message_text hello
  request GET "${BASE}/v1/chats?task_id=${id}" key "$PUB_KEY"
  expect_code 200 "list task chats"
  check "$RESP_BODY" list_chat_type task

  # First candidate applies. The task moves to assigning and the user is
  # appended to executor_ids; the publisher's award is what activates it.
  request POST "${BASE}/v1/tasks/${id}/accept" key "$EXE_KEY" ""
  expect_code 200 "accept"
  check "$RESP_BODY" status assigning
  check "$RESP_BODY" executors_include usr_executor
  request GET "${BASE}/v1/chats/${chat_id}" key "$EXE_KEY"
  expect_code 200 "executor joined chat"
  check "$RESP_BODY" members_include usr_executor
  echo "accepted (assigning)"

  # Assigning still accepts more candidates from other users.
  second_tok="$(mint usr_executor_smoke2)"
  request GET "${BASE}/v1/tasks?scope=available" bearer "$second_tok" ""
  expect_code 200 "available scope includes assigning task"
  check "$RESP_BODY" list_has "$id"

  # Once applied, the task leaves "available" for that user and enters
  # "applied" while it is still in progress.
  request GET "${BASE}/v1/tasks?scope=available" key "$EXE_KEY"
  expect_code 200 "available scope hides my application"
  check "$RESP_BODY" list_lacks "$id"
  request GET "${BASE}/v1/tasks?scope=applied" key "$EXE_KEY"
  expect_code 200 "applied scope"
  check "$RESP_BODY" list_has "$id"

  # A second, distinct user applies while the task is assigning. Both users
  # accumulate in executor_ids; neither has been awarded anything yet.
  request POST "${BASE}/v1/tasks/${id}/accept" bearer "$second_tok" ""
  expect_code 200 "second accept"
  check "$RESP_BODY" status assigning
  check "$RESP_BODY" executors_include usr_executor usr_executor_smoke2
  echo "second candidate accepted (still assigning)"

  # Only the publisher may select the executor.
  request POST "${BASE}/v1/tasks/${id}/award" key "$EXE_KEY" '{"userId":"usr_executor"}'
  expect_code 403 "non-publisher cannot award"
  check "$RESP_BODY" code forbidden

  # The publisher awards one candidate: task goes active and executor_ids
  # collapses to just the winner.
  request POST "${BASE}/v1/tasks/${id}/award" key "$PUB_KEY" '{"userId":"usr_executor"}'
  expect_code 200 "award"
  check "$RESP_BODY" status active
  check "$RESP_BODY" executors_eq usr_executor
  echo "awarded (active, single executor)"

  # The winner keeps seeing the in-progress task; the loser no longer does.
  request GET "${BASE}/v1/tasks?scope=applied" key "$EXE_KEY"
  expect_code 200 "applied scope keeps winner"
  check "$RESP_BODY" list_has "$id"
  request GET "${BASE}/v1/tasks?scope=applied" bearer "$second_tok"
  expect_code 200 "applied scope drops loser"
  check "$RESP_BODY" list_lacks "$id"

  # Notification center: the publisher saw both applications, the winner saw
  # an award, and the losing candidate saw an unselected notice. Records are
  # keyed by recipient and can be filtered by task.
  request GET "${BASE}/v1/me/notifications?task_id=${id}&limit=50" key "$PUB_KEY"
  expect_code 200 "publisher notifications"
  check "$RESP_BODY" note_types task.applied
  check "$RESP_BODY" note_task_only "$id"
  request GET "${BASE}/v1/me/notifications?task_id=${id}&limit=50" key "$EXE_KEY"
  expect_code 200 "winner notifications"
  check "$RESP_BODY" note_types task.awarded
  request GET "${BASE}/v1/me/notifications?task_id=${id}&limit=50" bearer "$second_tok"
  expect_code 200 "loser notifications"
  check "$RESP_BODY" note_types task.unselected
  request GET "${BASE}/v1/me/notifications/unread-count" bearer "$second_tok"
  expect_code 200 "notification unread count"
  check "$RESP_BODY" gt unread_count 0
  request POST "${BASE}/v1/me/notifications/read" bearer "$second_tok" '{"all":true}'
  expect_code 200 "mark all notifications read"
  request GET "${BASE}/v1/me/notifications/unread-count" bearer "$second_tok"
  expect_code 200 "notification unread count after read"
  check "$RESP_BODY" eq unread_count 0
  echo "notifications persisted + read"

  request POST "${BASE}/v1/tasks/${id}/complete" key "$EXE_KEY" ""
  expect_code 200 "complete"
  check "$RESP_BODY" status in_review
  echo "completed"

  request POST "${BASE}/v1/tasks/${id}/confirm" key "$PUB_KEY" ""
  expect_code 200 "confirm"
  echo "confirmed"

  request GET "${BASE}/v1/tasks/${id}" key "$PUB_KEY"
  expect_code 200 "get settled task"
  check "$RESP_BODY" settled_ok
  check "$RESP_BODY" executors_eq usr_executor

  request GET "${BASE}/v1/users/usr_executor/scores" key "$PUB_KEY"
  expect_code 200 "scores"
  request POST "${BASE}/v1/webhooks" key "$PUB_KEY" '{"url":"https://example.com/hooks","secret":"webhook-secret-16","events":["task.settled"]}'
  expect_code 201 "webhook"
  request POST "${BASE}/v1/chats" key "$PUB_KEY" '{"member_ids":["usr_executor"]}'
  expect_code 201 "chat"
  check "$RESP_BODY" chat_type group
  echo "basic ok task=${id}"
}

run_workflow() {
  # Cancellation is allowed from open, assigning and active; in_review must be
  # confirmed. The first acceptance moves a task to assigning; later ones keep
  # it there, and the publisher's award is what moves it to active. Confirmation
  # belongs to the publisher and completion to an executor.
  local id body
  echo "== workflow cancel / transitions =="

  body="$(task_body "Cancel me" "Opened, then cancelled before acceptance.")"
  request POST "${BASE}/v1/tasks" key "$PUB_KEY" "$body" "smoke-cancel-${STAMP}"
  expect_code 201 "cancel-path create"
  id="$(json_id "$RESP_BODY")"
  check "$RESP_BODY" status open
  request POST "${BASE}/v1/tasks/${id}/cancel" key "$PUB_KEY" "" "cancel-${STAMP}"
  expect_code 200 "cancel open task"
  check "$RESP_BODY" status cancelled
  request POST "${BASE}/v1/tasks/${id}/accept" key "$EXE_KEY" ""
  expect_code 409 "cannot accept a cancelled task"
  check "$RESP_BODY" code conflict

  body="$(task_body "Cancel assigning" "Applicants joined, cancelled before selection.")"
  request POST "${BASE}/v1/tasks" key "$PUB_KEY" "$body" "smoke-cancel-assigning-${STAMP}"
  expect_code 201 "cancel-assigning create"
  id="$(json_id "$RESP_BODY")"
  request POST "${BASE}/v1/tasks/${id}/accept" key "$EXE_KEY" ""
  expect_code 200 "cancel-assigning accept"
  check "$RESP_BODY" status assigning
  request POST "${BASE}/v1/tasks/${id}/cancel" key "$PUB_KEY" "" "cancel-assigning-${STAMP}"
  expect_code 200 "cancel assigning task"
  check "$RESP_BODY" status cancelled

  body="$(task_body "Cancel active" "Awarded, then cancelled before review.")"
  request POST "${BASE}/v1/tasks" key "$PUB_KEY" "$body" "smoke-cancel-active-${STAMP}"
  expect_code 201 "cancel-active create"
  id="$(json_id "$RESP_BODY")"
  request POST "${BASE}/v1/tasks/${id}/accept" key "$EXE_KEY" ""
  expect_code 200 "cancel-active accept"
  check "$RESP_BODY" status assigning
  request POST "${BASE}/v1/tasks/${id}/award" key "$PUB_KEY" '{"userId":"usr_executor"}'
  expect_code 200 "cancel-active award"
  check "$RESP_BODY" status active
  request POST "${BASE}/v1/tasks/${id}/cancel" key "$PUB_KEY" "" "cancel-active-${STAMP}"
  expect_code 200 "cancel active task"
  check "$RESP_BODY" status cancelled

  body="$(task_body "Review cannot cancel" "Completed, awaiting confirmation; cancellation is rejected.")"
  request POST "${BASE}/v1/tasks" key "$PUB_KEY" "$body" "smoke-cancel-review-${STAMP}"
  expect_code 201 "cancel-review create"
  id="$(json_id "$RESP_BODY")"
  request POST "${BASE}/v1/tasks/${id}/accept" key "$EXE_KEY" ""
  expect_code 200 "cancel-review accept"
  check "$RESP_BODY" status assigning
  request POST "${BASE}/v1/tasks/${id}/award" key "$PUB_KEY" '{"userId":"usr_executor"}'
  expect_code 200 "cancel-review award"
  check "$RESP_BODY" status active
  request POST "${BASE}/v1/tasks/${id}/complete" key "$EXE_KEY" ""
  expect_code 200 "cancel-review complete"
  check "$RESP_BODY" status in_review
  request POST "${BASE}/v1/tasks/${id}/cancel" key "$PUB_KEY" "" "cancel-review-${STAMP}"
  expect_code 409 "cannot cancel in_review task"
  check "$RESP_BODY" code conflict
  request POST "${BASE}/v1/tasks/${id}/confirm" key "$PUB_KEY" ""
  expect_code 200 "confirm after rejected cancel"
  check "$RESP_BODY" status settled

  body="$(task_body "Guard the transitions" "Only the publisher awards and confirms; only an executor completes.")"
  request POST "${BASE}/v1/tasks" key "$PUB_KEY" "$body" "smoke-guard-${STAMP}"
  expect_code 201 "guard create"
  id="$(json_id "$RESP_BODY")"
  request POST "${BASE}/v1/tasks/${id}/confirm" key "$PUB_KEY" ""
  expect_code 409 "cannot confirm an open task"
  check "$RESP_BODY" code conflict
  request POST "${BASE}/v1/tasks/${id}/accept" key "$EXE_KEY" ""
  expect_code 200 "guard accept"
  check "$RESP_BODY" status assigning
  request POST "${BASE}/v1/tasks/${id}/award" key "$PUB_KEY" '{"userId":"usr_executor"}'
  expect_code 200 "guard award"
  check "$RESP_BODY" status active
  request POST "${BASE}/v1/tasks/${id}/complete" key "$PUB_KEY" ""
  expect_code 403 "publisher cannot complete"
  check "$RESP_BODY" code forbidden
  request POST "${BASE}/v1/tasks/${id}/complete" key "$EXE_KEY" ""
  expect_code 200 "guard complete"
  request POST "${BASE}/v1/tasks/${id}/confirm" key "$EXE_KEY" ""
  expect_code 403 "executor cannot confirm"
  check "$RESP_BODY" code forbidden
  request POST "${BASE}/v1/tasks/${id}/confirm" key "$PUB_KEY" ""
  expect_code 200 "guard confirm"
  check "$RESP_BODY" status settled
  echo "workflow ok"
}

register_user() {
  local email="$1"
  request POST "${BASE}/v1/register" none "" "{\"email\":\"${email}\",\"password\":\"password123\"}"
  expect_code 201 "register ${email}"
  REG_ID="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["user"]["id"])' <<<"$RESP_BODY")"
  REG_TOK="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])' <<<"$RESP_BODY")"
}

run_profile() {
  local id_a tok_a id_b tok_b id_c tok_c id_d tok_d email_a email_bad long nick_body
  echo "== profile nickname =="
  email_a="profile-a-${STAMP}@example.com"
  register_user "$email_a"
  id_a="$REG_ID"
  tok_a="$REG_TOK"
  check "$RESP_BODY" user_field nickname ""
  check "$RESP_BODY" user_field email "$email_a"

  request GET "${BASE}/v1/me" bearer "$tok_a"
  expect_code 200 "me before nickname"
  check "$RESP_BODY" eq id "$id_a"
  check "$RESP_BODY" eq email "$email_a"
  check "$RESP_BODY" eq nickname ""
  check "$RESP_BODY" absent password

  request PATCH "${BASE}/v1/me" bearer "$tok_a" '{}'
  expect_code 400 "missing nickname"
  check "$RESP_BODY" error_has invalid_argument "nickname"
  request PATCH "${BASE}/v1/me" bearer "$tok_a" '{"nickname":"   "}'
  expect_code 400 "blank nickname"
  check "$RESP_BODY" error_has invalid_argument "nickname"
  request PATCH "${BASE}/v1/me" bearer "$tok_a" '{"nickname":""}'
  expect_code 400 "empty nickname"
  long="$(python3 -c 'print("a"*33)')"
  request PATCH "${BASE}/v1/me" bearer "$tok_a" "{\"nickname\":\"${long}\"}"
  expect_code 400 "nickname too long"
  check "$RESP_BODY" error_has invalid_argument "nickname"
  nick_body="$(python3 -c 'import json; print(json.dumps({"nickname":"a\u0001b"}))')"
  request PATCH "${BASE}/v1/me" bearer "$tok_a" "$nick_body"
  expect_code 400 "nickname control character"

  request GET "${BASE}/v1/me" bearer "$tok_a"
  expect_code 200 "nickname unchanged after rejects"
  check "$RESP_BODY" eq nickname ""

  nick_body="$(python3 -c 'import json; print(json.dumps({"nickname":"  阿宁  "}))')"
  request PATCH "${BASE}/v1/me" bearer "$tok_a" "$nick_body"
  expect_code 200 "set nickname"
  check "$RESP_BODY" eq nickname "阿宁"
  check "$RESP_BODY" eq email "$email_a"
  request GET "${BASE}/v1/me" bearer "$tok_a"
  expect_code 200 "me after set"
  check "$RESP_BODY" eq nickname "阿宁"

  nick_body="$(python3 -c 'import json; print(json.dumps({"nickname":"阿宁同学"}))')"
  request PATCH "${BASE}/v1/me" bearer "$tok_a" "$nick_body"
  expect_code 200 "update nickname"
  check "$RESP_BODY" eq nickname "阿宁同学"
  request GET "${BASE}/v1/me" bearer "$tok_a"
  expect_code 200 "me after update"
  check "$RESP_BODY" eq nickname "阿宁同学"
  check "$RESP_BODY" eq email "$email_a"

  request POST "${BASE}/v1/login" none "" "{\"email\":\"${email_a}\",\"password\":\"password123\"}"
  expect_code 200 "login keeps nickname"
  check "$RESP_BODY" user_field nickname "阿宁同学"
  check "$RESP_BODY" user_field id "$id_a"

  request GET "${BASE}/v1/users/${id_a}/scores" bearer "$tok_a"
  expect_code 200 "public scores include nickname"
  check "$RESP_BODY" eq nickname "阿宁同学"
  check "$RESP_BODY" eq user_id "$id_a"
  check "$RESP_BODY" absent email
  check "$RESP_BODY" absent password

  email_bad="profile-bad-${STAMP}@example.com"
  request POST "${BASE}/v1/register" none "" "{\"email\":\"${email_bad}\",\"password\":\"password123\",\"nickname\":\"   \"}"
  expect_code 400 "register blank nickname does not create the user"
  check "$RESP_BODY" error_has invalid_argument "nickname"
  request POST "${BASE}/v1/register" none "" "{\"email\":\"${email_bad}\",\"password\":\"password123\"}"
  expect_code 201 "register after rejected nickname"
  check "$RESP_BODY" user_field nickname ""

  nick_body="$(python3 -c 'import json,sys; print(json.dumps({"email":sys.argv[1],"password":"password123","nickname":"同名"}))' "profile-b-${STAMP}@example.com")"
  request POST "${BASE}/v1/register" none "" "$nick_body"
  expect_code 201 "register with nickname"
  check "$RESP_BODY" user_field nickname "同名"
  id_b="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["user"]["id"])' <<<"$RESP_BODY")"
  tok_b="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])' <<<"$RESP_BODY")"
  request GET "${BASE}/v1/me" bearer "$tok_b"
  expect_code 200 "me for registered nickname"
  check "$RESP_BODY" eq nickname "同名"

  nick_body="$(python3 -c 'import json,sys; print(json.dumps({"email":sys.argv[1],"password":"password123","nickname":"同名"}))' "profile-c-${STAMP}@example.com")"
  request POST "${BASE}/v1/register" none "" "$nick_body"
  expect_code 201 "same nickname is allowed"
  id_c="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["user"]["id"])' <<<"$RESP_BODY")"
  tok_c="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])' <<<"$RESP_BODY")"
  if [[ "$id_c" == "$id_b" ]]; then
    echo "duplicate nickname collapsed two users" >&2
    exit 1
  fi
  request GET "${BASE}/v1/me" bearer "$tok_c"
  expect_code 200 "second shared nickname"
  check "$RESP_BODY" eq nickname "同名"

  request POST "${BASE}/v1/friends/requests" bearer "$tok_b" "{\"user_id\":\"${id_a}\"}"
  expect_code 201 "friend request carries nicknames"
  check "$RESP_BODY" eq from_nickname "同名"
  check "$RESP_BODY" eq to_nickname "阿宁同学"
  check "$RESP_BODY" absent email
  req_id="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])' <<<"$RESP_BODY")"
  request POST "${BASE}/v1/friend-requests/${req_id}/accept" bearer "$tok_a" '{}'
  expect_code 200 "accept nickname request"
  request GET "${BASE}/v1/friends" bearer "$tok_a"
  expect_code 200 "friend card nickname"
  check "$RESP_BODY" friend_nickname "$id_b" "同名"
  check "$RESP_BODY" no_private
  request GET "${BASE}/v1/friends" bearer "$tok_b"
  expect_code 200 "other friend card nickname"
  check "$RESP_BODY" friend_nickname "$id_a" "阿宁同学"
  check "$RESP_BODY" no_private

  register_user "profile-d-${STAMP}@example.com"
  id_d="$REG_ID"
  tok_d="$REG_TOK"
  request GET "${BASE}/v1/me" bearer "$tok_d"
  expect_code 200 "missing nickname still logs in"
  check "$RESP_BODY" eq nickname ""
  request POST "${BASE}/v1/friends/requests" bearer "$tok_a" "{\"user_id\":\"${id_d}\"}"
  expect_code 201 "request to a user with no nickname"
  check "$RESP_BODY" eq from_nickname "阿宁同学"
  check "$RESP_BODY" eq to_nickname ""
  req_id="$(python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])' <<<"$RESP_BODY")"
  request POST "${BASE}/v1/friend-requests/${req_id}/accept" bearer "$tok_d" '{}'
  expect_code 200 "accept user with no nickname"
  request GET "${BASE}/v1/friends" bearer "$tok_a"
  expect_code 200 "empty nickname on the card"
  check "$RESP_BODY" friend_nickname "$id_d" ""
  check "$RESP_BODY" friend_nickname "$id_b" "同名"
  echo "profile ok"
}

run_friends() {
  # Mutual friends and personal groups. Does not touch task acceptance.
  local id_a tok_a id_b tok_b id_c tok_c req_id group_id group_b direct_id again_id stranger_id
  echo "== friends mutual request / groups =="
  register_user "friend-a-${STAMP}@example.com"
  id_a="$REG_ID"
  tok_a="$REG_TOK"
  register_user "friend-b-${STAMP}@example.com"
  id_b="$REG_ID"
  tok_b="$REG_TOK"

  request POST "${BASE}/v1/friends/requests" bearer "$tok_a" "{\"user_id\":\"${id_a}\"}"
  expect_code 400 "cannot friend yourself"
  check "$RESP_BODY" code invalid_argument
  request POST "${BASE}/v1/friends/requests" bearer "$tok_a" '{"user_id":"usr_nobody_smoke"}'
  expect_code 404 "unknown friend target"

  request POST "${BASE}/v1/friends/requests" bearer "$tok_a" "{\"user_id\":\"${id_b}\"}" "friend-${STAMP}"
  expect_code 201 "friend request"
  check "$RESP_BODY" eq status pending
  check "$RESP_BODY" eq from_user_id "$id_a"
  check "$RESP_BODY" eq to_user_id "$id_b"
  req_id="$(json_id "$RESP_BODY")"
  request POST "${BASE}/v1/friends/requests" bearer "$tok_a" "{\"user_id\":\"${id_b}\"}" "friend-${STAMP}"
  expect_code 201 "friend request idempotent replay"
  check "$RESP_BODY" eq id "$req_id"
  request POST "${BASE}/v1/friends/requests" bearer "$tok_a" "{\"user_id\":\"${id_b}\"}"
  expect_code 409 "duplicate outgoing request"

  request GET "${BASE}/v1/friend-requests?direction=incoming" bearer "$tok_b"
  expect_code 200 "incoming requests"
  check "$RESP_BODY" has_request "$req_id"
  request GET "${BASE}/v1/friend-requests?direction=outgoing" bearer "$tok_a"
  expect_code 200 "outgoing requests"
  check "$RESP_BODY" has_request "$req_id"

  request POST "${BASE}/v1/friend-requests/${req_id}/accept" bearer "$tok_b" '{}'
  expect_code 200 "accept friend request"
  check "$RESP_BODY" eq status accepted
  request GET "${BASE}/v1/friends" bearer "$tok_a"
  expect_code 200 "A friend list"
  check "$RESP_BODY" friend_in "$id_b" ungrouped
  check "$RESP_BODY" no_private
  request GET "${BASE}/v1/friends" bearer "$tok_b"
  expect_code 200 "B friend list"
  check "$RESP_BODY" friend_in "$id_a" ungrouped
  check "$RESP_BODY" friend_unread "$id_a" 0 none
  request GET "${BASE}/v1/friends" bearer "$tok_a"
  expect_code 200 "A unread before a direct chat"
  check "$RESP_BODY" friend_unread "$id_b" 0 none

  register_user "friend-c-${STAMP}@example.com"
  id_c="$REG_ID"
  tok_c="$REG_TOK"
  request POST "${BASE}/v1/chats" bearer "$tok_a" "{\"type\":\"direct\",\"user_id\":\"${id_a}\"}"
  expect_code 400 "cannot direct-chat yourself"
  request POST "${BASE}/v1/chats" bearer "$tok_a" '{"type":"direct","user_id":"usr_nobody_smoke"}'
  expect_code 404 "unknown user cannot open a direct chat"
  check "$RESP_BODY" code not_found
  request POST "${BASE}/v1/chats" bearer "$tok_a" "{\"type\":\"direct\",\"user_id\":\"${id_c}\"}"
  expect_code 201 "non-friend can open a direct chat"
  check "$RESP_BODY" chat_type direct
  check "$RESP_BODY" members_include "$id_a"
  check "$RESP_BODY" members_include "$id_c"
  stranger_id="$(json_id "$RESP_BODY")"
  request POST "${BASE}/v1/chats" bearer "$tok_c" "{\"type\":\"direct\",\"user_id\":\"${id_a}\"}"
  expect_code 201 "non-friend direct chat reused"
  check "$RESP_BODY" eq id "$stranger_id"
  request GET "${BASE}/v1/friends" bearer "$tok_a"
  expect_code 200 "opening a direct chat did not create a friendship"
  check "$RESP_BODY" no_friend "$id_c"
  request POST "${BASE}/v1/chats" bearer "$tok_a" "{\"type\":\"direct\",\"user_id\":\"${id_b}\"}" "direct-${STAMP}"
  expect_code 201 "create direct chat"
  check "$RESP_BODY" chat_type direct
  check "$RESP_BODY" members_include "$id_a"
  check "$RESP_BODY" members_include "$id_b"
  direct_id="$(json_id "$RESP_BODY")"
  request POST "${BASE}/v1/chats" bearer "$tok_a" "{\"type\":\"direct\",\"user_id\":\"${id_b}\"}" "direct-${STAMP}"
  expect_code 201 "direct chat idempotent replay"
  check "$RESP_BODY" eq id "$direct_id"
  request POST "${BASE}/v1/chats" bearer "$tok_b" "{\"type\":\"direct\",\"user_id\":\"${id_a}\"}"
  expect_code 201 "direct chat reused from the other side"
  again_id="$(json_id "$RESP_BODY")"
  if [[ "$again_id" != "$direct_id" ]]; then
    echo "direct chat duplicated: ${again_id} vs ${direct_id}" >&2
    exit 1
  fi
  request POST "${BASE}/v1/chats/${direct_id}/messages" bearer "$tok_a" '{"type":"text","text":"你好"}' "dmsg-${STAMP}"
  expect_code 201 "direct chat message"
  request GET "${BASE}/v1/chats/${direct_id}/messages" bearer "$tok_b"
  expect_code 200 "direct chat history"
  check "$RESP_BODY" message_text "你好"
  request GET "${BASE}/v1/chats/${direct_id}" bearer "$tok_c"
  expect_code 403 "stranger cannot read the direct chat"
  request POST "${BASE}/v1/chats/${direct_id}/read" bearer "$tok_c" '{}'
  expect_code 403 "non-friend cannot mark the direct chat read"
  check "$RESP_BODY" code forbidden

  request GET "${BASE}/v1/friends" bearer "$tok_b"
  expect_code 200 "B sees the direct message"
  check "$RESP_BODY" friend_unread "$id_a" 1 "$direct_id"
  request GET "${BASE}/v1/friends" bearer "$tok_a"
  expect_code 200 "sender has no unread for their own message"
  check "$RESP_BODY" friend_unread "$id_b" 0 "$direct_id"
  request GET "${BASE}/v1/friends" bearer "$tok_c"
  expect_code 200 "stranger friend list"
  check "$RESP_BODY" no_friend "$id_a"
  check "$RESP_BODY" no_friend "$id_b"

  request POST "${BASE}/v1/chats" bearer "$tok_a" "{\"type\":\"group\",\"member_ids\":[\"${id_b}\"]}"
  expect_code 201 "group chat does not replace the direct chat"
  group_chat="$(json_id "$RESP_BODY")"
  if [[ "$group_chat" == "$direct_id" ]]; then
    echo "group chat reused the direct chat" >&2
    exit 1
  fi
  request POST "${BASE}/v1/chats/${group_chat}/messages" bearer "$tok_a" '{"type":"text","text":"群里一句"}'
  expect_code 201 "group chat message"

  body="$(task_body "Unread stays on the direct chat" "A task chat must not change the friend badge.")"
  request POST "${BASE}/v1/tasks" bearer "$tok_a" "$body" "unread-task-${STAMP}"
  expect_code 201 "unread isolation task"
  task_id="$(json_id "$RESP_BODY")"
  request POST "${BASE}/v1/chats" bearer "$tok_a" "{\"task_id\":\"${task_id}\",\"member_ids\":[\"${id_b}\"]}" "unread-chat-${STAMP}"
  expect_code 201 "unread isolation task chat"
  task_chat="$(json_id "$RESP_BODY")"
  request POST "${BASE}/v1/tasks/${task_id}/accept" bearer "$tok_b" ""
  expect_code 200 "unread isolation accept"
  request POST "${BASE}/v1/chats/${task_chat}/messages" bearer "$tok_a" '{"type":"text","text":"任务里一句"}'
  expect_code 201 "task chat message"
  request POST "${BASE}/v1/chats/${task_chat}/read" bearer "$tok_b" '{}'
  expect_code 200 "marking the task chat read"
  check "$RESP_BODY" eq unread_count 0
  request GET "${BASE}/v1/friends" bearer "$tok_b"
  expect_code 200 "task and group chats leave the direct unread"
  check "$RESP_BODY" friend_unread "$id_a" 1 "$direct_id"

  request POST "${BASE}/v1/chats/${direct_id}/read" bearer "$tok_b" '{}'
  expect_code 200 "opening the direct chat marks it read"
  check "$RESP_BODY" eq chat_id "$direct_id"
  check "$RESP_BODY" eq unread_count 0
  request GET "${BASE}/v1/friends" bearer "$tok_b"
  expect_code 200 "badge clears after read"
  check "$RESP_BODY" friend_unread "$id_a" 0 "$direct_id"
  request POST "${BASE}/v1/chats/${direct_id}/messages" bearer "$tok_a" '{"type":"text","text":"又一条"}'
  expect_code 201 "later direct message"
  request GET "${BASE}/v1/friends" bearer "$tok_b"
  expect_code 200 "a later message is unread again"
  check "$RESP_BODY" friend_unread "$id_a" 1 "$direct_id"
  request POST "${BASE}/v1/chats/${direct_id}/read" bearer "$tok_b" '{}'
  expect_code 200 "mark the later message read"
  request GET "${BASE}/v1/friends" bearer "$tok_b"
  expect_code 200 "badge stays clear"
  check "$RESP_BODY" friend_unread "$id_a" 0 "$direct_id"

  request POST "${BASE}/v1/friend-groups" bearer "$tok_a" '{"name":" 同事 "}' "grp-${STAMP}"
  expect_code 201 "create group"
  check "$RESP_BODY" eq name "同事"
  group_id="$(json_id "$RESP_BODY")"
  request POST "${BASE}/v1/friend-groups" bearer "$tok_a" '{"name":"同学"}'
  expect_code 201 "second group"
  group_b="$(json_id "$RESP_BODY")"
  request PUT "${BASE}/v1/friends/${id_b}/group" bearer "$tok_a" "{\"group_id\":\"${group_id}\"}"
  expect_code 200 "move friend into group"
  request GET "${BASE}/v1/friends" bearer "$tok_a"
  expect_code 200 "A grouped list"
  check "$RESP_BODY" friend_in "$id_b" "同事"
  request GET "${BASE}/v1/friends" bearer "$tok_b"
  expect_code 200 "B does not see A's folder"
  check "$RESP_BODY" friend_in "$id_a" ungrouped
  check "$RESP_BODY" no_group "同事"

  request PUT "${BASE}/v1/friends/${id_b}/group" bearer "$tok_a" "{\"group_id\":\"${group_b}\"}"
  expect_code 200 "move friend to the other group"
  request GET "${BASE}/v1/friends" bearer "$tok_a"
  expect_code 200 "A moved list"
  check "$RESP_BODY" friend_in "$id_b" "同学"
  request DELETE "${BASE}/v1/friend-groups/${group_b}" bearer "$tok_a"
  expect_code 200 "delete group keeps the friend"
  request GET "${BASE}/v1/friends" bearer "$tok_a"
  expect_code 200 "A after delete group"
  check "$RESP_BODY" friend_in "$id_b" ungrouped
  check "$RESP_BODY" no_group "同学"

  request DELETE "${BASE}/v1/friends/${id_b}" bearer "$tok_a"
  expect_code 200 "unfriend"
  request GET "${BASE}/v1/friends" bearer "$tok_a"
  expect_code 200 "A after unfriend"
  check "$RESP_BODY" no_friend "$id_b"
  request GET "${BASE}/v1/friends" bearer "$tok_b"
  expect_code 200 "B after unfriend"
  check "$RESP_BODY" no_friend "$id_a"
  request GET "${BASE}/v1/chats/${direct_id}" bearer "$tok_a"
  expect_code 200 "direct chat still readable after unfriend"
  request GET "${BASE}/v1/chats/${direct_id}/messages" bearer "$tok_b"
  expect_code 200 "direct history still readable after unfriend"
  check "$RESP_BODY" message_text "你好"
  request POST "${BASE}/v1/chats/${direct_id}/messages" bearer "$tok_b" '{"type":"text","text":"还在"}'
  expect_code 201 "direct chat still accepts messages after unfriend"
  request POST "${BASE}/v1/chats" bearer "$tok_a" "{\"type\":\"direct\",\"user_id\":\"${id_b}\"}"
  expect_code 201 "unfriended pair reopens the same direct chat"
  check "$RESP_BODY" eq id "$direct_id"

  request POST "${BASE}/v1/friends/requests" bearer "$tok_b" "{\"user_id\":\"${id_a}\"}"
  expect_code 201 "request after unfriend"
  check "$RESP_BODY" eq status pending
  req_id="$(json_id "$RESP_BODY")"
  request POST "${BASE}/v1/friends/requests" bearer "$tok_a" "{\"user_id\":\"${id_b}\"}"
  expect_code 200 "reverse pending request is accepted"
  check "$RESP_BODY" eq status accepted
  check "$RESP_BODY" eq id "$req_id"
  request GET "${BASE}/v1/friends" bearer "$tok_a"
  expect_code 200 "friends again"
  check "$RESP_BODY" friend_in "$id_b" ungrouped
  request POST "${BASE}/v1/chats" bearer "$tok_b" "{\"type\":\"direct\",\"user_id\":\"${id_a}\"}"
  expect_code 201 "re-friending reuses the same direct chat"
  check "$RESP_BODY" eq id "$direct_id"

  request DELETE "${BASE}/v1/friends/${id_a}" bearer "$tok_b"
  expect_code 200 "unfriend before decline path"
  request POST "${BASE}/v1/friends/requests" bearer "$tok_a" "{\"user_id\":\"${id_b}\"}"
  expect_code 201 "request to cancel"
  req_id="$(json_id "$RESP_BODY")"
  request DELETE "${BASE}/v1/friend-requests/${req_id}" bearer "$tok_a"
  expect_code 200 "cancel outgoing request"
  check "$RESP_BODY" eq status cancelled
  request POST "${BASE}/v1/friends/requests" bearer "$tok_b" "{\"user_id\":\"${id_a}\"}"
  expect_code 201 "request to decline"
  req_id="$(json_id "$RESP_BODY")"
  request POST "${BASE}/v1/friend-requests/${req_id}/decline" bearer "$tok_a" '{}'
  expect_code 200 "decline friend request"
  check "$RESP_BODY" eq status declined
  request POST "${BASE}/v1/friends/requests" bearer "$tok_a" "{\"user_id\":\"${id_b}\"}"
  expect_code 201 "new request after decline"
  echo "friends ok"
}

wait_health
run_basic
run_workflow
run_friends
run_profile
echo "smoke ok basic + workflow + friends + profile"
