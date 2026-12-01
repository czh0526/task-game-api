// Package resume is the v0.1 housekeeping work-resume and employer signature flow.
//
// Signature scheme:
//   - Algorithm: Ed25519 (RFC 8032). Signatures are 64 bytes, public keys 32 bytes,
//     both stored as standard base64.
//   - The private key is generated in the employer's browser when that browser
//     has none for the account, and it never leaves the browser. The server
//     stores only the public key. It never signs as the employer.
//   - Each signed entry stores the public key that produced that signature.
//     Verification uses that snapshot. A later key on the account does not
//     replace it and does not make the old signature invalid.
//   - The signed message is Canonical(body), UTF-8, version taskgame.resume.v1.
//     Each field is name, decimal byte length, raw bytes, separated by newlines.
//     Field order: entry_id, worker_user_id, role, employer_user_id, employer_name,
//     start, end, description, signer_user_id.
//   - Verification recomputes Canonical from the current entry. A content edit
//     clears the stored signature. A leftover signature over different bytes
//     does not verify.
package resume

import (
	"crypto/ed25519"
	"encoding/base64"
	"strconv"
	"strings"

	"taskgame/internal/model"
)

const (
	AlgEd25519 = "Ed25519"
	canonHead  = "taskgame.resume.v1\n"

	StatusUnsigned = "unsigned"
	StatusVerified = "verified"
	StatusInvalid  = "invalid"

	ReqPending   = "pending"
	ReqSigned    = "signed"
	ReqDeclined  = "declined"
	ReqCancelled = "cancelled"
	ReqStale     = "stale"
)

// SignBody is the exact content an employer signs.
type SignBody struct {
	EntryID        string
	WorkerUserID   string
	Role           string
	EmployerUserID string
	EmployerName   string
	Start          string
	End            string
	Description    string
	SignerUserID   string
}

// Canonical is the UTF-8 message that Ed25519 signs. Lengths are byte lengths.
func Canonical(b SignBody) string {
	var buf strings.Builder
	buf.WriteString(canonHead)
	writeField(&buf, "entry_id", b.EntryID)
	writeField(&buf, "worker_user_id", b.WorkerUserID)
	writeField(&buf, "role", b.Role)
	writeField(&buf, "employer_user_id", b.EmployerUserID)
	writeField(&buf, "employer_name", b.EmployerName)
	writeField(&buf, "start", b.Start)
	writeField(&buf, "end", b.End)
	writeField(&buf, "description", b.Description)
	writeField(&buf, "signer_user_id", b.SignerUserID)
	return buf.String()
}

func writeField(buf *strings.Builder, name, value string) {
	buf.WriteString(name)
	buf.WriteByte('\n')
	buf.WriteString(strconv.Itoa(len([]byte(value))))
	buf.WriteByte('\n')
	buf.WriteString(value)
	buf.WriteByte('\n')
}

// BodyFromEntry builds the signed content from a stored row.
// SignerUserID is whatever is currently stored (empty before a signature).
func BodyFromEntry(e model.ResumeEntry) SignBody {
	return SignBody{
		EntryID:        e.ID,
		WorkerUserID:   e.UserID,
		Role:           e.Role,
		EmployerUserID: e.EmployerUserID,
		EmployerName:   e.EmployerName,
		Start:          e.StartYM,
		End:            e.EndYM,
		Description:    e.Description,
		SignerUserID:   e.SignerUserID,
	}
}

// RequestBody is the payload a former employer is asked to sign.
// The signer is the employer account, even though the entry is not signed yet.
func RequestBody(e model.ResumeEntry, signerUserID string) SignBody {
	b := BodyFromEntry(e)
	b.SignerUserID = signerUserID
	return b
}

// VerifySignature reports whether sigB64 is an Ed25519 signature of payload
// under the standard-base64 raw public key.
func VerifySignature(publicKeyB64, payload, sigB64 string) bool {
	pub, err := base64.StdEncoding.DecodeString(publicKeyB64)
	if err != nil || len(pub) != ed25519.PublicKeySize {
		return false
	}
	sig, err := base64.StdEncoding.DecodeString(sigB64)
	if err != nil || len(sig) != ed25519.SignatureSize {
		return false
	}
	return ed25519.Verify(ed25519.PublicKey(pub), []byte(payload), sig)
}

// Assess checks the stored signature against the entry's current content.
func Assess(e model.ResumeEntry) (status string, valid bool) {
	if e.Signature == "" {
		return StatusUnsigned, false
	}
	payload := Canonical(BodyFromEntry(e))
	if e.SignatureAlg != AlgEd25519 || payload != e.SignedPayload || !VerifySignature(e.SignerPublicKey, payload, e.Signature) {
		return StatusInvalid, false
	}
	return StatusVerified, true
}

// ValidPublicKey reports whether raw is a standard-base64 Ed25519 public key.
func ValidPublicKey(alg, publicKeyB64 string) bool {
	if alg != AlgEd25519 {
		return false
	}
	pub, err := base64.StdEncoding.DecodeString(publicKeyB64)
	return err == nil && len(pub) == ed25519.PublicKeySize
}
