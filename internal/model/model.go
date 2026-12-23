// Package model holds the persistence and domain records behind the HTTP DTOs.
// A Postgres store can reuse these types without changing the HTTP layer.
package model

import (
	"time"
)

const TimeLayout = "2006-01-02T15:04:05.000000000Z"

func FormatTime(t time.Time) string {
	return t.UTC().Format(TimeLayout)
}

func ParseTime(s string) (time.Time, error) {
	if t, err := time.Parse(TimeLayout, s); err == nil {
		return t.UTC(), nil
	}
	if t, err := time.Parse(time.RFC3339Nano, s); err == nil {
		return t.UTC(), nil
	}
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		return time.Time{}, err
	}
	return t.UTC(), nil
}

const (
	StatusOpen      = "open"
	StatusAssigning = "assigning"
	StatusActive    = "active"
	StatusInReview  = "in_review"
	StatusSettled   = "settled"
	StatusCancelled = "cancelled"

	FriendPending   = "pending"
	FriendAccepted  = "accepted"
	FriendDeclined  = "declined"
	FriendCancelled = "cancelled"
	FriendIncoming  = "incoming"
	FriendOutgoing  = "outgoing"

	// Deadline urgency buckets.
	UrgencyWithin3Days = "within_3_days"
	UrgencyWithinWeek  = "within_week"
	UrgencyOther       = "other"

	// Recurrence schedule for a task.
	RecurrenceOneTime = "one_time"
	RecurrenceDaily   = "daily"
	RecurrenceWeekly  = "weekly"
	RecurrenceMonthly = "monthly"

	// Employment type: full-time, part-time, hourly, piece-rate or other.
	EmploymentFullTime  = "full_time"
	EmploymentPartTime  = "part_time"
	EmploymentHourly    = "hourly"
	EmploymentPieceRate = "piece_rate"
	EmploymentOther     = "other"

	DeliveryPending    = "pending"
	DeliveryDelivering = "delivering"
	DeliveryDelivered  = "delivered"
	DeliveryFailed     = "failed"
)

const (
	EventTaskAccepted       = "task.accepted"
	EventTaskAwarded        = "task.awarded"
	EventTaskCompleted      = "task.completed"
	EventTaskSettled        = "task.settled"
	EventTaskCancelled      = "task.cancelled"
	EventChatCreated        = "chat.created"
	EventChatMessageCreated = "chat.message.created"
	EventScoreUpdated       = "score.updated"
	EventFriendRequested    = "friend.requested"
	EventFriendAccepted     = "friend.accepted"
	EventFriendDeclined     = "friend.declined"
	EventFriendRemoved      = "friend.removed"
)

// WebhookEventTypes is the closed set from the OpenAPI enum.
var WebhookEventTypes = map[string]struct{}{
	EventTaskAccepted:       {},
	EventTaskAwarded:        {},
	EventTaskCompleted:      {},
	EventTaskSettled:        {},
	EventTaskCancelled:      {},
	EventChatCreated:        {},
	EventChatMessageCreated: {},
	EventScoreUpdated:       {},
	EventFriendRequested:    {},
	EventFriendAccepted:     {},
	EventFriendDeclined:     {},
	EventFriendRemoved:      {},
}

type Acceptance struct {
	Deadline    time.Time
	Quality     string
	Constraints []string
}

// TaskAttributes groups the descriptive facets used to classify a task in the
// marketplace.
type TaskAttributes struct {
	Location             string   `json:"location,omitempty"`
	Latitude             *float64 `json:"latitude,omitempty"`
	Longitude            *float64 `json:"longitude,omitempty"`
	Urgency              string   `json:"urgency,omitempty"`
	Recurrence           string   `json:"recurrence,omitempty"`
	Employment           string   `json:"employment,omitempty"`
	ExecutorRequirements []string `json:"executor_requirements,omitempty"`
}

type Task struct {
	ID             string
	Title          string
	Description    string
	Keywords       []string
	Attributes     TaskAttributes
	Status         string
	PublisherID    string
	Acceptance     Acceptance
	ExecutorIDs    []string
	ReviewDeadline *time.Time
	CancelReason   string
	CancelCode     string
	CancelledAt    *time.Time
	ChatID         string
	CreatedAt      time.Time
	UpdatedAt      time.Time
}

type TaskFilter struct {
	Q                   string
	Status              string
	Statuses            []string
	PublisherID         string
	ExcludePublisherID  string
	ExecutorID          string
	ExcludeExecutorID   string
	Keyword             string
	Urgency             string
	Recurrence          string
	Employment          string
	ExecutorRequirement string
	Latitude            *float64
	Longitude           *float64
	RadiusKm            float64
	Sort                string
	Limit               int
	Offset              int
}

type User struct {
	ID        string
	Integrity int64
	Ability   int64
	Email     string
	// Nickname is a display name. Empty means unset. It is not unique.
	Nickname string
	// PasswordHash is bcrypt and is filled only by GetByEmail. It is not an API field.
	PasswordHash string
	CreatedAt    time.Time
}

// UserAvatar is the stored 720x720 JPEG plus its upload timestamp. The image
// is kept in a dedicated column so ordinary user reads never load the blob.
type UserAvatar struct {
	UserID    string
	Data      []byte
	UpdatedAt string
}

type ScoreEvent struct {
	ID             string
	UserID         string
	DeltaIntegrity int64
	DeltaAbility   int64
	Reason         string
	TaskID         string
	CreatedAt      time.Time
}

// NotificationRecord is a persisted notification-center entry. It stores only
// ids: the client re-reads the task and the actor over REST so a rename never
// leaves a stale title or nickname behind. UserID is the recipient and the
// shard key; ReadAt is nil until the recipient marks it read.
type NotificationRecord struct {
	ID          string
	UserID      string
	Type        string
	TaskID      string
	ActorUserID string
	ReadAt      *time.Time
	CreatedAt   time.Time
}

type Webhook struct {
	ID        string
	OwnerID   string
	URL       string
	Secret    string
	Events    []string
	CreatedAt time.Time
}

type Delivery struct {
	ID        string
	WebhookID string
	EventID   string
	EventType string
	Body      string
	// BodyRef, when set, is a content-addressed key in the BlobStore holding
	// the shared event body. Body is then empty and readers must fetch the
	// blob. It de-amplifies one event into N small delivery pointers.
	BodyRef    string
	Status     string
	Attempts   int
	LastError  string
	URL        string
	Secret     string
	ClaimToken string
	CreatedAt  time.Time
}

const (
	ChatTask   = "task"
	ChatDirect = "direct"
	ChatGroup  = "group"
)

type Chat struct {
	ID        string
	TaskID    string
	Type      string
	PairLow   string
	PairHigh  string
	MemberIDs []string
	CreatedAt time.Time
}

// DirectUnread is one direct thread the user belongs to, with how many
// messages from the other member sit after this user's read cursor.
type DirectUnread struct {
	ChatID      string
	PeerID      string
	UnreadCount int64
}

type Message struct {
	ID            string
	ChatID        string
	SenderID      string
	Type          string
	Text          string
	AttachmentRef string
	CreatedAt     time.Time
}

type IdemRecord struct {
	UserID       string
	Method       string
	Path         string
	Key          string
	RequestHash  string
	ResponseBody string
	CreatedAt    time.Time
}

// OrderedPair returns user ids in ascending byte order. Friendship and the
// pending-request uniqueness key both use this so a pair is stored once.
func OrderedPair(a, b string) (low, high string) {
	if a <= b {
		return a, b
	}
	return b, a
}

// FriendRequest is one directed request. Pending rows are unique per unordered pair.
type FriendRequest struct {
	ID         string
	FromUserID string
	ToUserID   string
	Status     string
	CreatedAt  time.Time
	UpdatedAt  time.Time
}

// Friendship is the mutual relationship. UserLow < UserHigh.
type Friendship struct {
	UserLow   string
	UserHigh  string
	CreatedAt time.Time
}

// FriendGroup is a personal folder owned by one user. Friends of that user
// see their own folders, not this one.
type FriendGroup struct {
	ID        string
	OwnerID   string
	Name      string
	SortOrder int64
	CreatedAt time.Time
	UpdatedAt time.Time
}

// FriendEdge is one friend of a user, with the public scores and the owner's group.
// GroupID is empty when the friend is in the ungrouped bucket.
type FriendEdge struct {
	UserID    string
	Integrity int64
	Ability   int64
	Nickname  string
	Since     time.Time
	GroupID   string
}
