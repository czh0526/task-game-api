package resume

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"image"
	"image/png"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"taskgame/internal/model"
	"taskgame/internal/store/sqlite"
)

func TestCanonicalMatchesDocumentedLayout(t *testing.T) {
	got := Canonical(SignBody{
		EntryID:        "rsm_abc",
		WorkerUserID:   "usr_w",
		Role:           "clean",
		EmployerUserID: "usr_e",
		EmployerName:   "Li",
		Start:          "2024-01",
		End:            "2024-06",
		Description:    "weekly",
		SignerUserID:   "usr_e",
	})
	want := "taskgame.resume.v1\n" +
		"entry_id\n7\nrsm_abc\n" +
		"worker_user_id\n5\nusr_w\n" +
		"role\n5\nclean\n" +
		"employer_user_id\n5\nusr_e\n" +
		"employer_name\n2\nLi\n" +
		"start\n7\n2024-01\n" +
		"end\n7\n2024-06\n" +
		"description\n6\nweekly\n" +
		"signer_user_id\n5\nusr_e\n"
	if got != want {
		t.Fatalf("canonical mismatch\n got %q\nwant %q", got, want)
	}
}

func TestSignVerifyAndEditClearsValidity(t *testing.T) {
	ctx := context.Background()
	st, err := sqlite.Open("file:"+filepath.Join(t.TempDir(), "resume.db")+"?mode=rwc", 1000)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })

	svc := New(st)
	svc.now = func() time.Time { return time.Date(2026, 11, 30, 2, 0, 0, 0, time.UTC) }

	const worker = "usr_worker"
	const employer = "usr_boss"
	if _, err := st.Users().Ensure(ctx, employer, svc.now()); err != nil {
		t.Fatal(err)
	}
	if err := st.Users().SetNickname(ctx, employer, "李阿姨"); err != nil {
		t.Fatal(err)
	}
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	pubB64 := base64.StdEncoding.EncodeToString(pub)
	if _, err := svc.RegisterSigningKey(ctx, employer, AlgEd25519, pubB64); err != nil {
		t.Fatal(err)
	}

	entry, err := svc.CreateEntry(ctx, worker, EntryInput{
		Role:           "日常保洁",
		EmployerName:   "李家",
		EmployerUserID: employer,
		Start:          "2024-01",
		End:            "2024-06",
		Description:    "每周两次上门保洁",
	})
	if err != nil {
		t.Fatal(err)
	}
	if entry.Status != StatusUnsigned || entry.Valid {
		t.Fatalf("new entry should be unsigned: %+v", entry.Status)
	}

	req, err := svc.RequestVerification(ctx, worker, entry.ID, employer)
	if err != nil {
		t.Fatal(err)
	}
	if req.Status != ReqPending || !req.ContentMatches {
		t.Fatalf("request %+v matches=%v", req.Status, req.ContentMatches)
	}
	sig := ed25519.Sign(priv, []byte(req.Payload))
	signed, err := svc.Sign(ctx, employer, req.ID, base64.StdEncoding.EncodeToString(sig))
	if err != nil {
		t.Fatal(err)
	}
	if !signed.Valid || signed.Status != StatusVerified {
		t.Fatalf("signed status %s valid %v", signed.Status, signed.Valid)
	}
	if signed.SignerUserID != employer || signed.SignerNickname != "李阿姨" || signed.SignerPublicKey != pubB64 {
		t.Fatalf("signer id=%s nick=%s key changed", signed.SignerUserID, signed.SignerNickname)
	}
	again, err := svc.Verify(ctx, worker, entry.ID)
	if err != nil || !again.Valid {
		t.Fatalf("verify %+v %v", again.Valid, err)
	}

	// A leftover signature must not stay valid if the description changes,
	// even when the stored signature columns are not cleared.
	tampered := signed.ResumeEntry
	tampered.Description = "改成每天上门"
	if status, ok := Assess(tampered); status != StatusInvalid || ok {
		t.Fatalf("stale signature assessed %s %v", status, ok)
	}
	rewritten := tampered
	rewritten.SignedPayload = Canonical(BodyFromEntry(rewritten))
	if status, ok := Assess(rewritten); status != StatusInvalid || ok {
		t.Fatalf("rewritten payload with old signature assessed %s %v", status, ok)
	}

	edited, err := svc.UpdateEntry(ctx, worker, entry.ID, EntryInput{
		Start:       "2024-01",
		End:         "2024-06",
		Description: "改成每天上门",
	})
	if err != nil {
		t.Fatal(err)
	}
	if edited.Signature == "" || edited.SignedPayload == "" {
		t.Fatal("editing a work entry should leave the stored signature in place")
	}
}

func TestSignRejectsStaleRequestAndWrongKey(t *testing.T) {
	ctx := context.Background()
	st, err := sqlite.Open("file:"+filepath.Join(t.TempDir(), "resume.db")+"?mode=rwc", 1000)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	svc := New(st)
	const worker = "usr_worker"
	const employer = "usr_boss"
	if _, err := st.Users().Ensure(ctx, employer, time.Now()); err != nil {
		t.Fatal(err)
	}
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.RegisterSigningKey(ctx, employer, AlgEd25519, base64.StdEncoding.EncodeToString(pub)); err != nil {
		t.Fatal(err)
	}
	entry, err := svc.CreateEntry(ctx, worker, EntryInput{
		Role: "钟点工", EmployerName: "王家", EmployerUserID: employer, Start: "2023-03", Description: "做饭",
	})
	if err != nil {
		t.Fatal(err)
	}
	req, err := svc.RequestVerification(ctx, worker, entry.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	otherPub, _, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	bad := ed25519.Sign(priv, []byte(req.Payload))
	if _, err := svc.RegisterSigningKey(ctx, employer, AlgEd25519, base64.StdEncoding.EncodeToString(otherPub)); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Sign(ctx, employer, req.ID, base64.StdEncoding.EncodeToString(bad)); err == nil {
		t.Fatal("signature under the previous key must be rejected")
	}
	if _, err := svc.RegisterSigningKey(ctx, employer, AlgEd25519, base64.StdEncoding.EncodeToString(pub)); err != nil {
		t.Fatal(err)
	}
	// Change the row without going through UpdateEntry, which cancels pending
	// requests. A still-pending request must not accept the old signature.
	current, err := st.Users().GetResumeEntry(ctx, worker, entry.ID)
	if err != nil {
		t.Fatal(err)
	}
	current.Description = "做饭加收纳"
	current.UpdatedAt = time.Now().UTC()
	if err := st.Users().UpdateResumeContent(ctx, current); err != nil {
		t.Fatal(err)
	}
	good := ed25519.Sign(priv, []byte(req.Payload))
	if _, err := svc.Sign(ctx, employer, req.ID, base64.StdEncoding.EncodeToString(good)); err == nil {
		t.Fatal("sign after an edit must fail")
	}
	stored, err := st.Users().GetResumeRequest(ctx, req.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stored.Status != ReqStale {
		t.Fatalf("request status %s, want stale", stored.Status)
	}
	view, err := svc.Verify(ctx, worker, entry.ID)
	if err != nil || view.Valid || view.Signature != "" {
		t.Fatalf("unsigned after failed sign: valid=%v sig=%q err=%v", view.Valid, view.Signature, err)
	}
}

func TestSameContentKeepsSignature(t *testing.T) {
	ctx := context.Background()
	st, err := sqlite.Open("file:"+filepath.Join(t.TempDir(), "resume.db")+"?mode=rwc", 1000)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	svc := New(st)
	const worker = "usr_worker"
	const employer = "usr_boss"
	if _, err := st.Users().Ensure(ctx, employer, time.Now()); err != nil {
		t.Fatal(err)
	}
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.RegisterSigningKey(ctx, employer, AlgEd25519, base64.StdEncoding.EncodeToString(pub)); err != nil {
		t.Fatal(err)
	}
	in := EntryInput{Role: "月嫂", EmployerName: "赵家", EmployerUserID: employer, Start: "2022-08", End: "2023-02", Description: "住家"}
	entry, err := svc.CreateEntry(ctx, worker, in)
	if err != nil {
		t.Fatal(err)
	}
	req, err := svc.RequestVerification(ctx, worker, entry.ID, employer)
	if err != nil {
		t.Fatal(err)
	}
	sig := base64.StdEncoding.EncodeToString(ed25519.Sign(priv, []byte(req.Payload)))
	signed, err := svc.Sign(ctx, employer, req.ID, sig)
	if err != nil {
		t.Fatal(err)
	}
	kept, err := svc.UpdateEntry(ctx, worker, entry.ID, in)
	if err != nil {
		t.Fatal(err)
	}
	if !kept.Valid || kept.Signature != signed.Signature {
		t.Fatal("saving the same content should keep the signature")
	}
}

func TestNewAccountKeyLeavesOldSignatureValid(t *testing.T) {
	ctx := context.Background()
	st, err := sqlite.Open("file:"+filepath.Join(t.TempDir(), "resume.db")+"?mode=rwc", 1000)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	svc := New(st)
	const worker = "usr_worker"
	const employer = "usr_boss"
	if _, err := st.Users().Ensure(ctx, employer, time.Now()); err != nil {
		t.Fatal(err)
	}
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	pubB64 := base64.StdEncoding.EncodeToString(pub)
	if _, err := svc.RegisterSigningKey(ctx, employer, AlgEd25519, pubB64); err != nil {
		t.Fatal(err)
	}
	entry, err := svc.CreateEntry(ctx, worker, EntryInput{
		Role: "保洁", EmployerName: "李家", EmployerUserID: employer, Start: "2024-01", Description: "每周上门",
	})
	if err != nil {
		t.Fatal(err)
	}
	req, err := svc.RequestVerification(ctx, worker, entry.ID, employer)
	if err != nil {
		t.Fatal(err)
	}
	sig := base64.StdEncoding.EncodeToString(ed25519.Sign(priv, []byte(req.Payload)))
	signed, err := svc.Sign(ctx, employer, req.ID, sig)
	if err != nil {
		t.Fatal(err)
	}
	if signed.SignerPublicKey != pubB64 {
		t.Fatalf("snapshot key = %s", signed.SignerPublicKey)
	}

	next, _, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.RegisterSigningKey(ctx, employer, AlgEd25519, base64.StdEncoding.EncodeToString(next)); err != nil {
		t.Fatal(err)
	}
	again, err := svc.Verify(ctx, worker, entry.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !again.Valid || again.SignerPublicKey != pubB64 || again.Signature != sig {
		t.Fatalf("old signature should still verify with its saved key: valid=%v key=%s", again.Valid, again.SignerPublicKey)
	}
	profile, err := svc.Profile(ctx, employer)
	if err != nil {
		t.Fatal(err)
	}
	if profile.SigningPublicKey == pubB64 {
		t.Fatal("account public key should be the newly registered key")
	}
}

func TestPersonalFieldsDoNotClearWorkSignature(t *testing.T) {
	ctx := context.Background()
	st, err := sqlite.Open("file:"+filepath.Join(t.TempDir(), "resume.db")+"?mode=rwc", 1000)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	svc := New(st)
	const worker = "usr_worker"
	const employer = "usr_boss"
	if _, err := st.Users().Ensure(ctx, employer, time.Now()); err != nil {
		t.Fatal(err)
	}
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.RegisterSigningKey(ctx, employer, AlgEd25519, base64.StdEncoding.EncodeToString(pub)); err != nil {
		t.Fatal(err)
	}
	entry, err := svc.CreateEntry(ctx, worker, EntryInput{
		Role: "保洁", EmployerName: "李家", EmployerUserID: employer, Start: "2024-02", Description: "上门",
	})
	if err != nil {
		t.Fatal(err)
	}
	req, err := svc.RequestVerification(ctx, worker, entry.ID, employer)
	if err != nil {
		t.Fatal(err)
	}
	sig := base64.StdEncoding.EncodeToString(ed25519.Sign(priv, []byte(req.Payload)))
	if _, err := svc.Sign(ctx, employer, req.ID, sig); err != nil {
		t.Fatal(err)
	}
	const idNumber = "110101199001011234"
	mine, err := svc.SetPersonal(ctx, worker, model.Personal{
		LegalName:    "王小宁",
		Gender:       "女",
		Age:          28,
		Hukou:        "北京市东城区",
		IDNumber:     idNumber,
		Contact:      "13800000000",
		Introduction: "做过住家保洁",
		Specialty:    "日常保洁、收纳",
		Extra:        "可周末上门",
	})
	if err != nil {
		t.Fatal(err)
	}
	if mine.Personal.IDNumber != idNumber || mine.Personal.Specialty != "日常保洁、收纳" {
		t.Fatalf("owner profile %+v", mine.Personal)
	}
	if len(mine.Entries) != 1 || !mine.Entries[0].Valid || mine.Entries[0].Signature != sig {
		t.Fatal("saving personal fields cleared the work signature")
	}
	public, err := svc.Profile(ctx, worker)
	if err != nil {
		t.Fatal(err)
	}
	if public.Personal.IDNumber != "110101********1234" {
		t.Fatalf("public id %q", public.Personal.IDNumber)
	}
	if public.Personal.Contact != "13800000000" || public.Personal.LegalName != "王小宁" {
		t.Fatalf("public personal %+v", public.Personal)
	}
}

func TestGalleryPhotosDoNotClearSignature(t *testing.T) {
	ctx := context.Background()
	st, err := sqlite.Open("file:"+filepath.Join(t.TempDir(), "resume.db")+"?mode=rwc", 1000)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	svc := New(st)
	const worker = "usr_worker"
	const employer = "usr_boss"
	if _, err := st.Users().Ensure(ctx, employer, time.Now()); err != nil {
		t.Fatal(err)
	}
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.RegisterSigningKey(ctx, employer, AlgEd25519, base64.StdEncoding.EncodeToString(pub)); err != nil {
		t.Fatal(err)
	}
	entry, err := svc.CreateEntry(ctx, worker, EntryInput{
		Role: "保洁", EmployerName: "李家", EmployerUserID: employer, Start: "2024-04", Description: "上门",
	})
	if err != nil {
		t.Fatal(err)
	}
	req, err := svc.RequestVerification(ctx, worker, entry.ID, employer)
	if err != nil {
		t.Fatal(err)
	}
	sig := base64.StdEncoding.EncodeToString(ed25519.Sign(priv, []byte(req.Payload)))
	if _, err := svc.Sign(ctx, employer, req.ID, sig); err != nil {
		t.Fatal(err)
	}
	pngBytes := tinyPNG(t)
	first, err := svc.AddPhoto(ctx, worker, pngBytes)
	if err != nil {
		t.Fatal(err)
	}
	second, err := svc.AddPhoto(ctx, worker, pngBytes)
	if err != nil {
		t.Fatal(err)
	}
	reordered, err := svc.ReorderPhotos(ctx, worker, []string{second.ID, first.ID})
	if err != nil || len(reordered) != 2 || reordered[0].ID != second.ID {
		t.Fatalf("reorder %+v %v", reordered, err)
	}
	jpeg, err := svc.PhotoJPEG(ctx, worker, first.ID)
	if err != nil || len(jpeg) < 10 || jpeg[0] != 0xff {
		t.Fatalf("photo bytes %d %v", len(jpeg), err)
	}
	profile, err := svc.Profile(ctx, worker)
	if err != nil || len(profile.Photos) != 2 || len(profile.Entries) != 1 || !profile.Entries[0].Valid {
		t.Fatalf("profile photos=%d valid=%v err=%v", len(profile.Photos), profile.Entries[0].Valid, err)
	}
	if err := svc.DeletePhoto(ctx, worker, first.ID); err != nil {
		t.Fatal(err)
	}
	again, err := svc.Verify(ctx, worker, entry.ID)
	if err != nil || !again.Valid || again.Signature != sig {
		t.Fatal("deleting a photo cleared the work signature")
	}
}

func TestPhotoLimits(t *testing.T) {
	ctx := context.Background()
	st, err := sqlite.Open("file:"+filepath.Join(t.TempDir(), "resume.db")+"?mode=rwc", 1000)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	svc := New(st)
	pngBytes := tinyPNG(t)
	for i := 0; i < MaxPhotos; i++ {
		if _, err := svc.AddPhoto(ctx, "usr_worker", pngBytes); err != nil {
			t.Fatalf("photo %d: %v", i, err)
		}
	}
	if _, err := svc.AddPhoto(ctx, "usr_worker", pngBytes); err == nil || !strings.Contains(err.Error(), "最多 5 张") {
		t.Fatalf("sixth photo err = %v", err)
	}
	over := make([]byte, (1<<20)+1)
	if _, err := svc.AddPhoto(ctx, "usr_other", over); err == nil || !strings.Contains(err.Error(), "单张照片不能超过 1MB") {
		t.Fatalf("oversize err = %v", err)
	}
	empty, err := svc.MyProfile(ctx, "usr_other")
	if err != nil {
		t.Fatal(err)
	}
	if len(empty.Photos) != 0 {
		t.Fatalf("empty gallery len %d", len(empty.Photos))
	}
}

func TestEmployerConfirmationPhone(t *testing.T) {
	ctx := context.Background()
	st, err := sqlite.Open("file:"+filepath.Join(t.TempDir(), "resume.db")+"?mode=rwc", 1000)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	svc := New(st)
	worker := "usr_worker"
	if _, err := svc.CreateEntry(ctx, worker, EntryInput{Start: "2024-01", EmployerWilling: true}); err == nil {
		t.Fatal("willing without a phone should fail")
	}
	entry, err := svc.CreateEntry(ctx, worker, EntryInput{
		Start: "2024-01", Description: "日常保洁", EmployerWilling: true, EmployerPhone: "13800138000",
	})
	if err != nil || !entry.EmployerWilling || entry.EmployerPhone != "13800138000" {
		t.Fatalf("mobile %+v err %v", entry.EmployerPhone, err)
	}
	land, err := svc.CreateEntry(ctx, worker, EntryInput{
		Start: "2023-01", End: "2023-12", EmployerWilling: true, EmployerPhone: "010-12345678",
	})
	if err != nil || land.EmployerPhone != "010-12345678" {
		t.Fatalf("landline %+v err %v", land.EmployerPhone, err)
	}
	cleared, err := svc.UpdateEntry(ctx, worker, entry.ID, EntryInput{Start: "2024-01", Description: "日常保洁"})
	if err != nil || cleared.EmployerWilling || cleared.EmployerPhone != "" {
		t.Fatalf("unwilling should clear the phone: willing=%v phone=%q err=%v", cleared.EmployerWilling, cleared.EmployerPhone, err)
	}
}

func tinyPNG(t *testing.T) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 4, 2))
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}
