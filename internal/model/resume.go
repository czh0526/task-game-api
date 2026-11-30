package model

import "time"

// Personal is the worker's own resume header. It is not covered by a
// former-employer's signature. Specialty is the 特长说明; the older
// skill_description column is only a fallback for rows saved before it.
type Personal struct {
	LegalName    string
	Gender       string
	Age          int64
	Hukou        string
	IDNumber     string
	Contact      string
	Introduction string
	Specialty    string
	Extra        string
}

// ProfileExtras is the housekeeping profile stored beside the user row.
// SigningAlg empty means the account has no public key yet.
type ProfileExtras struct {
	UserID string
	Personal
	SigningAlg       string
	SigningPublicKey string
}

// ResumeEntry is one work-history row owned by the worker (UserID).
// A non-empty Signature is meaningful only together with SignedPayload:
// verification recomputes the canonical form and rejects a mismatch.
type ResumeEntry struct {
	ID              string
	UserID          string
	Role            string
	EmployerName    string
	EmployerUserID  string
	StartYM         string
	EndYM           string
	Description     string
	Signature       string
	SignatureAlg    string
	SignerUserID    string
	SignerPublicKey string
	SignedPayload   string
	SignedAt        string
	CreatedAt       time.Time
	UpdatedAt       time.Time
}

// ResumeSignRequest asks a platform user (the former employer) to sign one entry.
type ResumeSignRequest struct {
	ID             string
	EntryID        string
	WorkerUserID   string
	EmployerUserID string
	Status         string
	Payload        string
	CreatedAt      time.Time
	UpdatedAt      time.Time
}
