# taskgame-client

TypeScript client for the [Task Game Open Protocol](../../api/openapi.yaml) v0.1 HTTP API. The package is not published to the npm registry yet. Install it from this directory after `npm run build`.

The contract is [`api/openapi.yaml`](../../api/openapi.yaml). This client calls those operations and `GET /health` (process liveness, outside the protocol document). Integration steps in Chinese and English: [`docs/client-ts.md`](../../docs/client-ts.md).

## Install

```bash
cd sdk/ts
npm install
npm test
npm run build
```

From another Node project, after the build:

```bash
npm install /path/to/task-game-api/sdk/ts
```

Node.js 18 or newer. The client uses global `fetch`.

## Call the dev server

Start the API from the repo root (`docker compose up -d` for the three independent MySQL cells on 3307/3308/3309 plus Redis, which the default config requires for SSE signals, then `make run`, which loads `etc/taskgame.yaml`). It listens on `http://127.0.0.1:8891`. Pass that origin, or the OpenAPI server URL ending in `/v1`. `health()` calls `/health` on the origin. Every other method calls `/v1/...`.

Auth is one header. `apiKey(...)` sends `X-Api-Key`. `bearer(...)` sends `Authorization: Bearer`. Development keys in `etc/taskgame.yaml`:

| Header | User |
| --- | --- |
| `X-Api-Key: dev-publisher-key` | `usr_publisher` |
| `X-Api-Key: dev-executor-key` | `usr_executor` |

Mint a JWT with `make token` (`sub` is the user id) and pass the raw token to `bearer`. `register` and `login` are public and return that same HS256 token (`access_token`, `sub` is `user.id`). They do not send credentials already set on the client. `me()` reads the caller, including `nickname`. `updateMe({ nickname })` sets that display name. Passwords are 8 to 72 bytes; the server stores bcrypt.

```ts
import { TaskGameClient, bearer } from "taskgame-client";

const anon = new TaskGameClient({ baseUrl: "http://127.0.0.1:8891" });
const session = await anon.register({
  email: "publisher@example.com",
  password: "password123",
});
const publisher = anon.withAuth(bearer(session.access_token));
const me = await publisher.me();
```

`login({ email, password })` returns the same `AuthSession`. `apiKey()` is unchanged.

```ts
import { TaskGameClient, apiKey, isTaskGameError } from "taskgame-client";

const publisher = new TaskGameClient({
  baseUrl: "http://127.0.0.1:8891",
  auth: apiKey("dev-publisher-key"),
});

try {
  const task = await publisher.createTask(
    {
      title: "Translate release notes",
      description: "Translate the v0.1 notes from Chinese to English.",
      keywords: ["translation", "release"],
    },
    { idempotencyKey: "create-1" },
  );
  console.log(task.id, task.status);
} catch (error) {
  if (isTaskGameError(error)) {
    console.error(error.status, error.code, error.message);
  }
  throw error;
}
```

`idempotencyKey` is sent as `Idempotency-Key` on the operations that declare it. The same key with the same request replays the stored response. The same key with a different request throws `IdempotencyConflictError` (HTTP 409, code `idempotency_conflict`).

Runnable path (matches `scripts/smoke.sh`): `npm run example:exclusive`. The task flow is publish → multiple users `acceptTask` (task stays `open`) → publisher `awardTask(taskId, userId)` (task becomes `active`, only the winner remains in `executor_ids`) → winner `completeTask` → publisher `confirmTask`. Only the publisher may award; `task.applied` / `task.awarded` / `task.unselected` are browser-SSE desktop signals.

`listFriends`, `createFriendRequest`, `acceptFriendRequest`, `declineFriendRequest`, `cancelFriendRequest`, `unfriend`, and the `friend-groups` methods follow the friend routes in OpenAPI. A new request is HTTP 201. If the other user already has a pending request toward the caller, `createFriendRequest` returns 200 with `status: "accepted"`. `setFriendGroup(userId, { group_id: null })` moves that friend to the ungrouped bucket. Friend objects do not include email. Each friend includes `unread_count` and `direct_chat_id` for that pair's direct chat only. `markChatRead(chatId)` moves the caller's cursor to the newest message. `markChatRead(chatId, { message_id })` stops at that message. Listing messages does not mark them read.

`createChat({ type: "direct", user_id })` returns the one direct chat for that friend pair (201, same id on a later call). `createChat({ member_ids })` still creates a group chat. Chat responses include `type`: `task`, `direct`, or `group`.

`awardTask(taskId, userId)` is publisher-only and sends `{"userId":"..."}`; accept, complete, confirm, and cancel take no extra parameters. Webhook `X-Signature` is hex HMAC-SHA256 of the raw body; verify it with `verifyWebhookSignature`. Details and Chinese text are in [`docs/client-ts.md`](../../docs/client-ts.md).

## 安装

```bash
cd sdk/ts
npm install
npm test
npm run build
```

构建之后，其他 Node 项目可以 `npm install /path/to/task-game-api/sdk/ts`。需要 Node.js 18+，客户端使用全局 `fetch`。

## 调用开发服务

在仓库根目录先 `docker compose up -d`（启动 3 个独立 MySQL 实例 3307/3308/3309 与 Redis；默认配置需要 Redis 做 SSE 信号广播），再 `make run`（加载 `etc/taskgame.yaml`）。进程地址是 `http://127.0.0.1:8891`。`baseUrl` 可以是这个 origin，也可以是以 `/v1` 结尾的 OpenAPI 服务器 URL。`health()` 请求 origin 上的 `/health`，其余方法请求 `/v1/...`。

鉴权只带一个头。`apiKey(...)` 发送 `X-Api-Key`，`bearer(...)` 发送 `Authorization: Bearer`。`etc/taskgame.yaml` 里的开发密钥：

| Header | 用户 |
| --- | --- |
| `X-Api-Key: dev-publisher-key` | `usr_publisher` |
| `X-Api-Key: dev-executor-key` | `usr_executor` |

`make token` 签发 JWT（`sub` 是用户 id），把原始 token 交给 `bearer`。`register` 和 `login` 是公开接口，返回同样的 HS256 token（`access_token`，`sub` 为 `user.id`），不会带上客户端里已经配置的凭证。`me()` 读取当前调用方，包括昵称。`updateMe({ nickname })` 保存昵称。密码 8 到 72 字节，服务端只存 bcrypt。

```ts
import { TaskGameClient, bearer } from "taskgame-client";

const anon = new TaskGameClient({ baseUrl: "http://127.0.0.1:8891" });
const session = await anon.register({
  email: "publisher@example.com",
  password: "password123",
});
const publisher = anon.withAuth(bearer(session.access_token));
const me = await publisher.me();
```

已有账号用 `login({ email, password })`，返回同一个 `AuthSession`。`apiKey()` 保持不变。

写操作用 `idempotencyKey` 发送 `Idempotency-Key`。同一把 key、同一请求会重放已保存的响应。同一把 key、不同请求抛出 `IdempotencyConflictError`（HTTP 409，`idempotency_conflict`）。

可运行的通用流程与 `scripts/smoke.sh` 一致：`npm run example:exclusive`。任务流程为发布（`open` 待接单）→ 多人 `acceptTask`（首人接单后转 `assigning` 待指定，仍可继续接单）→ 发布者 `awardTask(taskId, userId)`（`active`，`executor_ids` 收敛为唯一中选者）→ 中选者 `completeTask` → 发布者 `confirmTask`；只有发布者能选定。`task.applied` / `task.awarded` / `task.unselected` 是浏览器 SSE 桌面通知。`awardTask` 带 `{"userId":"..."}` 请求体，接受、完成、确认和取消都不带请求体。Webhook 的 `X-Signature` 是原始 body 的 HMAC-SHA256 十六进制，用 `verifyWebhookSignature` 校验。中英步骤见 [`docs/client-ts.md`](../../docs/client-ts.md)。
