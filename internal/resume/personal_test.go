package resume

import "testing"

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
