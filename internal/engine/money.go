package engine

import (
	"context"
	"time"

	"taskgame/internal/biz"
	"taskgame/internal/id"
	"taskgame/internal/model"
	"taskgame/internal/store"
)

// payout is one executor's share of a release.
type payout struct {
	UserID string
	Amount int64
}

// creditEscrow credits a user and records the matching escrow entry.
func (e *Engine) creditEscrow(ctx context.Context, r store.Repos, acc *model.EscrowAccount, toUser string, amount int64, entryType string, now time.Time) (model.EscrowEntry, error) {
	if amount <= 0 {
		return model.EscrowEntry{}, nil
	}
	if _, err := r.Users().Ensure(ctx, toUser, now); err != nil {
		return model.EscrowEntry{}, err
	}
	if err := r.Users().AddBalance(ctx, toUser, amount); err != nil {
		return model.EscrowEntry{}, err
	}
	ent := model.EscrowEntry{
		ID: id.New("ent_"), EscrowID: acc.ID, Type: entryType,
		Amount: amount, ToUserID: toUser, CreatedAt: now,
	}
	if err := r.Escrow().InsertEntry(ctx, ent); err != nil {
		return model.EscrowEntry{}, err
	}
	acc.Held -= amount
	return ent, nil
}

// unfreeze releases a frozen escrow amount without moving it to a user yet.
func (e *Engine) unfreeze(ctx context.Context, r store.Repos, acc *model.EscrowAccount, amount int64, now time.Time) (model.EscrowEntry, error) {
	if amount <= 0 {
		return model.EscrowEntry{}, nil
	}
	if acc.Frozen < amount {
		return model.EscrowEntry{}, biz.Conflict("frozen amount is below the unfreeze")
	}
	ent := model.EscrowEntry{
		ID: id.New("ent_"), EscrowID: acc.ID, Type: model.EscrowUnfreeze, Amount: amount, CreatedAt: now,
	}
	if err := r.Escrow().InsertEntry(ctx, ent); err != nil {
		return model.EscrowEntry{}, err
	}
	acc.Frozen -= amount
	return ent, nil
}
