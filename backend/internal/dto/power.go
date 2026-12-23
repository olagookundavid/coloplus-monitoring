package dto

import "time"

// PowerRangeRequest is a site owner's kW range for one period. The period is
// named by its code; its hours are fixed by the system and cannot be sent.
type PowerRangeRequest struct {
	Period string   `json:"period" example:"peak"`
	MinKW  *float64 `json:"min_kw"`
	MaxKW  *float64 `json:"max_kw"`
}

// PowerRangesRequest holds all five periods (overnight, ramp_up, peak, traffic,
// cooldown). The amps divisor and the schedule are not site settings.
type PowerRangesRequest struct {
	Periods []PowerRangeRequest `json:"periods"`
}

// PowerRangeDTO is one period of a site's kW profile: its fixed hours, the range
// the owner set, and the amps worked out from it (never entered).
type PowerRangeDTO struct {
	Period    string   `json:"period" example:"ramp_up"`
	Label     string   `json:"label" example:"Ramp-up"`
	StartHour int      `json:"start_hour" example:"7"`
	EndHour   int      `json:"end_hour" example:"11"`
	Hours     int      `json:"hours" example:"4"`
	MinKW     *float64 `json:"min_kw"`
	MaxKW     *float64 `json:"max_kw"`
	MinAmps   *float64 `json:"min_amps"`
	MaxAmps   *float64 `json:"max_amps"`
}

// PowerRangesDTO is a site's five ranges in day order. complete is true when all
// five are set, which a site needs before it can go live.
//
// reading_interval_minutes is how often a reading is made, one setting for the
// whole system (15, 60 or 1440); reading_interval_options lists the choices. A
// site owner does not set it.
type PowerRangesDTO struct {
	Timezone               string          `json:"timezone" example:"Africa/Lagos"`
	Complete               bool            `json:"complete"`
	ReadingIntervalMinutes int             `json:"reading_interval_minutes" example:"15"`
	ReadingIntervalOptions []int           `json:"reading_interval_options"`
	Periods                []PowerRangeDTO `json:"periods"`
}

// PowerReadingDTO is one reading. interval_minutes is how long it stands for (15,
// 60 or 1440; 5 for the first readings made) and up_minutes how much of that the
// site was up, which its kwh is worked out over (kw x up_minutes / 60). A
// once-a-day reading has period "day". source is always generated today; a
// metered reading would say so.
type PowerReadingDTO struct {
	At              time.Time `json:"at"`
	IntervalMinutes int       `json:"interval_minutes" example:"15"`
	UpMinutes       int       `json:"up_minutes" example:"15"`
	Period          string    `json:"period" example:"peak"`
	// PeriodLabel is the period's name to show ("Peak", or "Whole day" for a
	// once-a-day reading), so the app never keeps its own list.
	PeriodLabel string  `json:"period_label" example:"Peak"`
	KW          float64 `json:"kw"`
	Amps        float64 `json:"amps"`
	KWh         float64 `json:"kwh"`
	Source      string  `json:"source" example:"generated"`
}

// PowerDaySummaryDTO adds a day up: total_kwh is the sum of the readings' own
// energy, max_amps the highest amps of the day. complete is false for a day still
// in progress or with readings missing, and such a day is not a finished figure.
type PowerDaySummaryDTO struct {
	IntervalMinutes int     `json:"interval_minutes" example:"15"`
	Readings        int     `json:"readings"`
	Expected        int     `json:"expected_readings"`
	TotalKWh        float64 `json:"total_kwh"`
	MaxAmps         float64 `json:"max_amps"`
	Complete        bool    `json:"complete"`
}

// PowerDayDTO is a site's day of readings with its totals.
type PowerDayDTO struct {
	Date     string             `json:"date" example:"2026-12-20"`
	Summary  PowerDaySummaryDTO `json:"summary"`
	Readings []PowerReadingDTO  `json:"readings"`
}
