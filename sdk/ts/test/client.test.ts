import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ConflictError,
  FailedPreconditionError,
  ForbiddenError,
  IdempotencyConflictError,
  InvalidArgumentError,
  NotFoundError,
  TaskGameClient,
  TaskGameError,
  UnauthorizedError,
  UnavailableError,
  apiKey,
  bearer,
  createIdempotencyKey,
  isIdempotencyConflict,
  isTaskGameError,
} from "../dist/index.js";

interface Captured {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

function jsonResponse(status: number, body: unknown): Pick<Response, "ok" | "status" | "text"> {
  const text = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(text),
  };
}

function captureFetch(status: number, body: unknown, calls: Captured[]) {
  return (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    return Promise.resolve(jsonResponse(status, body));
  };
}

const taskCreate = {
  title: "Translate release notes",
  description: "Translate the v0.1 notes from Chinese to English.",
  keywords: ["translation", "release-notes"],
  attributes: {
    urgency: "within_week" as const,
    recurrence: "one_time" as const,
    employment: "part_time" as const,
    executor_requirements: ["human"],
  },
};

const task = {
  ...taskCreate,
  id: "tsk_1",
  status: "open" as const,
  publisher_id: "usr_publisher",
  executor_ids: [] as string[],
  created_at: "2026-11-06T00:00:00.000000000Z",
  updated_at: "2026-11-06T00:00:00.000000000Z",
};

describe("TaskGameClient URLs and auth", () => {
  it("accepts an origin or an OpenAPI server URL and keeps /health off /v1", async () => {
    for (const baseUrl of [
      "http://127.0.0.1:8891",
      "http://127.0.0.1:8891/",
      "http://127.0.0.1:8891/v1",
      "https://api.example.com/v1/",
    ]) {
      const calls: Captured[] = [];
      const client = new TaskGameClient({
        baseUrl,
        apiKey: "dev-publisher-key",
        fetch: captureFetch(200, { status: "ok" }, calls),
      });
      await client.health();
      const origin = baseUrl.startsWith("https") ? "https://api.example.com" : "http://127.0.0.1:8891";
      assert.equal(calls[0]?.url, `${origin}/health`);
      assert.equal(calls[0]?.method, "GET");
      assert.equal(calls[0]?.headers["X-Api-Key"], undefined);
      assert.equal(calls[0]?.body, undefined);
      assert.equal(client.origin, origin);
      assert.equal(client.apiBase, `${origin}/v1`);
    }
  });

  it("sends X-Api-Key and does not send Authorization", async () => {
    const calls: Captured[] = [];
    const client = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891",
      auth: apiKey("dev-publisher-key"),
      fetch: captureFetch(200, task, calls),
    });
    const got = await client.getTask("tsk_1");
    assert.equal(got.id, "tsk_1");
    assert.equal(calls[0]?.url, "http://127.0.0.1:8891/v1/tasks/tsk_1");
    assert.equal(calls[0]?.headers["X-Api-Key"], "dev-publisher-key");
    assert.equal(calls[0]?.headers.Authorization, undefined);
  });

  it("sends Authorization Bearer and preserves an existing scheme", async () => {
    const calls: Captured[] = [];
    const client = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891",
      bearerToken: async () => "jwt-token",
      fetch: captureFetch(200, { user_id: "usr_executor", integrity: 1, ability: 10 }, calls),
    });
    await client.getUserScores("usr_executor");
    assert.equal(calls[0]?.headers.Authorization, "Bearer jwt-token");
    assert.equal(calls[0]?.headers["X-Api-Key"], undefined);

    const prefixed = client.withAuth(bearer("Bearer already"));
    await prefixed.getUserScores("usr/executor");
    assert.equal(calls[1]?.headers.Authorization, "Bearer already");
    assert.equal(calls[1]?.url, "http://127.0.0.1:8891/v1/users/usr%2Fexecutor/scores");
  });

  it("registers and logs in without sending stored credentials", async () => {
    const calls: Captured[] = [];
    const session = {
      access_token: "header.payload.sig",
      expires_in: 86400,
      user: { id: "usr_abc", email: "publisher@example.com" },
    };
    const client = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891/v1",
      auth: apiKey("dev-publisher-key"),
      fetch: captureFetch(201, session, calls),
    });
    const registered = await client.register({ email: "Publisher@Example.com", password: "password123" });
    assert.equal(registered.user.id, "usr_abc");
    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.url, "http://127.0.0.1:8891/v1/register");
    assert.equal(calls[0]?.headers["X-Api-Key"], undefined);
    assert.equal(calls[0]?.headers.Authorization, undefined);
    assert.equal(calls[0]?.headers["Content-Type"], "application/json");
    assert.equal(calls[0]?.body, JSON.stringify({ email: "Publisher@Example.com", password: "password123" }));

    calls.length = 0;
    const loginFetch = captureFetch(200, session, calls);
    const anon = new TaskGameClient({ baseUrl: "http://127.0.0.1:8891", fetch: loginFetch });
    await anon.login({ email: "publisher@example.com", password: "password123" });
    assert.equal(calls[0]?.url, "http://127.0.0.1:8891/v1/login");
    assert.equal(calls[0]?.headers.Authorization, undefined);

    const authed = anon.withAuth(bearer(session.access_token));
    calls.length = 0;
    const meFetch = captureFetch(200, session.user, calls);
    const meClient = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891",
      auth: bearer(session.access_token),
      fetch: meFetch,
    });
    const me = await meClient.me();
    assert.equal(me.email, "publisher@example.com");
    assert.equal(calls[0]?.method, "GET");
    assert.equal(calls[0]?.url, "http://127.0.0.1:8891/v1/me");
    assert.equal(calls[0]?.headers.Authorization, "Bearer header.payload.sig");
    assert.equal(calls[0]?.body, undefined);
    assert.equal(authed.apiBase, meClient.apiBase);

    await assert.rejects(
      () => meClient.me({ idempotencyKey: "nope" }),
      (error: unknown) => error instanceof TypeError,
    );

    calls.length = 0;
    const updated = { ...session.user, nickname: "阿宁" };
    const patchFetch = captureFetch(200, updated, calls);
    const patchClient = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891",
      auth: bearer(session.access_token),
      fetch: patchFetch,
    });
    const saved = await patchClient.updateMe({ nickname: "阿宁" });
    assert.equal(saved.nickname, "阿宁");
    assert.equal(calls[0]?.method, "PATCH");
    assert.equal(calls[0]?.url, "http://127.0.0.1:8891/v1/me");
    assert.equal(calls[0]?.headers.Authorization, "Bearer header.payload.sig");
    assert.equal(calls[0]?.body, JSON.stringify({ nickname: "阿宁" }));
    assert.equal(calls[0]?.headers["Idempotency-Key"], undefined);
    await assert.rejects(
      () => patchClient.updateMe({ nickname: "阿宁" }, { idempotencyKey: "nope" }),
      (error: unknown) => error instanceof TypeError,
    );
  });

  it("maps register and login error codes", async () => {
    const conflict = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891",
      fetch: captureFetch(409, { code: "conflict", message: "email already registered" }, []),
    });
    await assert.rejects(() => conflict.register({ email: "a@b.co", password: "password123" }), ConflictError);
    const denied = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891",
      fetch: captureFetch(401, { code: "unauthorized", message: "invalid email or password" }, []),
    });
    await assert.rejects(() => denied.login({ email: "a@b.co", password: "password123" }), UnauthorizedError);
  });

  it("rejects configuring both credentials", () => {
    assert.throws(
      () => new TaskGameClient({ baseUrl: "http://127.0.0.1:8891", apiKey: "k", bearerToken: "t" }),
      TypeError,
    );
    assert.throws(
      () => new TaskGameClient({ baseUrl: "http://127.0.0.1:8891", auth: apiKey("k"), apiKey: "k" }),
      TypeError,
    );
    assert.throws(() => new TaskGameClient({ baseUrl: "ftp://127.0.0.1:8891" }), TypeError);
    assert.throws(() => new TaskGameClient({ baseUrl: "http://127.0.0.1:8891/v1/tasks" }), TypeError);
  });
});

describe("protocol calls", () => {
  it("creates, replays, and follows the core mutating calls", async () => {
    const calls: Captured[] = [];
    const client = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891",
      apiKey: "dev-publisher-key",
      fetch: (url, init) => {
        calls.push({ url, method: init.method, headers: init.headers, body: init.body });
        const status = url.endsWith("/tasks") && init.method === "POST" ? 201 : 200;
        return Promise.resolve(jsonResponse(status, { ...task, status: "settled" }));
      },
    });
    const idem = createIdempotencyKey("example-excl");
    await client.createTask(taskCreate, { idempotencyKey: idem });
    await client.createTask(taskCreate, { idempotencyKey: idem });
    await client.acceptTask("tsk_1", { idempotencyKey: `accept-${idem}` });
    await client.completeTask("tsk_1", { idempotencyKey: `complete-${idem}` });
    await client.confirmTask("tsk_1", { idempotencyKey: `confirm-${idem}` });
    await client.cancelTask("tsk_1", { idempotencyKey: `cancel-${idem}` });
    await client.listTasks({ status: "open", limit: 20, cursor: "c 1" }, { idempotencyKey: "list-1" });

    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.url, "http://127.0.0.1:8891/v1/tasks");
    assert.equal(calls[0]?.headers["Idempotency-Key"], idem);
    assert.equal(calls[0]?.headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(calls[0]?.body ?? ""), taskCreate);
    assert.equal(calls[1]?.headers["Idempotency-Key"], idem);
    assert.equal(calls[1]?.body, calls[0]?.body);

    const lifecycle = [
      ["accept", `accept-${idem}`],
      ["complete", `complete-${idem}`],
      ["confirm", `confirm-${idem}`],
      ["cancel", `cancel-${idem}`],
    ] as const;
    for (const [index, [action, key]] of lifecycle.entries()) {
      const call = calls[index + 2];
      assert.equal(call?.method, "POST");
      assert.equal(call?.url, `http://127.0.0.1:8891/v1/tasks/tsk_1/${action}`);
      assert.equal(call?.body, undefined);
      assert.equal(call?.headers["Content-Type"], undefined);
      assert.equal(call?.headers["Idempotency-Key"], key);
    }

    const listUrl = new URL(calls[6]?.url ?? "");
    assert.equal(listUrl.pathname, "/v1/tasks");
    assert.equal(listUrl.searchParams.get("status"), "open");
    assert.equal(listUrl.searchParams.get("limit"), "20");
    assert.equal(listUrl.searchParams.get("cursor"), "c 1");
    assert.equal(calls[6]?.headers["Idempotency-Key"], "list-1");
    assert.equal(calls[6]?.method, "GET");
  });

  it("posts awardTask with the selected userId, headers and an idempotency key", async () => {
    const calls: Captured[] = [];
    const client = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891",
      auth: apiKey("dev-publisher-key"),
      fetch: captureFetch(
        200,
        { ...task, status: "active", executor_ids: ["usr_executor"] },
        calls,
      ),
    });
    const got = await client.awardTask("tsk/1", "usr_executor", { idempotencyKey: "award-1" });
    assert.equal(got.status, "active");
    assert.deepEqual(got.executor_ids, ["usr_executor"]);
    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.url, "http://127.0.0.1:8891/v1/tasks/tsk%2F1/award");
    assert.equal(calls[0]?.headers["X-Api-Key"], "dev-publisher-key");
    assert.equal(calls[0]?.headers.Authorization, undefined);
    assert.equal(calls[0]?.headers["Content-Type"], "application/json");
    assert.equal(calls[0]?.headers["Idempotency-Key"], "award-1");
    assert.deepEqual(JSON.parse(calls[0]?.body ?? ""), { userId: "usr_executor" });
  });

  it("sends every listTasks search parameter including q and distance", async () => {
    const calls: Captured[] = [];
    const client = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891",
      fetch: captureFetch(200, { items: [], total: 0 }, calls),
    });
    await client.listTasks({
      q: "website design",
      scope: "published",
      keyword: "design",
      urgency: "within_3_days",
      recurrence: "weekly",
      employment: "hourly",
      executor_requirement: "human",
      latitude: 39.9042,
      longitude: 116.4074,
      radius_km: 50,
      sort: "distance_asc",
      limit: 30,
    });

    const params = new URL(calls[0]?.url ?? "").searchParams;
    assert.equal(params.get("q"), "website design");
    assert.equal(params.get("scope"), "published");
    assert.equal(params.get("keyword"), "design");
    assert.equal(params.get("urgency"), "within_3_days");
    assert.equal(params.get("recurrence"), "weekly");
    assert.equal(params.get("employment"), "hourly");
    assert.equal(params.get("executor_requirement"), "human");
    assert.equal(params.get("latitude"), "39.9042");
    assert.equal(params.get("longitude"), "116.4074");
    assert.equal(params.get("radius_km"), "50");
    assert.equal(params.get("sort"), "distance_asc");
    assert.equal(params.get("limit"), "30");
  });

  it("serializes the available scope on listTasks", async () => {
    const calls: Captured[] = [];
    const client = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891",
      fetch: captureFetch(200, { items: [], total: 0 }, calls),
    });
    await client.listTasks({ scope: "available" });

    const url = new URL(calls[0]?.url ?? "");
    assert.equal(url.pathname, "/v1/tasks");
    assert.equal(url.searchParams.get("scope"), "available");
  });

  it("completes an active task with no request body", async () => {
    const calls: Captured[] = [];
    const client = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891",
      auth: apiKey("dev-publisher-key"),
      fetch: captureFetch(200, { ...task, status: "in_review" }, calls),
    });
    const got = await client.completeTask("tsk/1", { idempotencyKey: "complete-1" });
    assert.equal(got.status, "in_review");
    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.url, "http://127.0.0.1:8891/v1/tasks/tsk%2F1/complete");
    assert.equal(calls[0]?.body, undefined);
    assert.equal(calls[0]?.headers["Content-Type"], undefined);
    assert.equal(calls[0]?.headers["Idempotency-Key"], "complete-1");
    assert.equal(calls[0]?.headers["X-Api-Key"], "dev-publisher-key");
  });

  it("sends webhook, chat, and message", async () => {
    const calls: Captured[] = [];
    const client = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891/v1",
      apiKey: "dev-publisher-key",
      fetch: (url, init) => {
        calls.push({ url, method: init.method, headers: init.headers, body: init.body });
        const created = url.endsWith("/webhooks") || url.endsWith("/chats") || url.endsWith("/messages");
        return Promise.resolve(
          jsonResponse(created ? 201 : 200, {
            ...task,
            id: "whk_1",
            url: "https://example.com/hooks",
            secret: "webhook-secret-16",
            events: ["task.settled"],
            created_at: task.created_at,
            member_ids: ["usr_executor"],
            chat_id: "cht_1",
            sender_id: "usr_publisher",
            type: "text",
            text: "hello",
          }),
        );
      },
    });
    await client.createWebhook({
      url: "https://example.com/hooks",
      secret: "webhook-secret-16",
      events: ["task.settled"],
    });
    await client.createChat({ member_ids: ["usr_executor"] });
    await client.postMessage("cht_1", { type: "text", text: "hello" });

    assert.equal(calls[0]?.url, "http://127.0.0.1:8891/v1/webhooks");
    assert.equal(calls[1]?.url, "http://127.0.0.1:8891/v1/chats");
    assert.deepEqual(JSON.parse(calls[1]?.body ?? ""), { member_ids: ["usr_executor"] });
    assert.equal(calls[2]?.url, "http://127.0.0.1:8891/v1/chats/cht_1/messages");
  });

  it("posts a sticker message with emoji in text", async () => {
    const calls: Captured[] = [];
    const client = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891/v1",
      apiKey: "dev-publisher-key",
      fetch: (url, init) => {
        calls.push({ url, method: init.method, headers: init.headers, body: init.body });
        return Promise.resolve(jsonResponse(201, { ...task, id: "msg_1", type: "sticker", text: "😂" }));
      },
    });
    const msg = await client.postMessage("cht_1", { type: "sticker", text: "😂" });
    assert.equal(msg.type, "sticker");
    assert.deepEqual(JSON.parse(calls[0]?.body ?? ""), { type: "sticker", text: "😂" });
  });

  it("posts a direct chat as type and user_id", async () => {
    const calls: Captured[] = [];
    const client = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891",
      apiKey: "dev-publisher-key",
      fetch: (url, init) => {
        calls.push({ url, method: init.method, headers: init.headers, body: init.body });
        return Promise.resolve(
          jsonResponse(201, {
            id: "cht_direct",
            type: "direct",
            member_ids: ["usr_executor", "usr_publisher"],
          }),
        );
      },
    });
    const chat = await client.createChat(
      { type: "direct", user_id: "usr_executor" },
      { idempotencyKey: "direct-1" },
    );
    assert.equal(chat.id, "cht_direct");
    assert.equal(chat.type, "direct");
    assert.equal(calls[0]?.url, "http://127.0.0.1:8891/v1/chats");
    assert.equal(calls[0]?.headers["Idempotency-Key"], "direct-1");
    assert.deepEqual(JSON.parse(calls[0]?.body ?? ""), { type: "direct", user_id: "usr_executor" });
  });

  it("refuses Idempotency-Key on operations that do not declare it", async () => {
    const client = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891",
      apiKey: "dev-publisher-key",
      fetch: () => Promise.resolve(jsonResponse(200, task)),
    });
    await assert.rejects(() => client.getTask("tsk_1", { idempotencyKey: "nope" }), TypeError);
    await assert.rejects(() => client.getUserScores("usr_executor", { idempotencyKey: "nope" }), TypeError);
    assert.throws(() => client.listTasks({ limit: 0 }), TypeError);
    assert.throws(() => client.getTask(""), TypeError);
  });

  it("sends the three notification-center calls with their URLs, queries and bodies", async () => {
    const calls: Captured[] = [];
    const client = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891",
      auth: apiKey("dev-publisher-key"),
      fetch: (url, init) => {
        calls.push({ url, method: init.method, headers: init.headers, body: init.body });
        if (url.includes("/unread-count")) return Promise.resolve(jsonResponse(200, { unread_count: 3 }));
        if (init.method === "POST") return Promise.resolve(jsonResponse(200, { read_count: 2 }));
        return Promise.resolve(
          jsonResponse(200, {
            items: [
              {
                id: "ntf_1",
                user_id: "usr_publisher",
                type: "task.applied",
                task_id: "tsk_1",
                actor_user_id: "usr_a",
                created_at: "2026-12-02T00:00:00.000000000Z",
              },
            ],
            next_cursor: "2026-12-02T00:00:00.000000000Z|ntf_1",
          }),
        );
      },
    });

    // GET /v1/me/notifications with every query parameter, URL-encoded.
    const page = await client.listNotifications({
      limit: 10,
      cursor: "2026-12-01T00:00:00.000000000Z|ntf_0",
      task_id: "tsk 1",
    });
    assert.equal(page.items[0]?.type, "task.applied");
    assert.equal(page.next_cursor, "2026-12-02T00:00:00.000000000Z|ntf_1");
    const listUrl = new URL(calls[0]?.url ?? "");
    assert.equal(listUrl.pathname, "/v1/me/notifications");
    assert.equal(listUrl.searchParams.get("limit"), "10");
    assert.equal(listUrl.searchParams.get("cursor"), "2026-12-01T00:00:00.000000000Z|ntf_0");
    assert.equal(listUrl.searchParams.get("task_id"), "tsk 1");
    assert.equal(calls[0]?.method, "GET");
    assert.equal(calls[0]?.body, undefined);
    assert.equal(calls[0]?.headers["X-Api-Key"], "dev-publisher-key");
    assert.equal(calls[0]?.headers.Authorization, undefined);
    assert.equal(calls[0]?.headers["Idempotency-Key"], undefined);
    await assert.rejects(() => client.listNotifications(undefined, { idempotencyKey: "no" }), TypeError);
    assert.throws(() => client.listNotifications({ limit: 101 }), TypeError);

    // GET /v1/me/notifications/unread-count.
    const count = await client.getNotificationUnreadCount();
    assert.equal(count.unread_count, 3);
    assert.equal(calls[1]?.url, "http://127.0.0.1:8891/v1/me/notifications/unread-count");
    assert.equal(calls[1]?.method, "GET");
    assert.equal(calls[1]?.headers["X-Api-Key"], "dev-publisher-key");
    await assert.rejects(() => client.getNotificationUnreadCount({ idempotencyKey: "no" }), TypeError);

    // POST /v1/me/notifications/read by ids, then by all, with a key only on
    // the first call.
    const marked = await client.markNotificationsRead({ ids: ["ntf_1"] }, { idempotencyKey: "read-1" });
    assert.equal(marked.read_count, 2);
    assert.equal(calls[2]?.method, "POST");
    assert.equal(calls[2]?.url, "http://127.0.0.1:8891/v1/me/notifications/read");
    assert.equal(calls[2]?.headers["Idempotency-Key"], "read-1");
    assert.equal(calls[2]?.headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(calls[2]?.body ?? ""), { ids: ["ntf_1"] });
    await client.markNotificationsRead({ all: true });
    assert.deepEqual(JSON.parse(calls[3]?.body ?? ""), { all: true });
    assert.equal(calls[3]?.headers["Idempotency-Key"], undefined);
  });
});

describe("typed errors", () => {
  const cases: Array<{ status: number; code: string; ctor: typeof TaskGameError }> = [
    { status: 400, code: "invalid_argument", ctor: InvalidArgumentError },
    { status: 401, code: "unauthorized", ctor: UnauthorizedError },
    { status: 403, code: "forbidden", ctor: ForbiddenError },
    { status: 404, code: "not_found", ctor: NotFoundError },
    { status: 409, code: "conflict", ctor: ConflictError },
    { status: 409, code: "failed_precondition", ctor: FailedPreconditionError },
    { status: 409, code: "idempotency_conflict", ctor: IdempotencyConflictError },
    { status: 503, code: "unavailable", ctor: UnavailableError },
  ];

  for (const item of cases) {
    it(`maps ${item.status} ${item.code}`, async () => {
      const client = new TaskGameClient({
        baseUrl: "http://127.0.0.1:8891",
        apiKey: "dev-publisher-key",
        fetch: () =>
          Promise.resolve(
            jsonResponse(item.status, { code: item.code, message: `${item.code} happened` }),
          ),
      });
      await assert.rejects(() => client.completeTask("tsk_1"), (error: unknown) => {
        assert.ok(error instanceof item.ctor);
        assert.ok(isTaskGameError(error));
        assert.equal(error.status, item.status);
        assert.equal(error.code, item.code);
        assert.equal(error.message, `${item.code} happened`);
        if (item.code === "idempotency_conflict") assert.equal(isIdempotencyConflict(error), true);
        return true;
      });
    });
  }

  it("keeps an unclassified body on TaskGameError", async () => {
    const client = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891",
      apiKey: "k",
      fetch: () => Promise.resolve({ ok: false, status: 502, text: () => Promise.resolve("bad gateway") }),
    });
    await assert.rejects(() => client.health(), (error: unknown) => {
      assert.ok(error instanceof TaskGameError);
      assert.equal(error.constructor, TaskGameError);
      assert.equal(error.code, "http_error");
      assert.equal(error.status, 502);
      return true;
    });
  });

  it("sends a friend request and ungroups with a null group id", async () => {
    const calls: Captured[] = [];
    const request = {
      id: "frq_1",
      from_user_id: "usr_a",
      to_user_id: "usr_b",
      status: "pending" as const,
      created_at: "2026-11-13T00:00:00.000000000Z",
      updated_at: "2026-11-13T00:00:00.000000000Z",
    };
    const client = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891/v1",
      auth: apiKey("dev-publisher-key"),
      fetch: captureFetch(201, request, calls),
    });
    const created = await client.createFriendRequest({ user_id: "usr_b" }, { idempotencyKey: "fr-1" });
    assert.equal(created.id, "frq_1");
    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.url, "http://127.0.0.1:8891/v1/friends/requests");
    assert.equal(calls[0]?.headers["Idempotency-Key"], "fr-1");
    assert.equal(calls[0]?.headers["X-Api-Key"], "dev-publisher-key");
    assert.deepEqual(JSON.parse(calls[0]?.body ?? ""), { user_id: "usr_b" });

    calls.length = 0;
    const grouped = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891",
      apiKey: "k",
      fetch: captureFetch(200, { user_id: "usr_b", group_id: null }, calls),
    });
    await grouped.setFriendGroup("usr_b", { group_id: null });
    assert.equal(calls[0]?.method, "PUT");
    assert.equal(calls[0]?.url, "http://127.0.0.1:8891/v1/friends/usr_b/group");
    assert.deepEqual(JSON.parse(calls[0]?.body ?? ""), { group_id: null });
  });

  it("marks a chat read through a message id", async () => {
    const calls: Captured[] = [];
    const client = new TaskGameClient({
      baseUrl: "http://127.0.0.1:8891",
      apiKey: "k",
      fetch: captureFetch(
        200,
        { chat_id: "cht_1", unread_count: 0, read_through_message_id: "msg_1" },
        calls,
      ),
    });
    const read = await client.markChatRead("cht_1", { message_id: "msg_1" }, { idempotencyKey: "read-1" });
    assert.equal(read.unread_count, 0);
    assert.equal(read.read_through_message_id, "msg_1");
    assert.equal(calls[0]?.method, "POST");
    assert.equal(calls[0]?.url, "http://127.0.0.1:8891/v1/chats/cht_1/read");
    assert.equal(calls[0]?.headers["Idempotency-Key"], "read-1");
    assert.deepEqual(JSON.parse(calls[0]?.body ?? ""), { message_id: "msg_1" });

    calls.length = 0;
    await client.markChatRead("cht_1");
    assert.equal(calls[0]?.body, "{}");
    assert.equal(calls[0]?.headers["Idempotency-Key"], undefined);
  });
});
