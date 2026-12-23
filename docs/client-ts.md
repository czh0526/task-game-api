# Task Game TypeScript client

The HTTP contract is [`api/openapi.yaml`](../api/openapi.yaml) (OpenAPI 3.1, `info.version` 0.1.0). The client in [`sdk/ts`](../sdk/ts) (`taskgame-client`) calls the operations in that file. `GET /health` is process liveness from the go-zero server and is not an OpenAPI path.

Package layout, `npm test`, and a short snippet are in [`sdk/ts/README.md`](../sdk/ts/README.md). The runnable sample script is [`sdk/ts/examples/exclusive.mjs`](../sdk/ts/examples/exclusive.mjs).

Start the API from the repository root before calling it:

```bash
docker compose up -d   # 3 independent MySQL cells on 3307/3308/3309 + Redis (default SSE bus)
make run               # etc/taskgame.yaml, listens on http://127.0.0.1:8891
```

Development keys (`etc/taskgame.yaml`):

| Header | User |
| --- | --- |
| `X-Api-Key: dev-publisher-key` | `usr_publisher` |
| `X-Api-Key: dev-executor-key` | `usr_executor` |

`make token` (or `make token USER_ID=usr_executor`) prints an HS256 JWT. `sub` is the user id.

---

## 中文

### 基址

开发服务的进程地址是 `http://127.0.0.1:8891`。协议路径在 `/v1` 下，与 OpenAPI 的 server URL `https://api.example.com/v1` 一致。

`baseUrl` 两种写法都可以：

- `http://127.0.0.1:8891` — 进程 origin
- `http://127.0.0.1:8891/v1` — OpenAPI server URL

客户端会把末尾的 `/v1` 当成协议前缀。`health()` 请求 `{origin}/health`。其余方法请求 `{origin}/v1/...`。注册、创建任务、webhook、会话、消息成功时是 **201**，其他成功是 **200**。除 `/health`、`GET /v1/tasks`、`POST /v1/register`、`POST /v1/login` 外都要鉴权。

`GET /v1/tasks` 支持 `q`（对标题、描述、关键字做不区分大小写的全文检索），并可组合 `keyword`、`urgency`、`recurrence`、`employment`、`executor_requirement`、`latitude`/`longitude`/`radius_km`、`sort`。所有筛选都在服务端分页前完成，返回的 `total` 是过滤后的命中总数（忽略分页），因此上万条任务也不会被单页截断。

### 鉴权

只配置一种。服务端如果同时收到两个头，会只认 `X-Api-Key`。客户端在构造时拒绝同时传入两套凭证，避免打到意外的用户。

```ts
import { TaskGameClient, apiKey, bearer } from "taskgame-client";

const publisher = new TaskGameClient({
  baseUrl: process.env.BASE ?? "http://127.0.0.1:8891",
  auth: apiKey(process.env.PUB_KEY ?? "dev-publisher-key"),
});

// 另一名用户。withAuth 共用同一个 baseUrl。
const executor = publisher.withAuth(apiKey(process.env.EXE_KEY ?? "dev-executor-key"));

// JWT。make token 打印的是原始 token，不要自己再加一层 Bearer 以外的东西。
const asJwt = new TaskGameClient({
  baseUrl: "http://127.0.0.1:8891",
  auth: bearer(process.env.TOKEN ?? ""),
});
```

`apiKey` 发送 `X-Api-Key`。`bearer` 发送 `Authorization: Bearer <jwt>`。`bearer` 也可以是返回 token 的函数。

### 注册和登录

`register` 和 `login` 是公开接口，不会带上客户端里已经配置的 `apiKey` 或 `bearer`。密码至少 8 个字符、最长 72 字节。服务只存 bcrypt，响应里没有密码。成功时 `access_token` 是 HS256 JWT，`sub` 就是 `user.id`，和 `make token` 的 claims 一样（`sub`、`iat`、`exp`）。`expires_in` 是秒。重复邮箱是 **409** `conflict`。邮箱或密码不合法是 **400** `invalid_argument`。登录时邮箱不存在和密码错误都是 **401** `unauthorized`，文案相同。

`me()` 要鉴权，返回 `{id, email, nickname}`。开发密钥用户的 `email` 是空字符串。`nickname` 是显示名，不是登录名，也不要求唯一；还没设置时是空字符串。`updateMe({ nickname })` 对应 `PATCH /v1/me`，只改昵称，不改邮箱和密码，也不刷新 token。空昵称、纯空白、控制字符、以及超过 32 个字符是 **400**。`register` 可以带上可选的 `nickname`，不带就以后再设。对 `register`、`login`、`me`、`updateMe` 传入 `idempotencyKey` 会抛出 `TypeError`。

```ts
import { TaskGameClient, bearer } from "taskgame-client";

const anon = new TaskGameClient({ baseUrl: "http://127.0.0.1:8891" });
const session = await anon.register({
  email: "publisher@example.com",
  password: "password123",
});
const publisher = anon.withAuth(bearer(session.access_token));
const me = await publisher.me();
// me.id === session.user.id
const named = await publisher.updateMe({ nickname: "阿宁" });
// named.nickname === "阿宁"
```

已有账号用 `anon.login({ email, password })`，返回同一形状。开发密钥 `apiKey()` 仍然可用，`usr_publisher` / `usr_executor` 不用注册。

### 幂等

OpenAPI 在写操作上声明了请求头 `Idempotency-Key`，`GET /v1/tasks` 的参数表里也有这个头。传入 `idempotencyKey` 就会带上。创建、接受、选定、完成、确认、取消、webhook、会话和消息会保存这把 key：同一用户、同一把 key、同一请求会重放已保存的响应；同一把 key 配了不同的请求则返回 **409** `idempotency_conflict`，客户端抛出 `IdempotencyConflictError`。`GET /v1/tasks` 会收下这个头，当前服务不用它做重放。

`getTask`、`getUserScores`、`me`、`updateMe`、`register`、`login`、`health` 的 OpenAPI（或探活）没有这个头。对它们传入 `idempotencyKey` 会抛出 `TypeError`。

错误体一律是 JSON：`{"code":"...","message":"..."}`。常见 `code` 有对应的错误类（都继承 `TaskGameError`）：

| HTTP | code | 类 |
| --- | --- | --- |
| 400 | `invalid_argument` | `InvalidArgumentError` |
| 401 | `unauthorized` | `UnauthorizedError` |
| 403 | `forbidden` | `ForbiddenError` |
| 404 | `not_found` | `NotFoundError` |
| 409 | `conflict` | `ConflictError` |
| 409 | `failed_precondition` | `FailedPreconditionError` |
| 409 | `idempotency_conflict` | `IdempotencyConflictError` |
| 503 | `unavailable` | `UnavailableError` |

### 通用 happy path

与 `scripts/smoke.sh` 的流程相同：创建 → 同一把幂等 key 重放 → 两名不同用户接单（首人接单后转 `assigning`，仍是候选人待选定）→ 发布者 `awardTask` 选定（转 `active`）→ 中选者完成（转 `in_review`）→ 发布者确认 → `settled`，然后读积分、登记 webhook、建任务会话。可运行脚本 `sdk/ts/examples/exclusive.mjs`（`npm run example:exclusive`）停在建会话，与冒烟一致。下面多了一次 `postMessage`，用来演示发消息。

```ts
import { TaskGameClient, apiKey } from "taskgame-client";

const publisher = new TaskGameClient({
  baseUrl: "http://127.0.0.1:8891",
  auth: apiKey("dev-publisher-key"),
});
const executor = publisher.withAuth(apiKey("dev-executor-key"));

const body = {
  title: "Translate release notes",
  description: "Translate the v0.1 notes from Chinese to English.",
  keywords: ["translation", "release"],
};

const idem = `example-excl-${Date.now()}`;
const created = await publisher.createTask(body, { idempotencyKey: idem });
const replay = await publisher.createTask(body, { idempotencyKey: idem });
// replay.id === created.id，状态仍是 open

await executor.acceptTask(created.id); // open：仍是候选人，其他人也可接单
await publisher.awardTask(created.id, "usr_executor"); // active：executor_ids 收敛为中选者
await executor.completeTask(created.id); // in_review
await publisher.confirmTask(created.id); // settled

const task = await publisher.getTask(created.id);
const scores = await publisher.getUserScores("usr_executor");
const hook = await publisher.createWebhook({
  url: "https://example.com/hooks",
  secret: "webhook-secret-16",
  events: ["task.settled"],
});
const chat = await publisher.createChat({
  member_ids: ["usr_executor"], task_id: created.id,
});
await publisher.postMessage(chat.id, { type: "text", text: "shipped" });
```

选定（`awardTask`）要带 `userId` 请求体；接受、完成、确认和取消都不带请求体。首人接单后任务转 `assigning`，其他人仍可接单，只有发布者选定后才转 `active`，且 `executor_ids` 收敛为唯一中选者；`task.status` 在确认后是 `settled`。发布者/中选者/落选者收到的 `task.applied` / `task.awarded` / `task.unselected` 只走浏览器 SSE，关页收不到。创建会话时带上 `task_id` 即绑定任务，服务会把调用者并进 `member_ids`，所以发布者可以接着发消息。

### 好友

好友是双向的。`listFriends()` 只返回调用者自己的分组和未分组好友，字段是 `user_id`、`nickname`、`integrity`、`ability`、`since`、`unread_count`、`direct_chat_id`，没有邮箱。`nickname` 是显示名，可以重复，没设置时为空字符串。`unread_count` 只算这一对的一对一会话里、对方发来且还没 `markChatRead` 的消息。自己发的不算。任务会话和 `member_ids` 会话不加到这个数字上。没有一对一会话时是 0，`direct_chat_id` 为 null。分组是个人文件夹：一个人最多在一个分组里。每人最多 50 个分组、500 个好友、100 条待处理的发出申请。分组名去掉首尾空白后 1–32 个字符，同一用户不能重复。

已经是好友，或自己已经发出待处理申请，是 409。如果对方已经有一条指向你的待处理申请，`createFriendRequest` 会接受那一条（HTTP 200，`status` 为 `accepted`），不会再插入一行。新申请是 201。解除好友之后可以重新申请。删除分组不会解除好友。

`friend.requested` 发给接收方，`friend.accepted` 和 `friend.declined` 发给申请方，`friend.removed` 发给另一方。投递仍是用户自己的 webhook 订阅和原来的 HMAC。撤回申请不发事件。

一对一会话用 `createChat({ type: "direct", user_id })`。对方必须已经存在，不要求是好友，这次调用也不会加好友。不能和自己开（400）。不存在的用户是 404。同一对用户只有一条，再次调用仍是 201，`id` 不变，解除好友之后再调也是原来那条。响应的 `type` 是 `direct`。任务会话的 `type` 是 `task`，`GET /chats?task_id=` 列出来的都是它。`member_ids` 那种自由会话是 `group`，每次调用新开一行。解除好友之后，已有会话还能 `getChat`、`listMessages` 和 `postMessage`。第一次创建会给双方发 `chat.created`。

```ts
const pending = await client.createFriendRequest(
  { user_id: "usr_executor" },
  { idempotencyKey: "friend-1" },
);
await client.acceptFriendRequest(pending.id);
const folder = await client.createFriendGroup({ name: "同事" });
await client.setFriendGroup("usr_executor", { group_id: folder.id });
const mine = await client.listFriends();
const chat = await client.createChat({ type: "direct", user_id: "usr_executor" });
await client.postMessage(chat.id, { type: "text", text: "你好" });
// 接收方好友卡片的 unread_count 变为 1。发送方自己的未读数不变。
// 接收方打开会话后 markChatRead(chat.id)，再 listFriends() 就是 0。
await client.setFriendGroup("usr_executor", { group_id: null });
await client.unfriend("usr_executor");
```

### Webhook 签名

登记时带上 `secret`（至少 16 个字符）和 `events`。投递是 HTTP POST，请求头：

- `X-Signature`：对**原始 body 字节**做 HMAC-SHA256，再编码成小写十六进制。密钥是注册时的 `secret`。
- `X-Event-Id`：事件 id，供接收方去重。正文里的 `id` 与它相同。

先拿原始 body 校验，再 `JSON.parse`。重新 `JSON.stringify` 会改变字节，签名对不上。`Webhook.Mode=log` 时服务只记录签名，不发 HTTP。

```ts
import { createHmac, timingSafeEqual } from "node:crypto";

function signWebhook(secret: string, rawBody: Buffer): string {
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}

function verifyNode(secret: string, rawBody: Buffer, header: string): boolean {
  const expected = Buffer.from(signWebhook(secret, rawBody), "utf8");
  const actual = Buffer.from(header.trim().toLowerCase(), "utf8");
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}
```

SDK 用 Web Crypto 做同一运算（浏览器和 Node 都可以）：

```ts
import { parseWebhookEnvelope, verifyWebhookSignature } from "taskgame-client";

const rawBody = await request.text(); // 必须是原始字节对应的字符串，或直接传 Uint8Array
const header = request.headers.get("X-Signature") ?? "";
if (!(await verifyWebhookSignature(secret, rawBody, header))) {
  throw new Error("bad signature");
}
const event = parseWebhookEnvelope(rawBody);
// event.id 与 X-Event-Id 相同；event.type 是 OpenAPI 的 WebhookEventType
```

---

## English

### Base URL

The dev process origin is `http://127.0.0.1:8891`. Protocol routes live under `/v1`, matching the OpenAPI server URL `https://api.example.com/v1`.

`baseUrl` accepts either form:

- `http://127.0.0.1:8891` — process origin
- `http://127.0.0.1:8891/v1` — OpenAPI server URL

A trailing `/v1` is the protocol prefix. `health()` calls `{origin}/health`. Every other method calls `{origin}/v1/...`. Register, task, webhook, chat, and message creates return **201**. Other successes return **200**. Every route except `/health`, `GET /v1/tasks`, `POST /v1/register`, and `POST /v1/login` requires auth.

### Auth

Configure one credential. If both headers arrive, the server authenticates `X-Api-Key` and ignores the bearer token. The client rejects a constructor that sets both, so the call cannot land on the other user by accident.

```ts
import { TaskGameClient, apiKey, bearer } from "taskgame-client";

const publisher = new TaskGameClient({
  baseUrl: process.env.BASE ?? "http://127.0.0.1:8891",
  auth: apiKey(process.env.PUB_KEY ?? "dev-publisher-key"),
});

// Another user. withAuth keeps the same baseUrl.
const executor = publisher.withAuth(apiKey(process.env.EXE_KEY ?? "dev-executor-key"));

// JWT. `make token` prints the raw token.
const asJwt = new TaskGameClient({
  baseUrl: "http://127.0.0.1:8891",
  auth: bearer(process.env.TOKEN ?? ""),
});
```

`apiKey` sends `X-Api-Key`. `bearer` sends `Authorization: Bearer <jwt>`. `bearer` also accepts a function that returns the token.

### Register and login

`register` and `login` are public. They do not send an `apiKey` or `bearer` already configured on the client. The password is 8 to 72 bytes. The server stores bcrypt and does not return the password. `access_token` is an HS256 JWT whose `sub` is `user.id`, the same claims as `make token` (`sub`, `iat`, `exp`). `expires_in` is seconds. A duplicate email is **409** `conflict`. An invalid email or password is **400** `invalid_argument`. Login uses one **401** `unauthorized` message for an unknown email and a wrong password.

`me()` requires auth and returns `{id, email, nickname}`. Development API-key users have an empty `email`. `nickname` is a display name, not a login handle, and it does not have to be unique. It is an empty string until set. `updateMe({ nickname })` is `PATCH /v1/me`. It changes only the nickname: not the email, not the password, and not the access token. An empty nickname, whitespace, a control character, or more than 32 characters is **400**. `register` may include an optional `nickname`; omit it and set one later. Passing `idempotencyKey` to `register`, `login`, `me`, or `updateMe` throws `TypeError`.

```ts
import { TaskGameClient, bearer } from "taskgame-client";

const anon = new TaskGameClient({ baseUrl: "http://127.0.0.1:8891" });
const session = await anon.register({
  email: "publisher@example.com",
  password: "password123",
});
const publisher = anon.withAuth(bearer(session.access_token));
const me = await publisher.me();
// me.id === session.user.id
const named = await publisher.updateMe({ nickname: "阿宁" });
// named.nickname === "阿宁"
```

`anon.login({ email, password })` returns the same shape for an existing account. `apiKey()` still works. `usr_publisher` and `usr_executor` do not need to register.

### Idempotency

OpenAPI declares `Idempotency-Key` on the mutating operations, and the parameter list for `GET /v1/tasks` includes it too. Pass `idempotencyKey` and the client sets that header. Create, accept, complete, confirm, cancel, webhook, chat, and message store the key: the same user, key, and request replays the stored response; the same key with a different request returns **409** `idempotency_conflict`, and the client throws `IdempotencyConflictError`. `GET /v1/tasks` accepts the header. The current server does not use it for replay.

`getTask`, `getUserScores`, `me`, `updateMe`, `register`, `login`, and `health` do not define the header. Passing `idempotencyKey` to them throws `TypeError`.

Error bodies are JSON: `{"code":"...","message":"..."}`. Common codes have classes (each extends `TaskGameError`):

| HTTP | code | Class |
| --- | --- | --- |
| 400 | `invalid_argument` | `InvalidArgumentError` |
| 401 | `unauthorized` | `UnauthorizedError` |
| 403 | `forbidden` | `ForbiddenError` |
| 404 | `not_found` | `NotFoundError` |
| 409 | `conflict` | `ConflictError` |
| 409 | `failed_precondition` | `FailedPreconditionError` |
| 409 | `idempotency_conflict` | `IdempotencyConflictError` |
| 503 | `unavailable` | `UnavailableError` |

### General happy path

Same steps as `scripts/smoke.sh`: create → replay with the same idempotency key → two distinct users accept (still `open`) → publisher `awardTask` (active, single winner) → winner completes → publisher confirms → `settled`, then scores, webhook, and task chat. The runnable script `sdk/ts/examples/exclusive.mjs` (`npm run example:exclusive`) stops after creating the chat, matching smoke. The sample below adds one `postMessage` call so sending a message is visible.

```ts
import { TaskGameClient, apiKey } from "taskgame-client";

const publisher = new TaskGameClient({
  baseUrl: "http://127.0.0.1:8891",
  auth: apiKey("dev-publisher-key"),
});
const executor = publisher.withAuth(apiKey("dev-executor-key"));

const body = {
  title: "Translate release notes",
  description: "Translate the v0.1 notes from Chinese to English.",
  keywords: ["translation", "release"],
};

const idem = `example-excl-${Date.now()}`;
const created = await publisher.createTask(body, { idempotencyKey: idem });
const replay = await publisher.createTask(body, { idempotencyKey: idem });
// replay.id === created.id, and the task is still open

await executor.acceptTask(created.id); // open：仍是候选人，其他人也可接单
await publisher.awardTask(created.id, "usr_executor"); // active：executor_ids 收敛为中选者
await executor.completeTask(created.id); // in_review
await publisher.confirmTask(created.id); // settled

const task = await publisher.getTask(created.id);
const scores = await publisher.getUserScores("usr_executor");
const hook = await publisher.createWebhook({
  url: "https://example.com/hooks",
  secret: "webhook-secret-16",
  events: ["task.settled"],
});
const chat = await publisher.createChat({
  member_ids: ["usr_executor"], task_id: created.id,
});
await publisher.postMessage(chat.id, { type: "text", text: "shipped" });
```

`awardTask` requires a `userId` body; accept, complete, confirm, and cancel take no request body. The task moves to `assigning` when the first user applies, stays there while several users apply, and becomes `active` only when the publisher awards it, collapsing `executor_ids` to the winner. After confirm, `task.status` is `settled`. `cancelTask` is accepted only from `open`, `assigning` or `active`; once the task is `in_review` it returns 409 and must be confirmed. The `task.applied` / `task.awarded` / `task.unselected` signals are browser-SSE desktop notifications only and are not available when the page is closed. Creating a chat with `task_id` binds it to the task and adds the caller to `member_ids`, so the publisher can post messages.

### Friends

Friendship is mutual. `listFriends()` returns only the caller's groups and ungrouped friends, with `user_id`, `nickname`, `integrity`, `ability`, `since`, `unread_count`, and `direct_chat_id`. There is no email. `nickname` is a display name, it may be shared, and it is an empty string when unset. `unread_count` counts messages the other person sent in that pair's direct chat and that this caller has not passed to `markChatRead`. The caller's own messages are not counted. Task chats and `member_ids` chats do not add to it. It is 0, and `direct_chat_id` is null, until a direct chat exists. A friend sits in at most one of the owner's groups. Caps are 50 groups, 500 friends, and 100 pending outgoing requests per user. A group name is 1–32 characters after trim and unique for that owner.

Already friends, or a pending request you already sent, is 409. If the other user already has a pending request toward you, `createFriendRequest` accepts that request (HTTP 200, `status` `accepted`) and does not insert another row. A new request is 201. Unfriend allows a later request. Deleting a group does not unfriend anyone.

`friend.requested` is delivered to the recipient. `friend.accepted` and `friend.declined` go to the requester. `friend.removed` goes to the other person. Delivery uses that user's existing webhook subscription and the same HMAC. Cancelling a request does not emit an event.

A 1:1 thread is `createChat({ type: "direct", user_id })`. The other user must exist. Friendship is not required, and the call does not create one. Yourself is 400. An unknown user is 404. The pair has one chat. A later call is still 201 and the same `id`, including after unfriend. The response `type` is `direct`. A task chat is `type: "task"` and is what `listChats(taskId)` returns. A `member_ids` chat is `type: "group"` and each call inserts a new row. After unfriend, `getChat`, `listMessages`, and `postMessage` still work for that thread. The first insert emits `chat.created` to both members.

```ts
const pending = await client.createFriendRequest(
  { user_id: "usr_executor" },
  { idempotencyKey: "friend-1" },
);
await client.acceptFriendRequest(pending.id);
const folder = await client.createFriendGroup({ name: "同事" });
await client.setFriendGroup("usr_executor", { group_id: folder.id });
const mine = await client.listFriends();
const chat = await client.createChat({ type: "direct", user_id: "usr_executor" });
await client.postMessage(chat.id, { type: "text", text: "hello" });
// The recipient's friend card unread_count becomes 1. The sender's own count stays 0.
// The recipient calls markChatRead(chat.id), then listFriends() shows 0.
await client.setFriendGroup("usr_executor", { group_id: null });
await client.unfriend("usr_executor");
```

### Webhook signatures

Registration sends `secret` (at least 16 characters) and `events`. Delivery is an HTTP POST with:

- `X-Signature`: lowercase hex HMAC-SHA256 of the **raw body bytes**, keyed with the registered secret.
- `X-Event-Id`: event id for receiver-side dedupe. The JSON `id` is the same value.

Verify the raw body before `JSON.parse`. Running the body through `JSON.stringify` again changes the bytes and the signature fails. `Webhook.Mode=log` records the signature and does not POST.

```ts
import { createHmac, timingSafeEqual } from "node:crypto";

function signWebhook(secret: string, rawBody: Buffer): string {
  return createHmac("sha256", secret).update(rawBody).digest("hex");
}

function verifyNode(secret: string, rawBody: Buffer, header: string): boolean {
  const expected = Buffer.from(signWebhook(secret, rawBody), "utf8");
  const actual = Buffer.from(header.trim().toLowerCase(), "utf8");
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}
```

The SDK computes the same MAC with Web Crypto (Node and browsers):

```ts
import { parseWebhookEnvelope, verifyWebhookSignature } from "taskgame-client";

const rawBody = await request.text(); // exact body string, or pass the Uint8Array
const header = request.headers.get("X-Signature") ?? "";
if (!(await verifyWebhookSignature(secret, rawBody, header))) {
  throw new Error("bad signature");
}
const event = parseWebhookEnvelope(rawBody);
// event.id matches X-Event-Id. event.type is the OpenAPI WebhookEventType.
```

## Workflow closure

These calls are additive on v0.1. New task fields are optional for older readers.

```ts
await client.cancelTask(taskId);
const task = await client.getTask(taskId);
const chats = await client.listChats(task.id);
if (chats.items.length > 0) {
  await client.listMessages(chats.items[0].id, { limit: 50 });
}
// q is a case-insensitive full-text search over title, description and keywords.
// Combine it with any facet; all filters run in SQL before pagination.
await client.listTasks({
  q: "website design",
  urgency: "within_3_days",
  employment: "part_time",
  latitude: 39.9042,
  longitude: 116.4074,
  radius_km: 50,
  sort: "distance_asc",
});
// Relationship views require sign-in; combine them with any filter above.
await client.listTasks({ scope: "published", limit: 50 });
await client.listTasks({ scope: "available", keyword: "保洁" });
await client.listTasks({ scope: "applied", status: "active" });
```

`GET /v1/tasks` also accepts `q` (literal full-text match over title, description and keywords), plus `keyword`, `urgency`, `recurrence`, `employment`, `executor_requirement`, `latitude`/`longitude`/`radius_km` and `sort`. It also accepts `scope` (`published`, `available`, `applied`), a signed-in relationship view: published = tasks I created; available = open or assigning tasks I have not applied to and did not publish; applied = tasks I applied to that are still in progress (open/assigning/active/in_review). Anonymous callers passing `scope` get 401. Every filter runs on the server before pagination; the returned `total` is the filtered match count ignoring pagination, so tens of thousands of tasks are never truncated by a single page.

`me()` returns the caller's id, email, and nickname. A confirmed task closes as `settled`; a cancelled task closes as `cancelled`. Message pages are oldest-first. Task lifecycle webhook events are `task.accepted`, `task.awarded`, `task.completed`, `task.settled`, and `task.cancelled`; `task.applied` and `task.unselected` are SSE-only desktop signals, not webhook events.
