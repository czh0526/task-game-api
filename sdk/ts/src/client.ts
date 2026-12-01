import { apiKey, authHeaders, bearer, type Auth, type BearerToken } from "./auth.js";
import { TaskGameError, taskGameErrorFromResponse } from "./errors.js";
import type {
  AcceptTaskBody,
  AvatarSummary,
  AvatarUpload,
  CancelTaskBody,
  Chat,
  ChatCreate,
  ChatList,
  ChatRead,
  MarkChatReadBody,
  ConfirmTaskBody,
  DisputeTaskBody,
  AuthSession,
  HealthStatus,
  Invite,
  InviteList,
  InviteUsersBody,
  ListMessagesQuery,
  ListTasksQuery,
  Message,
  MessageCreate,
  MessageList,
  ResolutionBody,
  ReviseTaskBody,
  SetAssigneesBody,
  SubmissionCreate,
  Task,
  TaskCreate,
  PasswordCredentials,
  ProfileUpdate,
  RegisterBody,
  TaskList,
  UserScores,
  UserSummary,
  Webhook,
  WebhookCreate,
  FriendGroup,
  FriendGroupList,
  FriendList,
  FriendPlacement,
  FriendRequest,
  FriendRequestDirection,
  FriendRequestList,
  RemovedFriend,
  WorkerProfile,
  ResumePhoto,
  ResumePhotoList,
  CreateResumePhotoBody,
  ReorderResumePhotosBody,
  PersonalUpdate,
  SigningKey,
  SigningKeyUpload,
  ResumeEntry,
  ResumeEntryInput,
  DeletedResumeEntry,
  ResumeVerificationRequest,
  ResumeVerificationRequestList,
  CreateResumeVerificationBody,
  SignResumeBody,
  CreateFriendGroupBody,
  CreateFriendRequestBody,
  PatchFriendGroupBody,
  SetFriendGroupBody,
} from "./types.js";

export interface FetchInit {
  method: string;
  headers: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

export type FetchLike = (url: string, init: FetchInit) => Promise<Pick<Response, "ok" | "status" | "text">>;

export interface TaskGameClientOptions {
  /**
   * Process origin (`http://127.0.0.1:8891`) or the OpenAPI server URL
   * (`https://api.example.com/v1`). A trailing `/v1` is the protocol prefix.
   * `GET /health` is requested on the origin, without `/v1`.
   */
  baseUrl: string;
  /** Use `apiKey()` or `bearer()`. */
  auth?: Auth;
  /** Shorthand for `auth: apiKey(...)`. */
  apiKey?: string;
  /** Shorthand for `auth: bearer(...)`. The value is the raw JWT. */
  bearerToken?: BearerToken;
  /** Defaults to the global `fetch`. */
  fetch?: FetchLike;
}

export interface CallOptions {
  /** Sent as the `Idempotency-Key` header on operations that declare it. */
  idempotencyKey?: string;
  /** Replaces the client auth for this call. */
  auth?: Auth;
  signal?: AbortSignal;
}

type IdempotencyMode = "header" | "forbidden";

interface ServiceUrls {
  origin: string;
  apiBase: string;
}

/**
 * HTTP client for the operations in api/openapi.yaml, plus `GET /health`.
 * Paths are not invented here: see `protocolOperations`.
 */
export class TaskGameClient {
  /** Origin used for `GET /health`, with no `/v1` suffix. */
  readonly origin: string;
  /** OpenAPI server URL, ending in `/v1`. */
  readonly apiBase: string;

  private readonly inputBaseUrl: string;
  private readonly auth: Auth | undefined;
  private readonly fetchImpl: FetchLike | undefined;

  constructor(options: TaskGameClientOptions) {
    if (!options || typeof options.baseUrl !== "string") {
      throw new TypeError("baseUrl is required");
    }
    const urls = resolveServiceUrls(options.baseUrl);
    this.inputBaseUrl = options.baseUrl;
    this.origin = urls.origin;
    this.apiBase = urls.apiBase;
    this.auth = resolveAuth(options);
    this.fetchImpl = options.fetch;
  }

  /** Same transport and base URL, different credentials. */
  withAuth(auth: Auth): TaskGameClient {
    return new TaskGameClient({
      baseUrl: this.inputBaseUrl,
      auth,
      fetch: this.fetchImpl,
    });
  }

  /** `GET /health`. No auth header. Not part of the OpenAPI document. */
  health(options?: Pick<CallOptions, "signal">): Promise<HealthStatus> {
    return this.send("GET", `${this.origin}/health`, options, undefined, false, "forbidden", false);
  }

  /**
   * `POST /v1/register` → 201. No auth header.
   * Stores a bcrypt hash and returns an HS256 JWT (`sub` is the new user id).
   */
  register(body: RegisterBody, options?: Pick<CallOptions, "signal">): Promise<AuthSession> {
    return this.send("POST", `${this.apiBase}/register`, options, body, true, "forbidden", false);
  }

  /** `POST /v1/login`. No auth header. Returns a new HS256 JWT (`sub` is the user id). */
  login(body: PasswordCredentials, options?: Pick<CallOptions, "signal">): Promise<AuthSession> {
    return this.send("POST", `${this.apiBase}/login`, options, body, true, "forbidden", false);
  }

  /** `GET /v1/me`. Requires the client auth (Bearer or X-Api-Key). */
  me(options?: CallOptions): Promise<UserSummary> {
    return this.send("GET", `${this.apiBase}/me`, options, undefined, false, "forbidden");
  }

  /**
   * `PATCH /v1/me`. Sets the caller's display name.
   * Does not change email or password, and does not take an Idempotency-Key.
   */
  updateMe(body: ProfileUpdate, options?: CallOptions): Promise<UserSummary> {
    return this.send("PATCH", `${this.apiBase}/me`, options, body, true, "forbidden");
  }

  /**
   * `PUT /v1/me/avatar`. Uploads a base64 image (data URLs are accepted) and
   * returns the stored 720x720 avatar summary. The server centre-crops and
   * resizes, so any aspect ratio is fine. No Idempotency-Key.
   */
  putMeAvatar(body: AvatarUpload, options?: CallOptions): Promise<AvatarSummary> {
    return this.send("PUT", `${this.apiBase}/me/avatar`, options, body, true, "forbidden");
  }

  /**
   * Public URL of `GET /v1/users/{userId}/avatar` (raw 720x720 JPEG bytes).
   * This is a URL builder, not a request: put the result in an `<img src>`.
   * A 404 means the user has no avatar and callers should show a fallback.
   */
  getUserAvatar(userId: string): string {
    return `${this.apiBase}/users/${segment(userId, "userId")}/avatar`;
  }

  /** `GET /v1/tasks` */
  listTasks(query?: ListTasksQuery, options?: CallOptions): Promise<TaskList> {
    if (query?.limit !== undefined) {
      if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 100) {
        throw new TypeError("limit must be an integer from 1 to 100");
      }
    }
    return this.send("GET", `${this.apiBase}/tasks${listQuery(query)}`, options, undefined, false, "header");
  }

  /** `POST /v1/tasks` → 201 */
  createTask(body: TaskCreate, options?: CallOptions): Promise<Task> {
    return this.send("POST", `${this.apiBase}/tasks`, options, body, true, "header");
  }

  /** `GET /v1/tasks/{taskId}` */
  getTask(taskId: string, options?: CallOptions): Promise<Task> {
    return this.send("GET", `${this.apiBase}/tasks/${segment(taskId, "taskId")}`, options, undefined, false, "forbidden");
  }

  /** `POST /v1/tasks/{taskId}/fund` */
  fundTask(taskId: string, options?: CallOptions): Promise<Task> {
    return this.send(
      "POST",
      `${this.apiBase}/tasks/${segment(taskId, "taskId")}/fund`,
      options,
      undefined,
      false,
      "header",
    );
  }

  /**
   * `POST /v1/tasks/{taskId}/start`
   * Publisher only. Unified collaborative tasks move open → active once every seat is filled.
   */
  startTask(taskId: string, options?: CallOptions): Promise<Task> {
    return this.send(
      "POST",
      `${this.apiBase}/tasks/${segment(taskId, "taskId")}/start`,
      options,
      undefined,
      false,
      "header",
    );
  }

  /** `POST /v1/tasks/{taskId}/accept` */
  acceptTask(taskId: string, body?: AcceptTaskBody, options?: CallOptions): Promise<Task> {
    return this.send(
      "POST",
      `${this.apiBase}/tasks/${segment(taskId, "taskId")}/accept`,
      options,
      body ?? {},
      true,
      "header",
    );
  }

  /** `POST /v1/tasks/{taskId}/submit` */
  submitTask(taskId: string, body: SubmissionCreate, options?: CallOptions): Promise<Task> {
    return this.send(
      "POST",
      `${this.apiBase}/tasks/${segment(taskId, "taskId")}/submit`,
      options,
      body,
      true,
      "header",
    );
  }

  /** `POST /v1/tasks/{taskId}/confirm` */
  confirmTask(taskId: string, body?: ConfirmTaskBody, options?: CallOptions): Promise<Task> {
    return this.send(
      "POST",
      `${this.apiBase}/tasks/${segment(taskId, "taskId")}/confirm`,
      options,
      body ?? {},
      true,
      "header",
    );
  }

  /** `POST /v1/tasks/{taskId}/cancel`. Publisher only. Optional reason. */
  cancelTask(taskId: string, body?: CancelTaskBody, options?: CallOptions): Promise<Task> {
    return this.send(
      "POST",
      `${this.apiBase}/tasks/${segment(taskId, "taskId")}/cancel`,
      options,
      body ?? {},
      true,
      "header",
    );
  }

  /** `POST /v1/tasks/{taskId}/revise`. Publisher sends one submission back for another try. */
  reviseTask(taskId: string, body: ReviseTaskBody, options?: CallOptions): Promise<Task> {
    return this.send(
      "POST",
      `${this.apiBase}/tasks/${segment(taskId, "taskId")}/revise`,
      options,
      body,
      true,
      "header",
    );
  }

  /** `POST /v1/tasks/{taskId}/resolve`. Propose, or accept the other side's proposal. */
  resolveTask(taskId: string, body: ResolutionBody, options?: CallOptions): Promise<Task> {
    return this.send(
      "POST",
      `${this.apiBase}/tasks/${segment(taskId, "taskId")}/resolve`,
      options,
      body,
      true,
      "header",
    );
  }

  /** `POST /v1/tasks/{taskId}/arbitrate`. Configured arbiters only. Applies immediately. */
  arbitrateTask(taskId: string, body: ResolutionBody, options?: CallOptions): Promise<Task> {
    return this.send(
      "POST",
      `${this.apiBase}/tasks/${segment(taskId, "taskId")}/arbitrate`,
      options,
      body,
      true,
      "header",
    );
  }

  /** `GET /v1/tasks/{taskId}/invites` */
  listTaskInvites(taskId: string, options?: CallOptions): Promise<InviteList> {
    return this.send(
      "GET",
      `${this.apiBase}/tasks/${segment(taskId, "taskId")}/invites`,
      options,
      undefined,
      false,
      "forbidden",
    );
  }

  /** `POST /v1/tasks/{taskId}/invites` */
  createTaskInvites(taskId: string, body: InviteUsersBody, options?: CallOptions): Promise<InviteList> {
    return this.send(
      "POST",
      `${this.apiBase}/tasks/${segment(taskId, "taskId")}/invites`,
      options,
      body,
      true,
      "header",
    );
  }

  /** `PUT /v1/tasks/{taskId}/assignees` — replace the designated executors (open tasks only). */
  setAssignees(taskId: string, body: SetAssigneesBody, options?: CallOptions): Promise<Task> {
    return this.send(
      "PUT",
      `${this.apiBase}/tasks/${segment(taskId, "taskId")}/assignees`,
      options,
      body,
      true,
      "header",
    );
  }

  /** `GET /v1/me/invites` */
  listMyInvites(query?: { status?: "pending" | "accepted" | "declined" }, options?: CallOptions): Promise<InviteList> {
    const params = new URLSearchParams();
    if (query?.status) params.set("status", query.status);
    const qs = params.toString();
    return this.send("GET", `${this.apiBase}/me/invites${qs ? `?${qs}` : ""}`, options, undefined, false, "forbidden");
  }

  /** `POST /v1/invites/{inviteId}/decline` */
  declineInvite(inviteId: string, options?: CallOptions): Promise<Invite> {
    return this.send(
      "POST",
      `${this.apiBase}/invites/${segment(inviteId, "inviteId")}/decline`,
      options,
      {},
      true,
      "header",
    );
  }

  /** `POST /v1/tasks/{taskId}/dispute` */
  disputeTask(taskId: string, body: DisputeTaskBody, options?: CallOptions): Promise<Task> {
    return this.send(
      "POST",
      `${this.apiBase}/tasks/${segment(taskId, "taskId")}/dispute`,
      options,
      body,
      true,
      "header",
    );
  }

  /** `POST /v1/tasks/{taskId}/dropout` */
  dropoutTask(taskId: string, options?: CallOptions): Promise<Task> {
    return this.send(
      "POST",
      `${this.apiBase}/tasks/${segment(taskId, "taskId")}/dropout`,
      options,
      {},
      true,
      "header",
    );
  }

  /** `POST /v1/tasks/{taskId}/seats/{roleId}/remove` */
  removeSeat(taskId: string, roleId: string, options?: CallOptions): Promise<Task> {
    return this.send(
      "POST",
      `${this.apiBase}/tasks/${segment(taskId, "taskId")}/seats/${segment(roleId, "roleId")}/remove`,
      options,
      {},
      true,
      "header",
    );
  }

  /** `POST /v1/webhooks` → 201 */
  createWebhook(body: WebhookCreate, options?: CallOptions): Promise<Webhook> {
    return this.send("POST", `${this.apiBase}/webhooks`, options, body, true, "header");
  }

  /** `GET /v1/chats?task_id=` */
  listChats(taskId: string, options?: CallOptions): Promise<ChatList> {
    const params = new URLSearchParams();
    params.set("task_id", taskId);
    return this.send("GET", `${this.apiBase}/chats?${params.toString()}`, options, undefined, false, "forbidden");
  }

  /** `GET /v1/chats/{chatId}` */
  getChat(chatId: string, options?: CallOptions): Promise<Chat> {
    return this.send(
      "GET",
      `${this.apiBase}/chats/${segment(chatId, "chatId")}`,
      options,
      undefined,
      false,
      "forbidden",
    );
  }

  /** `GET /v1/chats/{chatId}/messages`. Oldest first within the page. */
  listMessages(chatId: string, query?: ListMessagesQuery, options?: CallOptions): Promise<MessageList> {
    if (query?.limit !== undefined) {
      if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 100) {
        throw new TypeError("limit must be an integer from 1 to 100");
      }
    }
    const params = new URLSearchParams();
    if (query?.limit !== undefined) params.set("limit", String(query.limit));
    if (query?.cursor !== undefined) params.set("cursor", query.cursor);
    const qs = params.toString();
    return this.send(
      "GET",
      `${this.apiBase}/chats/${segment(chatId, "chatId")}/messages${qs ? `?${qs}` : ""}`,
      options,
      undefined,
      false,
      "forbidden",
    );
  }

  /**
   * `POST /v1/chats` → 201.
   * `{ member_ids }` creates a group chat (a new row each call).
   * `{ type: "direct", user_id }` returns the pair's one friend chat, creating it the first time.
   * A repeated direct call is still 201 and the same id.
   */
  createChat(body: ChatCreate, options?: CallOptions): Promise<Chat> {
    return this.send("POST", `${this.apiBase}/chats`, options, body, true, "header");
  }

  /**
   * `POST /v1/chats/{chatId}/read`.
   * Moves the caller's cursor forward. Omit `message_id` to cover the newest message.
   * Does not emit a webhook. A repeated idempotency key replays the first response.
   */
  markChatRead(chatId: string, body?: MarkChatReadBody, options?: CallOptions): Promise<ChatRead> {
    return this.send(
      "POST",
      `${this.apiBase}/chats/${segment(chatId, "chatId")}/read`,
      options,
      body ?? {},
      true,
      "header",
    );
  }

  /** `POST /v1/chats/{chatId}/messages` → 201 */
  postMessage(chatId: string, body: MessageCreate, options?: CallOptions): Promise<Message> {
    return this.send(
      "POST",
      `${this.apiBase}/chats/${segment(chatId, "chatId")}/messages`,
      options,
      body,
      true,
      "header",
    );
  }

  /** `GET /v1/users/{userId}/scores` */
  getUserScores(userId: string, options?: CallOptions): Promise<UserScores> {
    return this.send(
      "GET",
      `${this.apiBase}/users/${segment(userId, "userId")}/scores`,
      options,
      undefined,
      false,
      "forbidden",
    );
  }

  /** `GET /v1/me/profile`. Skill description and work resume for the caller. */
  getMyProfile(options?: CallOptions): Promise<WorkerProfile> {
    return this.send("GET", `${this.apiBase}/me/profile`, options, undefined, false, "forbidden");
  }

  /** `PATCH /v1/me/profile`. Replaces the resume header. Does not change work-entry signatures. */
  updateMyProfile(body: PersonalUpdate, options?: CallOptions): Promise<WorkerProfile> {
    return this.send("PATCH", `${this.apiBase}/me/profile`, options, body, true, "forbidden");
  }

  /**
   * `PUT /v1/me/signing-key`. Registers an Ed25519 public key.
   * The private key must stay on the client.
   */
  putMySigningKey(body: SigningKeyUpload, options?: CallOptions): Promise<SigningKey> {
    return this.send("PUT", `${this.apiBase}/me/signing-key`, options, body, true, "forbidden");
  }

  /** `POST /v1/me/resume` → 201. Adds an unsigned work-resume entry. */
  createResumeEntry(body: ResumeEntryInput, options?: CallOptions): Promise<ResumeEntry> {
    return this.send("POST", `${this.apiBase}/me/resume`, options, body, true, "forbidden");
  }

  /** `PATCH /v1/me/resume/{entryId}`. A content change clears a stored signature. */
  updateResumeEntry(entryId: string, body: ResumeEntryInput, options?: CallOptions): Promise<ResumeEntry> {
    return this.send(
      "PATCH",
      `${this.apiBase}/me/resume/${segment(entryId, "entryId")}`,
      options,
      body,
      true,
      "forbidden",
    );
  }

  /** `DELETE /v1/me/resume/{entryId}`. */
  deleteResumeEntry(entryId: string, options?: CallOptions): Promise<DeletedResumeEntry> {
    return this.send(
      "DELETE",
      `${this.apiBase}/me/resume/${segment(entryId, "entryId")}`,
      options,
      undefined,
      false,
      "forbidden",
    );
  }

  /** `POST /v1/me/resume/{entryId}/verification-requests` → 201. */
  createResumeVerificationRequest(
    entryId: string,
    body: CreateResumeVerificationBody,
    options?: CallOptions,
  ): Promise<ResumeVerificationRequest> {
    return this.send(
      "POST",
      `${this.apiBase}/me/resume/${segment(entryId, "entryId")}/verification-requests`,
      options,
      body,
      true,
      "forbidden",
    );
  }

  /** `GET /v1/me/resume-verification-requests`. `box` is `inbox` or `outbox`. */
  listResumeVerificationRequests(
    query?: { box?: "inbox" | "outbox" },
    options?: CallOptions,
  ): Promise<ResumeVerificationRequestList> {
    const box = query?.box ? `?box=${encodeURIComponent(query.box)}` : "";
    return this.send("GET", `${this.apiBase}/me/resume-verification-requests${box}`, options, undefined, false, "forbidden");
  }

  /** `POST /v1/resume-verification-requests/{requestId}/sign`. */
  signResumeVerificationRequest(
    requestId: string,
    body: SignResumeBody,
    options?: CallOptions,
  ): Promise<ResumeEntry> {
    return this.send(
      "POST",
      `${this.apiBase}/resume-verification-requests/${segment(requestId, "requestId")}/sign`,
      options,
      body,
      true,
      "forbidden",
    );
  }

  /** `POST /v1/resume-verification-requests/{requestId}/decline`. */
  declineResumeVerificationRequest(requestId: string, options?: CallOptions): Promise<ResumeVerificationRequest> {
    return this.send(
      "POST",
      `${this.apiBase}/resume-verification-requests/${segment(requestId, "requestId")}/decline`,
      options,
      undefined,
      false,
      "forbidden",
    );
  }

  /** `POST /v1/me/resume-photos` → 201. Adds one gallery JPEG. */
  createResumePhoto(body: CreateResumePhotoBody, options?: CallOptions): Promise<ResumePhoto> {
    return this.send("POST", `${this.apiBase}/me/resume-photos`, options, body, true, "forbidden");
  }

  /** `DELETE /v1/me/resume-photos/{photoId}`. */
  deleteResumePhoto(photoId: string, options?: CallOptions): Promise<DeletedResumeEntry> {
    return this.send(
      "DELETE",
      `${this.apiBase}/me/resume-photos/${segment(photoId, "photoId")}`,
      options,
      undefined,
      false,
      "forbidden",
    );
  }

  /** `PUT /v1/me/resume-photos/order`. */
  reorderResumePhotos(body: ReorderResumePhotosBody, options?: CallOptions): Promise<ResumePhotoList> {
    return this.send("PUT", `${this.apiBase}/me/resume-photos/order`, options, body, true, "forbidden");
  }

  /**
   * Public URL of `GET /v1/users/{userId}/resume-photos/{photoId}` (JPEG bytes).
   * Put the result in an `<img src>`.
   */
  getResumePhoto(userId: string, photoId: string): string {
    return `${this.apiBase}/users/${segment(userId, "userId")}/resume-photos/${segment(photoId, "photoId")}`;
  }

  /** `GET /v1/users/{userId}/profile`. Public skill description and resume. */
  getUserProfile(userId: string, options?: CallOptions): Promise<WorkerProfile> {
    return this.send(
      "GET",
      `${this.apiBase}/users/${segment(userId, "userId")}/profile`,
      options,
      undefined,
      false,
      "forbidden",
    );
  }

  /** `GET /v1/users/{userId}/resume/{entryId}/verification`. Public signature check. */
  verifyResumeEntry(userId: string, entryId: string, options?: CallOptions): Promise<ResumeEntry> {
    return this.send(
      "GET",
      `${this.apiBase}/users/${segment(userId, "userId")}/resume/${segment(entryId, "entryId")}/verification`,
      options,
      undefined,
      false,
      "forbidden",
    );
  }

  /** `GET /v1/friends`. The caller's groups and ungrouped friends. No emails. */
  listFriends(options?: CallOptions): Promise<FriendList> {
    return this.send("GET", `${this.apiBase}/friends`, options, undefined, false, "forbidden");
  }

  /**
   * `POST /v1/friends/requests`.
   * 201 when a pending request is created. 200 when the other user's pending
   * request is accepted instead of opening a second one.
   */
  createFriendRequest(body: CreateFriendRequestBody, options?: CallOptions): Promise<FriendRequest> {
    return this.send("POST", `${this.apiBase}/friends/requests`, options, body, true, "header");
  }

  /** `GET /v1/friend-requests?direction=incoming|outgoing`. Pending only. */
  listFriendRequests(
    query: { direction: FriendRequestDirection },
    options?: CallOptions,
  ): Promise<FriendRequestList> {
    const params = new URLSearchParams();
    params.set("direction", query.direction);
    return this.send(
      "GET",
      `${this.apiBase}/friend-requests?${params.toString()}`,
      options,
      undefined,
      false,
      "forbidden",
    );
  }

  /** `POST /v1/friend-requests/{requestId}/accept` */
  acceptFriendRequest(requestId: string, options?: CallOptions): Promise<FriendRequest> {
    return this.send(
      "POST",
      `${this.apiBase}/friend-requests/${segment(requestId, "requestId")}/accept`,
      options,
      {},
      true,
      "header",
    );
  }

  /** `POST /v1/friend-requests/{requestId}/decline` */
  declineFriendRequest(requestId: string, options?: CallOptions): Promise<FriendRequest> {
    return this.send(
      "POST",
      `${this.apiBase}/friend-requests/${segment(requestId, "requestId")}/decline`,
      options,
      {},
      true,
      "header",
    );
  }

  /** `DELETE /v1/friend-requests/{requestId}`. Cancels the caller's outgoing pending request. */
  cancelFriendRequest(requestId: string, options?: CallOptions): Promise<FriendRequest> {
    return this.send(
      "DELETE",
      `${this.apiBase}/friend-requests/${segment(requestId, "requestId")}`,
      options,
      undefined,
      false,
      "header",
    );
  }

  /** `DELETE /v1/friends/{userId}` */
  unfriend(userId: string, options?: CallOptions): Promise<RemovedFriend> {
    return this.send(
      "DELETE",
      `${this.apiBase}/friends/${segment(userId, "userId")}`,
      options,
      undefined,
      false,
      "header",
    );
  }

  /** `GET /v1/friend-groups` */
  listFriendGroups(options?: CallOptions): Promise<FriendGroupList> {
    return this.send("GET", `${this.apiBase}/friend-groups`, options, undefined, false, "forbidden");
  }

  /** `POST /v1/friend-groups` → 201 */
  createFriendGroup(body: CreateFriendGroupBody, options?: CallOptions): Promise<FriendGroup> {
    return this.send("POST", `${this.apiBase}/friend-groups`, options, body, true, "header");
  }

  /** `PATCH /v1/friend-groups/{groupId}` */
  updateFriendGroup(groupId: string, body: PatchFriendGroupBody, options?: CallOptions): Promise<FriendGroup> {
    return this.send(
      "PATCH",
      `${this.apiBase}/friend-groups/${segment(groupId, "groupId")}`,
      options,
      body,
      true,
      "header",
    );
  }

  /** `DELETE /v1/friend-groups/{groupId}`. Friends in the folder stay friends and become ungrouped. */
  deleteFriendGroup(groupId: string, options?: CallOptions): Promise<FriendGroup> {
    return this.send(
      "DELETE",
      `${this.apiBase}/friend-groups/${segment(groupId, "groupId")}`,
      options,
      undefined,
      false,
      "header",
    );
  }

  /**
   * `PUT /v1/friends/{userId}/group`.
   * Pass `group_id: null` to move the friend to the ungrouped bucket.
   */
  setFriendGroup(userId: string, body: SetFriendGroupBody, options?: CallOptions): Promise<FriendPlacement> {
    return this.send(
      "PUT",
      `${this.apiBase}/friends/${segment(userId, "userId")}/group`,
      options,
      body,
      true,
      "header",
    );
  }

  private async send<T>(
    method: string,
    url: string,
    options: CallOptions | Pick<CallOptions, "signal"> | undefined,
    body: unknown,
    sendBody: boolean,
    idempotency: IdempotencyMode,
    includeAuth = true,
  ): Promise<T> {
    const call = options as CallOptions | undefined;
    const headers: Record<string, string> = { Accept: "application/json" };
    if (includeAuth) {
      const auth = await authHeaders(call?.auth ?? this.auth);
      Object.assign(headers, auth);
    }
    if (call?.idempotencyKey !== undefined) {
      if (idempotency === "forbidden") {
        throw new TypeError("Idempotency-Key is not defined for this operation");
      }
      headers["Idempotency-Key"] = call.idempotencyKey;
    }
    const init: FetchInit = { method, headers, signal: call?.signal };
    if (sendBody) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body ?? {});
    }
    const fetchImpl = this.fetchImpl ?? globalFetch();
    const response = await fetchImpl(url, init);
    return readSuccess<T>(response);
  }
}

function globalFetch(): FetchLike {
  const fetchImpl = globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new TypeError("global fetch is not available; pass options.fetch");
  }
  return (url, init) => fetchImpl(url, init);
}

async function readSuccess<T>(response: Pick<Response, "ok" | "status" | "text">): Promise<T> {
  const text = await response.text();
  let parsed: unknown;
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      if (response.ok) {
        throw new TaskGameError(response.status, "invalid_response", "response was not JSON", text);
      }
      throw new TaskGameError(response.status, "http_error", text.slice(0, 500), text);
    }
  }
  if (!response.ok) {
    throw taskGameErrorFromResponse(response.status, parsed, text);
  }
  if (parsed === undefined) {
    throw new TaskGameError(response.status, "invalid_response", "response body was empty", text);
  }
  return parsed as T;
}

function resolveAuth(options: TaskGameClientOptions): Auth | undefined {
  const hasShorthand = options.apiKey !== undefined || options.bearerToken !== undefined;
  if (options.auth && hasShorthand) {
    throw new TypeError("Pass auth or apiKey/bearerToken, not both");
  }
  if (options.apiKey !== undefined && options.bearerToken !== undefined) {
    throw new TypeError(
      "Pass apiKey or bearerToken. When both headers are present the server authenticates the API key.",
    );
  }
  if (options.auth) return options.auth;
  if (options.apiKey !== undefined) return apiKey(options.apiKey);
  if (options.bearerToken !== undefined) return bearer(options.bearerToken);
  return undefined;
}

export function resolveServiceUrls(baseUrl: string): ServiceUrls {
  const trimmed = baseUrl.trim();
  if (!trimmed) throw new TypeError("baseUrl is required");
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new TypeError("baseUrl must be an absolute http(s) URL");
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new TypeError("baseUrl is not a valid URL");
  }
  if (url.username || url.password) throw new TypeError("baseUrl must not include userinfo");
  if (url.search || url.hash) throw new TypeError("baseUrl must not include a query or hash");
  const path = url.pathname.replace(/\/+$/, "");
  let originPath = path;
  if (path === "/v1") {
    originPath = "";
  } else if (path.endsWith("/v1")) {
    originPath = path.slice(0, -3).replace(/\/+$/, "");
  } else if (path !== "") {
    throw new TypeError("baseUrl path must be empty or end with /v1");
  }
  const origin = originPath ? `${url.origin}${originPath}` : url.origin;
  return { origin, apiBase: `${origin}/v1` };
}

function listQuery(query: ListTasksQuery | undefined): string {
  if (!query) return "";
  const params = new URLSearchParams();
  if (query.q !== undefined) params.set("q", query.q);
  if (query.status !== undefined) params.set("status", query.status);
  if (query.kind !== undefined) params.set("kind", query.kind);
  if (query.keyword !== undefined) params.set("keyword", query.keyword);
  if (query.urgency !== undefined) params.set("urgency", query.urgency);
  if (query.recurrence !== undefined) params.set("recurrence", query.recurrence);
  if (query.executor_requirement !== undefined) params.set("executor_requirement", query.executor_requirement);
  if (query.min_amount !== undefined) params.set("min_amount", String(query.min_amount));
  if (query.max_amount !== undefined) params.set("max_amount", String(query.max_amount));
  if (query.latitude !== undefined) params.set("latitude", String(query.latitude));
  if (query.longitude !== undefined) params.set("longitude", String(query.longitude));
  if (query.radius_km !== undefined) params.set("radius_km", String(query.radius_km));
  if (query.sort !== undefined) params.set("sort", query.sort);
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.cursor !== undefined) params.set("cursor", query.cursor);
  if (query.assignable !== undefined) params.set("assignable", query.assignable);
  const text = params.toString();
  return text ? `?${text}` : "";
}

function segment(value: string, name: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`${name} is required`);
  }
  return encodeURIComponent(value);
}

/** Opaque key for `CallOptions.idempotencyKey`. The server allows up to 200 characters. */
export function createIdempotencyKey(prefix = "idem"): string {
  const randomUUID = globalThis.crypto?.randomUUID;
  if (typeof randomUUID !== "function") {
    throw new TypeError("crypto.randomUUID is not available");
  }
  return `${prefix}_${randomUUID.call(globalThis.crypto)}`;
}
