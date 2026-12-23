/**
 * Shapes from api/openapi.yaml (Task Game Open Protocol 0.1.0).
 * Field names match the JSON the go-zero server reads and writes.
 */

export type TaskStatus =
  | "open"
  | "assigning"
  | "active"
  | "in_review"
  | "settled"
  | "cancelled";

export type MessageType = "text" | "sticker" | "attachment_ref";

export type WebhookEventType =
  | "task.accepted"
  | "task.awarded"
  | "task.completed"
  | "task.settled"
  | "task.cancelled"
  | "chat.created"
  | "chat.message.created"
  | "score.updated"
  | "friend.requested"
  | "friend.accepted"
  | "friend.declined"
  | "friend.removed";

export type TaskUrgency = "within_3_days" | "within_week" | "other";
export type TaskRecurrence = "one_time" | "daily" | "weekly" | "monthly";
export type TaskEmployment = "full_time" | "part_time" | "hourly" | "piece_rate" | "other";

export interface TaskAttributes {
  /** Where the task happens, e.g. remote or a city. */
  location?: string;
  /** Latitude of the task location. Must be set together with longitude. */
  latitude?: number;
  /** Longitude of the task location. Must be set together with latitude. */
  longitude?: number;
  /** Deadline urgency bucket. Defaults to other. */
  urgency?: TaskUrgency;
  /** One-off task or a repeating schedule. Defaults to one_time. */
  recurrence?: TaskRecurrence;
  /** Employment type: full-time, part-time, hourly, piece-rate or other. */
  employment?: TaskEmployment;
  /** Tags describing the desired completer, e.g. human, agent, experienced. */
  executor_requirements?: string[];
}

export interface TaskCreate {
  title: string;
  description: string;
  /** Free-form tags used to categorize tasks on the homepage. */
  keywords?: string[];
  /** Descriptive facets used to classify a task. */
  attributes?: TaskAttributes;
}

/** Body of `POST /v1/tasks/{taskId}/award`. The selected user must be a candidate. */
export interface AwardTaskBody {
  userId: string;
}

export interface Task extends TaskCreate {
  id: string;
  status: TaskStatus;
  publisher_id: string;
  /** 接单候选人；发布者选定后只含中选者。 */
  executor_ids?: string[];
  review_deadline?: string | null;
  chat_id?: string | null;
  cancel_reason?: string | null;
  cancel_code?: string | null;
  cancelled_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaskList {
  items: Task[];
  /** Number of tasks matching the filters, ignoring pagination. */
  total: number;
  next_cursor?: string | null;
}

export interface ListTasksQuery {
  /** Full-text search over title, description and keywords. */
  q?: string;
  /**
   * Scope the list to the signed-in caller (requires login; anonymous requests get 401):
   * - `published`: tasks published by the caller.
   * - `available`: open tasks the caller has not applied to yet.
   * - `applied`: tasks the caller applied to that are still in progress (open/assigning/active/in_review).
   */
  scope?: "published" | "available" | "applied";
  status?: TaskStatus;
  /** Return tasks carrying this exact keyword. */
  keyword?: string;
  urgency?: TaskUrgency;
  recurrence?: TaskRecurrence;
  /** Return tasks with this employment type (full_time, part_time, hourly, piece_rate or other). */
  employment?: TaskEmployment;
  /** Return tasks requiring this completer tag (e.g. agent, experienced). */
  executor_requirement?: string;
  /** Center latitude for distance filtering; set with longitude and radius_km. */
  latitude?: number;
  /** Center longitude for distance filtering. */
  longitude?: number;
  /** Only return tasks within this radius (km) of the center coordinate. */
  radius_km?: number;
  sort?: "recent" | "deadline_asc" | "distance_asc";
  /** Integer from 1 to 100. The server default is 20. */
  limit?: number;
  cursor?: string;
}

export interface WebhookCreate {
  url: string;
  /** At least 16 characters. */
  secret: string;
  events: WebhookEventType[];
}

export interface Webhook extends WebhookCreate {
  id: string;
  created_at: string;
}

/** Body delivered as the webhook POST. `data` is event-specific. */
export interface WebhookEnvelope<T = Record<string, unknown>> {
  id: string;
  type: WebhookEventType;
  created_at: string;
  data: T;
}

export type ChatType = "task" | "direct" | "group";

/** Free-form chat. Each call inserts a new row. Optional task_id reuses the task thread. */
export interface GroupChatCreate {
  type?: "group";
  member_ids: string[];
  task_id?: string;
  user_id?: never;
}

/**
 * One 1:1 thread per friend pair. The first call creates it. A later call returns the same chat.
 * Both users must already be friends.
 */
export interface DirectChatCreate {
  type: "direct";
  user_id: string;
  member_ids?: never;
  task_id?: never;
}

export type ChatCreate = GroupChatCreate | DirectChatCreate;

export interface Chat {
  id: string;
  /** task is bound to a task. direct is the friend pair. group is a free-form thread. */
  type: ChatType;
  task_id?: string | null;
  member_ids: string[];
}

export interface MessageCreate {
  type: MessageType;
  text?: string;
  attachment_ref?: string;
}

export interface Message extends MessageCreate {
  id: string;
  chat_id: string;
  sender_id: string;
  created_at: string;
}

export interface ChatList {
  items: Chat[];
}

/** Body of `POST /v1/chats/{chatId}/read`. Omit `message_id` to cover the newest message. */
export interface MarkChatReadBody {
  message_id?: string;
}

/** The caller's read cursor after `POST /v1/chats/{chatId}/read`. */
export interface ChatRead {
  chat_id: string;
  /** Messages from other members still after the cursor. Own messages are not counted. */
  unread_count: number;
  /** Newest message the cursor covers. Null when the chat has no messages. */
  read_through_message_id?: string | null;
}

export interface MessageList {
  items: Message[];
  next_cursor?: string | null;
}

export interface ListMessagesQuery {
  limit?: number;
  cursor?: string;
}

export interface ScoreChange {
  delta_integrity?: number;
  delta_ability?: number;
  reason?: string;
  task_id?: string;
  created_at?: string;
}

export interface UserScores {
  user_id: string;
  /** Display name. Empty or omitted when unset. No email. */
  nickname?: string;
  integrity: number;
  ability: number;
  recent?: ScoreChange[];
}

/** `GET /health` is process liveness. It is not an OpenAPI operation. */
export interface HealthStatus {
  status: string;
}

/** Body of `POST /v1/login`, and the email plus password of `POST /v1/register`. Password is 8 to 72 bytes. */
export interface PasswordCredentials {
  email: string;
  password: string;
}

/** Body of `POST /v1/register`. `nickname` is an optional display name, not a login handle. */
export interface RegisterBody extends PasswordCredentials {
  /** Omit to leave the display name unset. 1–32 characters after trim. Not unique. */
  nickname?: string;
}

/** Body of `PATCH /v1/me`. Does not change email or password. */
export interface ProfileUpdate {
  /** Display name. Trimmed. 1–32 characters. Not unique. */
  nickname: string;
}

/** `PUT /v1/me/avatar`. A base64 JPEG/PNG/GIF, optionally a data URL. */
export interface AvatarUpload {
  image: string;
}

/** Result of `PUT /v1/me/avatar`. The stored image is always 720x720 JPEG. */
export interface AvatarSummary {
  user_id: string;
  /** Public URL, e.g. `/v1/users/usr_x/avatar`. */
  avatar_url: string;
  width: number;
  height: number;
  /** Upload timestamp, also used as the image ETag. */
  updated_at: string;
}

/** Caller summary from register, login, and `GET /v1/me`. Email is empty for API-key users. */
export interface UserSummary {
  id: string;
  email: string;
  /** Display name. Empty or omitted until the user sets one. Not unique. */
  nickname?: string;
  is_arbiter?: boolean;
}

/**
 * Access token from register or login.
 * `access_token` is an HS256 JWT whose `sub` is `user.id` (same claims as `make token`).
 */
export interface AuthSession {
  access_token: string;
  expires_in: number;
  user: UserSummary;
}

export type FriendRequestStatus = "pending" | "accepted" | "declined" | "cancelled";

export type FriendRequestDirection = "incoming" | "outgoing";

/**
 * Public friend card. Same scores as `GET /users/{userId}/scores`. No email.
 * `unread_count` is only the pair's direct chat.
 */
export interface Friend {
  user_id: string;
  /** Display name. Empty or omitted when unset. Not unique. No email. */
  nickname?: string;
  integrity: number;
  ability: number;
  /** When the friendship was accepted. */
  since: string;
  /**
   * Incoming messages in the 1:1 direct chat that this caller has not marked read.
   * Own messages are not counted. 0 when there is no direct chat, or when every
   * incoming message is covered. Task chats and group chats are not included.
   */
  unread_count: number;
  /** The pair's direct chat. Null until the first direct `createChat`. */
  direct_chat_id?: string | null;
}

export interface FriendGroup {
  id: string;
  name: string;
  sort_order: number;
}

export interface FriendGroupWithFriends extends FriendGroup {
  friends: Friend[];
}

/** Owner-only. `groups` includes empty folders. `ungrouped` is the null group_id bucket. */
export interface FriendList {
  groups: FriendGroupWithFriends[];
  ungrouped: Friend[];
}

export interface FriendRequest {
  id: string;
  from_user_id: string;
  to_user_id: string;
  /** Display name of `from_user_id`. Empty or omitted when unset. */
  from_nickname?: string;
  /** Display name of `to_user_id`. Empty or omitted when unset. */
  to_nickname?: string;
  status: FriendRequestStatus;
  created_at: string;
  updated_at: string;
}

export interface FriendRequestList {
  items: FriendRequest[];
}

export interface FriendGroupList {
  items: FriendGroup[];
}

export interface RemovedFriend {
  user_id: string;
}

export interface FriendPlacement {
  user_id: string;
  group_id?: string | null;
}

export interface CreateFriendRequestBody {
  user_id: string;
}

export interface CreateFriendGroupBody {
  name: string;
}

export interface PatchFriendGroupBody {
  name?: string;
  sort_order?: number;
}

/** `group_id` null, or omitted, moves the friend to the ungrouped bucket. */
export interface SetFriendGroupBody {
  group_id?: string | null;
}

export type ResumeVerificationStatus = "unsigned" | "verified" | "invalid";

export type ResumeRequestStatus = "pending" | "signed" | "declined" | "cancelled" | "stale";

export interface SigningKey {
  alg: string;
  public_key: string;
  registered: boolean;
}

export interface ResumeVerification {
  status: ResumeVerificationStatus;
  valid: boolean;
  alg: string;
  signature: string;
  public_key: string;
  signer_user_id: string;
  signer_nickname: string;
  signed_at: string;
  canonical_payload: string;
}

export interface ResumeEntryInput {
  role?: string;
  employer_name?: string;
  employer_user_id?: string;
  start: string;
  end?: string;
  description?: string;
  employer_willing?: boolean;
  employer_phone?: string;
}

export interface ResumeEntry {
  id: string;
  user_id: string;
  role: string;
  employer_name: string;
  employer_user_id: string;
  start: string;
  end: string;
  description: string;
  employer_willing: boolean;
  employer_phone: string;
  created_at: string;
  updated_at: string;
  verification: ResumeVerification;
}

export interface WorkerProfile {
  user_id: string;
  nickname: string;
  legal_name: string;
  gender: string;
  age: number;
  hukou: string;
  /** Full on GET /me/profile. Masked on the public profile. */
  id_number: string;
  contact: string;
  introduction: string;
  specialty: string;
  extra: string;
  signing_key: SigningKey;
  resume: ResumeEntry[];
  photos: ResumePhoto[];
}

export interface ResumePhoto {
  id: string;
  sort_order: number;
  url: string;
}

export interface ResumePhotoList {
  items: ResumePhoto[];
}

export interface CreateResumePhotoBody {
  image: string;
}

export interface ReorderResumePhotosBody {
  photo_ids: string[];
}

export interface PersonalUpdate {
  legal_name?: string;
  gender?: string;
  /** Ignored. The server recomputes age from id_number. */
  age?: number;
  hukou?: string;
  id_number?: string;
  contact?: string;
  introduction?: string;
  specialty?: string;
  extra?: string;
}

export interface SigningKeyUpload {
  alg: "Ed25519";
  public_key: string;
}

export interface DeletedResumeEntry {
  id: string;
}

export interface ResumeVerificationRequest {
  id: string;
  entry_id: string;
  worker_user_id: string;
  worker_nickname: string;
  employer_user_id: string;
  employer_nickname: string;
  status: ResumeRequestStatus;
  payload: string;
  role: string;
  employer_name: string;
  start: string;
  end: string;
  description: string;
  content_matches: boolean;
  entry_missing: boolean;
  created_at: string;
  updated_at: string;
}

export interface ResumeVerificationRequestList {
  items: ResumeVerificationRequest[];
}

export interface CreateResumeVerificationBody {
  employer_user_id?: string;
}

export interface SignResumeBody {
  signature: string;
}

export type NotificationType = "task.applied" | "task.awarded" | "task.unselected";

/** One notification-center entry. Carries ids only; the client re-reads the task and the actor by id. */
export interface NotificationRecord {
  id: string;
  /** Recipient of the notification. */
  user_id: string;
  type: NotificationType;
  task_id: string;
  /** Accepter for task.applied, publisher for the award signals. */
  actor_user_id: string;
  /** Null until marked read. */
  read_at?: string | null;
  created_at: string;
}

export interface NotificationList {
  items: NotificationRecord[];
  next_cursor?: string | null;
}

export interface ListNotificationsQuery {
  /** Integer from 1 to 100. The server default is 20. */
  limit?: number;
  cursor?: string;
  /** Only return notifications for this task. */
  task_id?: string;
}

export interface NotificationUnreadCount {
  unread_count: number;
}

/** Supply exactly one of `ids` or `all`. */
export interface MarkNotificationsReadReq {
  ids?: string[];
  all?: boolean;
}

export interface MarkNotificationsReadResp {
  read_count: number;
}
