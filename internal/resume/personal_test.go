package resume

import (
	"testing"
	"time"
)

func TestAgeFromID(t *testing.T) {
	now := time.Date(2026, 11, 30, 15, 0, 0, 0, time.UTC) // 2026-11-30 23:00 in Shanghai
	if got := AgeFromID("110101199001011234", now); got != 36 {
		t.Fatalf("18-digit age %d", got)
	}
	if got := AgeFromID("110101900101123", now); got != 36 {
		t.Fatalf("15-digit age %d", got)
	}
	if got := AgeFromID("110101199012011234", now); got != 35 {
		t.Fatalf("birthday not yet reached %d", got)
	}
	if got := AgeFromID("", now); got != 0 {
		t.Fatalf("empty %d", got)
	}
	if got := AgeFromID("110101199002301234", now); got != 0 {
		t.Fatalf("bad date %d", got)
	}
}

func TestMaskIDNumber(t *testing.T) {
	cases := []struct {
		in, want string
	}{
		{"", ""},
		{"  ", ""},
		{"1", "*"},
		{"12", "1*"},
		{"1234567", "1*****7"},
		{"110101199001011234", "110101********1234"},
		{"123456789012345", "123456*****2345"},
	}
	for _, tc := range cases {
		if got := MaskIDNumber(tc.in); got != tc.want {
			t.Fatalf("MaskIDNumber(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}
