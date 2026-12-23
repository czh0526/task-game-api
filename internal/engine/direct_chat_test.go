package engine

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"taskgame/internal/model"
	"taskgame/internal/store"
	"taskgame/internal/types"
)

func becomeFriends(t *testing.T, eng *Engine, from, to string) {
	t.Helper()
	ctx := context.Background()
	req, err := eng.CreateFriendRequest(ctx, from, &types.CreateFriendRequestReq{UserId: to})
	if err != nil {
		t.Fatal(err)
	}
	if req.Status == model.FriendAccepted {
		return
	}
	if _, err := eng.AcceptFriendRequest(ctx, to, &types.FriendRequestActionReq{RequestId: req.Id}); err != nil {
		t.Fatal(err)
	}
}

func TestDirectChat(t *testing.T) {
	ctx := context.Background()
	eng, st, clk := newEngine(t, 1_000_000)
	ensureUsers(t, st, clk, "usr_a", "usr_b", "usr_c")

	pending, err := eng.CreateFriendRequest(ctx, "usr_a", &types.CreateFriendRequestReq{UserId: "usr_b"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := eng.AcceptFriendRequest(ctx, "usr_b", &types.FriendRequestActionReq{RequestId: pending.Id}); err != nil {
		t.Fatal(err)
	}

	if _, err := eng.CreateChat(ctx, "usr_a", &types.CreateChatReq{Type: model.ChatDirect, UserId: "usr_a"}); codeOf(err) != "invalid_argument" {
		t.Fatalf("self: %v", err)
	}
	if _, err := eng.CreateChat(ctx, "usr_a", &types.CreateChatReq{Type: model.ChatDirect, UserId: "usr_missing"}); codeOf(err) != "not_found" {
		t.Fatalf("unknown user: %v", err)
	}
	if _, err := eng.CreateChat(ctx, "usr_a", &types.CreateChatReq{Type: model.ChatDirect, UserId: "bad id"}); codeOf(err) != "invalid_argument" {
		t.Fatalf("bad id: %v", err)
	}
	if _, err := eng.CreateChat(ctx, "usr_a", &types.CreateChatReq{Type: model.ChatDirect, UserId: "usr_b", MemberIds: []string{"usr_b"}}); codeOf(err) != "invalid_argument" {
		t.Fatalf("member_ids on direct: %v", err)
	}
	if _, err := eng.CreateChat(ctx, "usr_a", &types.CreateChatReq{Type: "room", UserId: "usr_b"}); codeOf(err) != "invalid_argument" {
		t.Fatalf("type: %v", err)
	}

	hook, err := eng.CreateWebhook(ctx, "usr_b", &types.CreateWebhookReq{
		Url: "https://example.com/hooks", Secret: "webhook-secret-16", Events: []string{model.EventChatCreated, model.EventChatMessageCreated},
	})
	if err != nil {
		t.Fatal(err)
	}

	first, err := eng.CreateChat(ctx, "usr_a", &types.CreateChatReq{Type: model.ChatDirect, UserId: "usr_b", IdempotencyKey: "dc-1"})
	if err != nil {
		t.Fatal(err)
	}
	if first.Type != model.ChatDirect || first.TaskId != nil || len(first.MemberIds) != 2 {
		t.Fatalf("created %+v", first)
	}
	if first.MemberIds[0] != "usr_a" || first.MemberIds[1] != "usr_b" {
		t.Fatalf("pair order %+v", first.MemberIds)
	}
	replay, err := eng.CreateChat(ctx, "usr_a", &types.CreateChatReq{Type: model.ChatDirect, UserId: "usr_b", IdempotencyKey: "dc-1"})
	if err != nil || replay.Id != first.Id {
		t.Fatalf("replay %+v %v", replay, err)
	}
	again, err := eng.CreateChat(ctx, "usr_b", &types.CreateChatReq{Type: model.ChatDirect, UserId: "usr_a"})
	if err != nil || again.Id != first.Id {
		t.Fatalf("second call %+v %v", again, err)
	}
	stored, err := st.Chats().FindDirect(ctx, "usr_b", "usr_a")
	if err != nil || stored.ID != first.Id || stored.PairLow != "usr_a" || stored.PairHigh != "usr_b" {
		t.Fatalf("stored %+v %v", stored, err)
	}
	if n := countEvent(t, st, hook.Id, model.EventChatCreated); n != 1 {
		t.Fatalf("chat.created count %d", n)
	}

	msg, err := eng.PostMessage(ctx, "usr_a", &types.PostMessageReq{ChatId: first.Id, Type: "text", Text: "你好"})
	if err != nil || msg.ChatId != first.Id {
		t.Fatalf("message %+v %v", msg, err)
	}
	page, err := eng.ListMessages(ctx, "usr_b", &types.ListMessagesReq{ChatId: first.Id})
	if err != nil || len(page.Items) != 1 || page.Items[0].Text != "你好" {
		t.Fatalf("history %+v %v", page, err)
	}
	if _, err := eng.GetChat(ctx, "usr_c", first.Id); codeOf(err) != "forbidden" {
		t.Fatalf("stranger read %v", err)
	}
	if n := countEvent(t, st, hook.Id, model.EventChatMessageCreated); n != 1 {
		t.Fatalf("chat.message.created count %d", n)
	}

	group, err := eng.CreateChat(ctx, "usr_a", &types.CreateChatReq{MemberIds: []string{"usr_b"}})
	if err != nil || group.Type != model.ChatGroup || group.Id == first.Id {
		t.Fatalf("group %+v %v", group, err)
	}
	group2, err := eng.CreateChat(ctx, "usr_a", &types.CreateChatReq{MemberIds: []string{"usr_b"}})
	if err != nil || group2.Id == group.Id {
		t.Fatalf("group chats are not deduped %+v %v", group2, err)
	}

	task, err := eng.CreateTask(ctx, "usr_a", exclusiveReq(clk))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := eng.AcceptTask(ctx, "usr_b", &types.AcceptTaskReq{TaskId: task.Id}); err != nil {
		t.Fatalf("accept %v", err)
	}
	// A second candidate keeps the task open and joins the same task chat.
	if _, err := eng.AcceptTask(ctx, "usr_c", &types.AcceptTaskReq{TaskId: task.Id}); err != nil {
		t.Fatalf("second accept %v", err)
	}
	taskChats, err := eng.ListChats(ctx, "usr_a", task.Id)
	if err != nil || len(taskChats.Items) != 1 {
		t.Fatalf("task chats %+v %v", taskChats, err)
	}
	taskChat, err := eng.GetChat(ctx, "usr_b", taskChats.Items[0].Id)
	if err != nil || taskChat.Type != model.ChatTask || taskChat.TaskId == nil || *taskChat.TaskId != task.Id {
		t.Fatalf("task chat %+v %v", taskChat, err)
	}
	if len(taskChat.MemberIds) != 3 {
		t.Fatalf("task chat did not accumulate candidates: %+v", taskChat.MemberIds)
	}
	if taskChat.Id == first.Id {
		t.Fatal("task chat reused the direct chat")
	}
	listed, err := eng.ListChats(ctx, "usr_a", task.Id)
	if err != nil || len(listed.Items) != 1 || listed.Items[0].Type != model.ChatTask {
		t.Fatalf("list %+v %v", listed, err)
	}
	if _, err := eng.PostMessage(ctx, "usr_b", &types.PostMessageReq{ChatId: taskChat.Id, Type: "text", Text: "task"}); err != nil {
		t.Fatal(err)
	}

	if _, err := eng.Unfriend(ctx, "usr_a", &types.UnfriendReq{UserId: "usr_b"}); err != nil {
		t.Fatal(err)
	}
	reopened, err := eng.CreateChat(ctx, "usr_a", &types.CreateChatReq{Type: model.ChatDirect, UserId: "usr_b"})
	if err != nil || reopened.Id != first.Id {
		t.Fatalf("unfriended reopen %+v %v", reopened, err)
	}
	if n := countEvent(t, st, hook.Id, model.EventChatCreated); n != 1 {
		t.Fatalf("unfriend reopen emitted another chat.created: %d", n)
	}
	still, err := eng.GetChat(ctx, "usr_b", first.Id)
	if err != nil || still.Id != first.Id {
		t.Fatalf("history after unfriend %+v %v", still, err)
	}
	page, err = eng.ListMessages(ctx, "usr_a", &types.ListMessagesReq{ChatId: first.Id})
	if err != nil || len(page.Items) != 1 {
		t.Fatalf("messages after unfriend %+v %v", page, err)
	}
	if _, err := eng.PostMessage(ctx, "usr_b", &types.PostMessageReq{ChatId: first.Id, Type: "text", Text: "还在"}); err != nil {
		t.Fatalf("send after unfriend: %v", err)
	}

	becomeFriends(t, eng, "usr_b", "usr_a")
	resumed, err := eng.CreateChat(ctx, "usr_a", &types.CreateChatReq{Type: model.ChatDirect, UserId: "usr_b"})
	if err != nil || resumed.Id != first.Id {
		t.Fatalf("resume %+v %v", resumed, err)
	}
	if n := countEvent(t, st, hook.Id, model.EventChatCreated); n != 1 {
		t.Fatalf("resume emitted another chat.created: %d", n)
	}
}

func TestDirectChatDoesNotRequireFriendship(t *testing.T) {
	ctx := context.Background()
	eng, st, clk := newEngine(t, 1_000)
	ensureUsers(t, st, clk, "usr_a", "usr_b")

	if _, err := eng.CreateChat(ctx, "usr_a", &types.CreateChatReq{Type: model.ChatDirect, UserId: "usr_a"}); codeOf(err) != "invalid_argument" {
		t.Fatalf("self: %v", err)
	}
	first, err := eng.CreateChat(ctx, "usr_a", &types.CreateChatReq{Type: model.ChatDirect, UserId: "usr_b"})
	if err != nil || first.Type != model.ChatDirect {
		t.Fatalf("stranger chat %+v %v", first, err)
	}
	again, err := eng.CreateChat(ctx, "usr_b", &types.CreateChatReq{Type: model.ChatDirect, UserId: "usr_a"})
	if err != nil || again.Id != first.Id {
		t.Fatalf("reuse %+v %v", again, err)
	}
	list, err := eng.ListFriends(ctx, "usr_a")
	if err != nil || len(list.Ungrouped) != 0 {
		t.Fatalf("chat created a friendship %+v %v", list, err)
	}
	if _, err := eng.PostMessage(ctx, "usr_a", &types.PostMessageReq{ChatId: first.Id, Type: "text", Text: "你好"}); err != nil {
		t.Fatal(err)
	}
	stored, err := st.Chats().FindDirect(ctx, "usr_a", "usr_b")
	if err != nil || stored.ID != first.Id {
		t.Fatalf("stored %+v %v", stored, err)
	}
}

func countEvent(t *testing.T, st store.Store, webhookID, eventType string) int {
	t.Helper()
	return len(eventsOf(t, st, webhookID, eventType))
}

func eventsOf(t *testing.T, st store.Store, webhookID, eventType string) []model.Delivery {
	t.Helper()
	rows, err := st.Deliveries().ListPending(context.Background(), 5, 50)
	if err != nil {
		t.Fatal(err)
	}
	var out []model.Delivery
	for _, row := range rows {
		if row.WebhookID == webhookID && row.EventType == eventType {
			out = append(out, row)
		}
	}
	return out
}

func TestDirectChatWebhookBody(t *testing.T) {
	ctx := context.Background()
	eng, st, clk := newEngine(t, 1_000)
	ensureUsers(t, st, clk, "usr_a", "usr_b")
	becomeFriends(t, eng, "usr_a", "usr_b")
	hook, err := eng.CreateWebhook(ctx, "usr_a", &types.CreateWebhookReq{
		Url: "https://example.com/hooks", Secret: "webhook-secret-16", Events: []string{model.EventChatCreated},
	})
	if err != nil {
		t.Fatal(err)
	}
	chat, err := eng.CreateChat(ctx, "usr_a", &types.CreateChatReq{Type: model.ChatDirect, UserId: "usr_b"})
	if err != nil {
		t.Fatal(err)
	}
	rows := eventsOf(t, st, hook.Id, model.EventChatCreated)
	if len(rows) != 1 {
		t.Fatalf("events %d", len(rows))
	}
	if strings.Contains(rows[0].Body, "email") || strings.Contains(rows[0].Body, "password") {
		t.Fatalf("webhook leaked a secret: %s", rows[0].Body)
	}
	var env struct {
		Type string `json:"type"`
		Data struct {
			Chat struct {
				ID   string `json:"id"`
				Type string `json:"type"`
			} `json:"chat"`
		} `json:"data"`
	}
	if err := json.Unmarshal([]byte(rows[0].Body), &env); err != nil {
		t.Fatal(err)
	}
	if env.Type != model.EventChatCreated || env.Data.Chat.ID != chat.Id || env.Data.Chat.Type != model.ChatDirect {
		t.Fatalf("payload %+v", env)
	}
}

func TestDirectUnread(t *testing.T) {
	ctx := context.Background()
	eng, st, clk := newEngine(t, 1_000_000)
	ensureUsers(t, st, clk, "usr_a", "usr_b", "usr_c")
	becomeFriends(t, eng, "usr_a", "usr_b")

	card := friendCard(t, mustFriends(t, eng, "usr_b"), "usr_a")
	if card.UnreadCount != 0 || card.DirectChatId != nil {
		t.Fatalf("before a direct chat %+v", card)
	}

	chat, err := eng.CreateChat(ctx, "usr_a", &types.CreateChatReq{Type: model.ChatDirect, UserId: "usr_b"})
	if err != nil {
		t.Fatal(err)
	}
	card = friendCard(t, mustFriends(t, eng, "usr_b"), "usr_a")
	if card.UnreadCount != 0 || card.DirectChatId == nil || *card.DirectChatId != chat.Id {
		t.Fatalf("empty direct chat %+v", card)
	}

	first, err := eng.PostMessage(ctx, "usr_a", &types.PostMessageReq{ChatId: chat.Id, Type: "text", Text: "one"})
	if err != nil {
		t.Fatal(err)
	}
	second, err := eng.PostMessage(ctx, "usr_a", &types.PostMessageReq{ChatId: chat.Id, Type: "text", Text: "two"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := eng.ListMessages(ctx, "usr_b", &types.ListMessagesReq{ChatId: chat.Id}); err != nil {
		t.Fatal(err)
	}
	card = friendCard(t, mustFriends(t, eng, "usr_b"), "usr_a")
	if card.UnreadCount != 2 {
		t.Fatalf("listing messages must not mark read, unread %d", card.UnreadCount)
	}
	sender := friendCard(t, mustFriends(t, eng, "usr_a"), "usr_b")
	if sender.UnreadCount != 0 {
		t.Fatalf("own messages are not unread: %d", sender.UnreadCount)
	}

	partial, err := eng.MarkChatRead(ctx, "usr_b", &types.MarkChatReadReq{ChatId: chat.Id, MessageId: first.Id})
	if err != nil || partial.UnreadCount != 1 || partial.ReadThroughMessageId == nil || *partial.ReadThroughMessageId != first.Id {
		t.Fatalf("partial read %+v %v", partial, err)
	}
	if _, err := eng.MarkChatRead(ctx, "usr_b", &types.MarkChatReadReq{ChatId: chat.Id, MessageId: "msg_other"}); codeOf(err) != "invalid_argument" {
		t.Fatalf("foreign message id: %v", err)
	}
	card = friendCard(t, mustFriends(t, eng, "usr_b"), "usr_a")
	if card.UnreadCount != 1 {
		t.Fatalf("foreign message id moved the cursor: %d", card.UnreadCount)
	}

	group, err := eng.CreateChat(ctx, "usr_a", &types.CreateChatReq{MemberIds: []string{"usr_b"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := eng.PostMessage(ctx, "usr_a", &types.PostMessageReq{ChatId: group.Id, Type: "text", Text: "group"}); err != nil {
		t.Fatal(err)
	}
	task, err := eng.CreateTask(ctx, "usr_a", exclusiveReq(clk))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := eng.AcceptTask(ctx, "usr_b", &types.AcceptTaskReq{TaskId: task.Id}); err != nil {
		t.Fatal(err)
	}
	taskChats, err := eng.ListChats(ctx, "usr_a", task.Id)
	if err != nil || len(taskChats.Items) != 1 {
		t.Fatalf("task chats %+v %v", taskChats, err)
	}
	taskChatID := taskChats.Items[0].Id
	if _, err := eng.PostMessage(ctx, "usr_b", &types.PostMessageReq{ChatId: taskChatID, Type: "text", Text: "task"}); err != nil {
		t.Fatal(err)
	}
	if _, err := eng.MarkChatRead(ctx, "usr_b", &types.MarkChatReadReq{ChatId: taskChatID}); err != nil {
		t.Fatal(err)
	}
	card = friendCard(t, mustFriends(t, eng, "usr_b"), "usr_a")
	if card.UnreadCount != 1 || card.DirectChatId == nil || *card.DirectChatId != chat.Id {
		t.Fatalf("task and group chats changed the direct badge %+v", card)
	}

	if _, err := eng.MarkChatRead(ctx, "usr_c", &types.MarkChatReadReq{ChatId: chat.Id}); codeOf(err) != "forbidden" {
		t.Fatalf("stranger mark: %v", err)
	}
	if _, err := eng.MarkChatRead(ctx, "usr_b", &types.MarkChatReadReq{ChatId: "nope"}); codeOf(err) != "invalid_argument" {
		t.Fatalf("bad chat id: %v", err)
	}
	if _, err := eng.MarkChatRead(ctx, "usr_b", &types.MarkChatReadReq{ChatId: "cht_missing"}); codeOf(err) != "not_found" {
		t.Fatalf("missing chat: %v", err)
	}

	before := pendingDeliveryCount(t, st)
	cleared, err := eng.MarkChatRead(ctx, "usr_b", &types.MarkChatReadReq{ChatId: chat.Id, IdempotencyKey: "read-1"})
	if err != nil || cleared.UnreadCount != 0 || cleared.ChatId != chat.Id || cleared.ReadThroughMessageId == nil || *cleared.ReadThroughMessageId != second.Id {
		t.Fatalf("clear %+v %v", cleared, err)
	}
	if n := pendingDeliveryCount(t, st); n != before {
		t.Fatalf("mark read emitted a webhook: %d -> %d", before, n)
	}
	reply, err := eng.PostMessage(ctx, "usr_a", &types.PostMessageReq{ChatId: chat.Id, Type: "text", Text: "three"})
	if err != nil {
		t.Fatal(err)
	}
	replay, err := eng.MarkChatRead(ctx, "usr_b", &types.MarkChatReadReq{ChatId: chat.Id, IdempotencyKey: "read-1"})
	if err != nil || replay.UnreadCount != 0 || replay.ReadThroughMessageId == nil || *replay.ReadThroughMessageId != second.Id {
		t.Fatalf("replay %+v %v", replay, err)
	}
	card = friendCard(t, mustFriends(t, eng, "usr_b"), "usr_a")
	if card.UnreadCount != 1 {
		t.Fatalf("replay advanced the cursor: %d", card.UnreadCount)
	}
	again, err := eng.MarkChatRead(ctx, "usr_b", &types.MarkChatReadReq{ChatId: chat.Id, MessageId: reply.Id})
	if err != nil || again.UnreadCount != 0 {
		t.Fatalf("fresh mark %+v %v", again, err)
	}
	card = friendCard(t, mustFriends(t, eng, "usr_b"), "usr_a")
	if card.UnreadCount != 0 {
		t.Fatalf("after read %+v", card)
	}

	folder, err := eng.CreateFriendGroup(ctx, "usr_b", &types.CreateFriendGroupReq{Name: "同事"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := eng.SetFriendGroup(ctx, "usr_b", &types.SetFriendGroupReq{UserId: "usr_a", GroupId: &folder.Id}); err != nil {
		t.Fatal(err)
	}
	if _, err := eng.PostMessage(ctx, "usr_a", &types.PostMessageReq{ChatId: chat.Id, Type: "text", Text: "four"}); err != nil {
		t.Fatal(err)
	}
	grouped := mustFriends(t, eng, "usr_b")
	if len(grouped.Ungrouped) != 0 || len(grouped.Groups) != 1 || len(grouped.Groups[0].Friends) != 1 {
		t.Fatalf("group placement %+v", grouped)
	}
	if grouped.Groups[0].Friends[0].UnreadCount != 1 {
		t.Fatalf("grouped unread %+v", grouped.Groups[0].Friends[0])
	}

	fromB, err := eng.PostMessage(ctx, "usr_b", &types.PostMessageReq{ChatId: chat.Id, Type: "text", Text: "reply"})
	if err != nil {
		t.Fatal(err)
	}
	aCard := friendCard(t, mustFriends(t, eng, "usr_a"), "usr_b")
	if aCard.UnreadCount != 1 {
		t.Fatalf("A unread %d", aCard.UnreadCount)
	}
	bCard := friendCard(t, mustFriends(t, eng, "usr_b"), "usr_a")
	if bCard.UnreadCount != 1 {
		t.Fatalf("B still owes the previous incoming message: %d", bCard.UnreadCount)
	}
	if _, err := eng.MarkChatRead(ctx, "usr_a", &types.MarkChatReadReq{ChatId: chat.Id, MessageId: fromB.Id}); err != nil {
		t.Fatal(err)
	}
	aCard = friendCard(t, mustFriends(t, eng, "usr_a"), "usr_b")
	if aCard.UnreadCount != 0 {
		t.Fatalf("A after read %+v", aCard)
	}

	if _, err := eng.Unfriend(ctx, "usr_a", &types.UnfriendReq{UserId: "usr_b"}); err != nil {
		t.Fatal(err)
	}
	if _, err := friendCardOK(mustFriends(t, eng, "usr_a"), "usr_b"); err == nil {
		t.Fatal("unfriended user stayed on the list")
	}
	still, err := eng.MarkChatRead(ctx, "usr_b", &types.MarkChatReadReq{ChatId: chat.Id})
	if err != nil || still.UnreadCount != 0 {
		t.Fatalf("member can still mark read after unfriend %+v %v", still, err)
	}
}

func mustFriends(t *testing.T, eng *Engine, userID string) *types.FriendList {
	t.Helper()
	list, err := eng.ListFriends(context.Background(), userID)
	if err != nil {
		t.Fatal(err)
	}
	return list
}

func friendCard(t *testing.T, list *types.FriendList, userID string) types.Friend {
	t.Helper()
	card, err := friendCardOK(list, userID)
	if err != nil {
		t.Fatalf("friend %s missing", userID)
	}
	return card
}

func friendCardOK(list *types.FriendList, userID string) (types.Friend, error) {
	for _, card := range list.Ungrouped {
		if card.UserId == userID {
			return card, nil
		}
	}
	for _, group := range list.Groups {
		for _, card := range group.Friends {
			if card.UserId == userID {
				return card, nil
			}
		}
	}
	return types.Friend{}, errNotFriend
}

var errNotFriend = errString("friend not on list")

type errString string

func (e errString) Error() string { return string(e) }

func pendingDeliveryCount(t *testing.T, st store.Store) int {
	t.Helper()
	rows, err := st.Deliveries().ListPending(context.Background(), 5, 100)
	if err != nil {
		t.Fatal(err)
	}
	return len(rows)
}

func TestStickerMessage(t *testing.T) {
	ctx := context.Background()
	eng, st, clk := newEngine(t, 1_000_000)
	ensureUsers(t, st, clk, "usr_a", "usr_b")
	becomeFriends(t, eng, "usr_a", "usr_b")

	chat, err := eng.CreateChat(ctx, "usr_a", &types.CreateChatReq{Type: model.ChatDirect, UserId: "usr_b"})
	if err != nil {
		t.Fatal(err)
	}

	sticker, err := eng.PostMessage(ctx, "usr_a", &types.PostMessageReq{ChatId: chat.Id, Type: "sticker", Text: "😂"})
	if err != nil {
		t.Fatal(err)
	}
	if sticker.Type != "sticker" || sticker.Text != "😂" || sticker.AttachmentRef != "" {
		t.Fatalf("sticker %+v", sticker)
	}

	page, err := eng.ListMessages(ctx, "usr_b", &types.ListMessagesReq{ChatId: chat.Id})
	if err != nil || len(page.Items) != 1 || page.Items[0].Type != "sticker" || page.Items[0].Text != "😂" {
		t.Fatalf("history %+v %v", page, err)
	}

	// sticker requires text, and rejects an attachment ref
	if _, err := eng.PostMessage(ctx, "usr_a", &types.PostMessageReq{ChatId: chat.Id, Type: "sticker"}); codeOf(err) != "invalid_argument" {
		t.Fatalf("sticker without text: %v", err)
	}
	if _, err := eng.PostMessage(ctx, "usr_a", &types.PostMessageReq{ChatId: chat.Id, Type: "sticker", Text: "😂", AttachmentRef: "att_1"}); codeOf(err) != "invalid_argument" {
		t.Fatalf("sticker with ref: %v", err)
	}
}
