package resume

import (
	"regexp"
	"strings"

	"taskgame/internal/biz"
	"taskgame/internal/model"
)

const (
	maxLegalNameRunes = 40
	maxPlaceRunes     = 80
	maxContactRunes   = 80
	maxIntroRunes     = 2000
	maxSpecialtyRunes = 2000
	maxExtraRunes     = 2000
	maxAge            = 120
)

var (
	id15 = regexp.MustCompile(`^[0-9]{15}$`)
	id18 = regexp.MustCompile(`^[0-9]{17}[0-9X]$`)
)

// MaskIDNumber hides the middle of an ID number for public responses.
// An 18-character value keeps the first 6 and last 4 characters. Shorter
// values keep the first and last character. The stored value is unchanged.
func MaskIDNumber(raw string) string {
	value := strings.TrimSpace(raw)
	if value == "" {
		return ""
	}
	chars := []rune(value)
	n := len(chars)
	if n == 1 {
		return "*"
	}
	if n == 2 {
		return string(chars[:1]) + "*"
	}
	head, tail := 1, 1
	if n >= 15 {
		head, tail = 6, 4
	}
	if head+tail >= n {
		head, tail = 1, 1
	}
	return string(chars[:head]) + strings.Repeat("*", n-head-tail) + string(chars[n-tail:])
}

func normalizePersonal(in model.Personal) (model.Personal, error) {
	name, err := normalizeText(in.LegalName, maxLegalNameRunes, true)
	if err != nil {
		return model.Personal{}, biz.Invalid("legal name must be at most 40 characters")
	}
	gender := strings.TrimSpace(in.Gender)
	if gender != "" && gender != "男" && gender != "女" {
		return model.Personal{}, biz.Invalid("gender must be 男, 女, or empty")
	}
	if in.Age < 0 || in.Age > maxAge {
		return model.Personal{}, biz.Invalid("age must be from 1 to 120, or 0 when unset")
	}
	hukou, err := normalizeText(in.Hukou, maxPlaceRunes, true)
	if err != nil {
		return model.Personal{}, biz.Invalid("hukou must be at most 80 characters")
	}
	idNumber, err := normalizeIDNumber(in.IDNumber)
	if err != nil {
		return model.Personal{}, err
	}
	contact, err := normalizeText(in.Contact, maxContactRunes, true)
	if err != nil {
		return model.Personal{}, biz.Invalid("contact must be at most 80 characters")
	}
	intro, err := normalizeText(in.Introduction, maxIntroRunes, true)
	if err != nil {
		return model.Personal{}, biz.Invalid("introduction must be at most 2000 characters")
	}
	specialty, err := normalizeText(in.Specialty, maxSpecialtyRunes, true)
	if err != nil {
		return model.Personal{}, biz.Invalid("specialty must be at most 2000 characters")
	}
	extra, err := normalizeText(in.Extra, maxExtraRunes, true)
	if err != nil {
		return model.Personal{}, biz.Invalid("extra note must be at most 2000 characters")
	}
	return model.Personal{
		LegalName:    name,
		Gender:       gender,
		Age:          in.Age,
		Hukou:        hukou,
		IDNumber:     idNumber,
		Contact:      contact,
		Introduction: intro,
		Specialty:    specialty,
		Extra:        extra,
	}, nil
}

func normalizeIDNumber(raw string) (string, error) {
	value := strings.ToUpper(strings.TrimSpace(raw))
	if value == "" {
		return "", nil
	}
	if id15.MatchString(value) || id18.MatchString(value) {
		return value, nil
	}
	return "", biz.Invalid("id number must be 15 digits or 18 digits")
}
