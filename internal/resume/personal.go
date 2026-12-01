package resume

import (
	"regexp"
	"strconv"
	"strings"
	"time"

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
		Age:          0,
		Hukou:        hukou,
		IDNumber:     idNumber,
		Contact:      contact,
		Introduction: intro,
		Specialty:    specialty,
		Extra:        extra,
	}, nil
}

var shanghai = func() *time.Location {
	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		return time.FixedZone("CST", 8*60*60)
	}
	return loc
}()

// AgeFromID returns whole years as of now in Asia/Shanghai.
// 18-digit IDs use YYYYMMDD at characters 7–14. 15-digit IDs use YYMMDD at
// characters 7–12, with the year read as 19YY. Empty or unparseable values are 0.
func AgeFromID(idNumber string, now time.Time) int64 {
	birth, ok := birthFromID(idNumber)
	if !ok {
		return 0
	}
	today := now.In(shanghai)
	years := today.Year() - birth.Year()
	if today.Month() < birth.Month() || (today.Month() == birth.Month() && today.Day() < birth.Day()) {
		years--
	}
	if years < 0 {
		return 0
	}
	return int64(years)
}

func birthFromID(idNumber string) (time.Time, bool) {
	id := strings.ToUpper(strings.TrimSpace(idNumber))
	var year, month, day int
	var err error
	switch len(id) {
	case 18:
		year, err = strconv.Atoi(id[6:10])
		if err != nil {
			return time.Time{}, false
		}
		month, err = strconv.Atoi(id[10:12])
		if err != nil {
			return time.Time{}, false
		}
		day, err = strconv.Atoi(id[12:14])
	case 15:
		yy, yerr := strconv.Atoi(id[6:8])
		if yerr != nil {
			return time.Time{}, false
		}
		year = 1900 + yy
		month, err = strconv.Atoi(id[8:10])
		if err != nil {
			return time.Time{}, false
		}
		day, err = strconv.Atoi(id[10:12])
	default:
		return time.Time{}, false
	}
	if err != nil || month < 1 || month > 12 || day < 1 || day > 31 {
		return time.Time{}, false
	}
	birth := time.Date(year, time.Month(month), day, 0, 0, 0, 0, shanghai)
	if birth.Year() != year || int(birth.Month()) != month || birth.Day() != day {
		return time.Time{}, false
	}
	return birth, true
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
