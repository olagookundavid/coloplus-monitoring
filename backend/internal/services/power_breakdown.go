package services

import (
	"context"
	"fmt"
	"math"
	"time"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
)

// maxPowerBreakdownReadings is a safety net: a report should never fetch
// this many rows (worst case, a calendar-month grouping over 731 days at a
// 15-minute system interval is around 70,000).
const maxPowerBreakdownReadings = 100_000

// PowerBreakdownInput is a report request: a local date range (both days
// included, never in the future) and the grouping to show it in. Every
// empty means "pick the finest grouping that fits the range."
type PowerBreakdownInput struct {
	From, To time.Time
	Every    string
}

// PowerBreakdownLine is one bucket of the report, or its total across every
// bucket, covering [From, To) local time. Pointer fields are nil when the
// bucket has no readings counted at all: a gap, never a zero.
type PowerBreakdownLine struct {
	From, To         time.Time
	KWh              *float64
	AvgKW, MaxKW     *float64
	AvgAmps, MaxAmps *float64
	UpMinutes        int
	Readings         int
	ExpectedReadings int
	LeftOutReadings  int
	Complete         bool
}

// PowerBreakdownOptionView is one of the five groupings, with whether it is
// greyed out for the system's current reading interval.
type PowerBreakdownOptionView struct {
	domain.BreakdownOption
	Available bool
}

// PowerBreakdownView is a site's report: its lines and their total.
type PowerBreakdownView struct {
	Site     domain.Site
	From, To time.Time
	Every    string
	Interval time.Duration
	Options  []PowerBreakdownOptionView
	Lines    []PowerBreakdownLine
	Total    PowerBreakdownLine
}

// PowerBreakdownExport is the same report, built for the CSV export (needs
// exports.create too; audited separately from the screen).
type PowerBreakdownExport struct {
	PowerBreakdownView
}

func breakdownOptionViews(readingInterval time.Duration) []PowerBreakdownOptionView {
	out := make([]PowerBreakdownOptionView, len(domain.BreakdownOptions))
	for i, o := range domain.BreakdownOptions {
		out[i] = PowerBreakdownOptionView{BreakdownOption: o, Available: domain.BreakdownAvailable(o.Every, readingInterval)}
	}
	return out
}

func readingIntervalPhrase(d time.Duration) string {
	if d >= 24*time.Hour {
		return "once a day"
	}
	return fmt.Sprintf("every %d minutes", int(d/time.Minute))
}

// buildPowerBreakdown does the work, with no permission check: shared by the
// screen and the CSV export, which each check their own access first.
func (s *RegistryService) buildPowerBreakdown(ctx context.Context, siteID string, in PowerBreakdownInput) (PowerBreakdownView, error) {
	site, err := s.sites.GetByID(ctx, siteID)
	if err != nil {
		return PowerBreakdownView{}, err
	}
	today := s.midnight(s.clock.Now())
	switch {
	case in.From.IsZero() || in.To.IsZero():
		return PowerBreakdownView{}, invalid("give the first and last day of the report")
	case in.To.Before(in.From):
		return PowerBreakdownView{}, invalid("the last day is before the first")
	case s.midnight(in.To).After(today):
		return PowerBreakdownView{}, invalid("the last day cannot be in the future")
	}
	interval := s.powerInterval()
	days := int(in.To.Sub(in.From).Hours()/24) + 1

	every := in.Every
	if every == "" {
		picked, ok := domain.PickBreakdownEvery(days, interval)
		if !ok {
			return PowerBreakdownView{}, invalid("that range is too long for any breakdown; shorten it")
		}
		every = picked
	} else if !domain.ValidBreakdownEvery(every) {
		return PowerBreakdownView{}, invalid("%q is not a breakdown", every)
	} else {
		opt, _ := domain.BreakdownOptionByCode(every)
		if !domain.BreakdownAvailable(every, interval) {
			return PowerBreakdownView{}, invalid("%s is finer than readings are made (%s); choose a coarser breakdown", opt.Label, readingIntervalPhrase(interval))
		}
		if days > opt.MaxDays {
			return PowerBreakdownView{}, invalid("%s covers at most %d days; shorten the range or choose a coarser breakdown", opt.Label, opt.MaxDays)
		}
	}

	rangeStart, _ := domain.DayBounds(in.From, s.loc)
	_, rangeEnd := domain.DayBounds(in.To, s.loc)

	readings, err := s.repo.PowerReadings(ctx, siteID, rangeStart, rangeEnd)
	if err != nil {
		return PowerBreakdownView{}, err
	}
	if len(readings) > maxPowerBreakdownReadings {
		return PowerBreakdownView{}, invalid("that is too many readings; pick a shorter range or a coarser breakdown")
	}
	events, err := s.repo.ActiveEvents(ctx, []string{siteID}, rangeStart)
	if err != nil {
		return PowerBreakdownView{}, err
	}
	now := s.clock.Now()
	readings = countedReadings(readings, events, now)

	fineness := domain.BreakdownFineness(every)
	byBucket := map[int64][]domain.PowerReading{}
	for _, r := range readings {
		start := domain.BreakdownBucketStart(r.At, every, s.loc).Unix()
		byBucket[start] = append(byBucket[start], r)
	}

	var lines []PowerBreakdownLine
	gridStart := domain.BreakdownBucketStart(rangeStart, every, s.loc)
	for b := gridStart; b.Before(rangeEnd); b = domain.BreakdownNextBucket(b, every, s.loc) {
		from, to := b, domain.BreakdownNextBucket(b, every, s.loc)
		if from.Before(rangeStart) {
			from = rangeStart
		}
		if to.After(rangeEnd) {
			to = rangeEnd
		}
		lines = append(lines, s.aggregatePowerLine(from, to, byBucket[b.Unix()], events, interval, fineness, now))
	}
	total := s.aggregatePowerLine(rangeStart, rangeEnd, readings, events, interval, fineness, now)

	return PowerBreakdownView{
		Site: site, From: in.From, To: in.To, Every: every, Interval: interval,
		Options: breakdownOptionViews(interval), Lines: lines, Total: total,
	}, nil
}

// aggregatePowerLine builds one line (or the total, covering the whole
// range): the same "expected" slot logic RegistryService.PowerDay already
// uses for a day, generalised to any [from, to). A reading made at a
// coarser interval than the breakdown's own fineness cannot be attributed to
// one bucket of it, so it is left out of the figures and counted apart.
func (s *RegistryService) aggregatePowerLine(from, to time.Time, readings []domain.PowerReading, events []domain.RegistryEvent, interval, fineness time.Duration, now time.Time) PowerBreakdownLine {
	line := PowerBreakdownLine{From: from, To: to}

	// A slot not over yet is not expected yet, unless it already has its reading
	// (as a site's first reading does): today's lines say how many are missing
	// so far, not how many are still to come.
	read := make(map[int64]bool, len(readings))
	for _, r := range readings {
		read[r.At.Unix()] = true
	}
	expected := 0
	for slot := from; slot.Before(to); slot = domain.NextSlot(slot, interval, s.loc) {
		slotEnd := domain.NextSlot(slot, interval, s.loc)
		if slotEnd.After(to) {
			slotEnd = to
		}
		if slotEnd.After(now) && !read[slot.Unix()] {
			break
		}
		upTo := slotEnd
		if upTo.After(now) {
			upTo = now
		}
		if slotUpMinutes(events, slot, upTo) > 0 {
			expected++
		}
	}
	line.ExpectedReadings = expected

	var kwhSum, upMinSum, ampsWeighted, maxKW, maxAmps float64
	haveFigures := false
	for _, r := range readings {
		if r.Interval > fineness {
			line.LeftOutReadings++
			continue
		}
		line.Readings++
		kwhSum += r.KWh
		upMinSum += float64(r.UpMinutes)
		ampsWeighted += r.Amps * float64(r.UpMinutes)
		if !haveFigures || r.KW > maxKW {
			maxKW = r.KW
		}
		if !haveFigures || r.Amps > maxAmps {
			maxAmps = r.Amps
		}
		haveFigures = true
	}
	line.UpMinutes = int(math.Round(upMinSum))

	if haveFigures {
		kwh := domain.RoundKWh(kwhSum)
		line.KWh = &kwh
		mk := domain.RoundKW(maxKW)
		line.MaxKW = &mk
		ma := domain.RoundKW(maxAmps)
		line.MaxAmps = &ma
		if upMinSum > 0 {
			avgKW := domain.RoundKW(kwhSum / (upMinSum / 60))
			line.AvgKW = &avgKW
			avgAmps := domain.RoundKW(ampsWeighted / upMinSum)
			line.AvgAmps = &avgAmps
		}
	}

	line.Complete = !to.After(now) && line.Readings == line.ExpectedReadings
	return line
}

// PowerBreakdown is a site's kW readings grouped into the chosen interval,
// with the current beside the energy on every line. For whoever holds
// registry.detail, the customer included (DECISIONS 087, 107).
func (s *RegistryService) PowerBreakdown(ctx context.Context, actor domain.Actor, siteID string, in PowerBreakdownInput) (PowerBreakdownView, error) {
	if !actor.Can(domain.PermRegistryRead) || !actor.Can(domain.PermRegistryDetail) {
		return PowerBreakdownView{}, apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(siteID) {
		return PowerBreakdownView{}, apperrors.ErrNotFound
	}
	return s.buildPowerBreakdown(ctx, siteID, in)
}

// PowerBreakdownCSV is the same report, for the CSV export: needs
// exports.create too, and is audited (DECISIONS 107).
func (s *RegistryService) PowerBreakdownCSV(ctx context.Context, actor domain.Actor, siteID string, in PowerBreakdownInput) (PowerBreakdownExport, error) {
	if !actor.Can(domain.PermExportsCreate) || !actor.Can(domain.PermRegistryRead) || !actor.Can(domain.PermRegistryDetail) {
		return PowerBreakdownExport{}, apperrors.ErrForbidden
	}
	if !actor.CanAccessSite(siteID) {
		return PowerBreakdownExport{}, apperrors.ErrNotFound
	}
	view, err := s.buildPowerBreakdown(ctx, siteID, in)
	if err != nil {
		return PowerBreakdownExport{}, err
	}
	err = s.tx.WithTx(ctx, func(ctx context.Context) error {
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "export.power_breakdown", EntityType: "export",
			EntityID: fmt.Sprintf("power_breakdown:%s:%s:%s:%s", siteID, dateString(in.From), dateString(in.To), view.Every),
			Metadata: map[string]any{
				"export": "power_breakdown", "site_id": siteID, "from": dateString(in.From), "to": dateString(in.To),
				"every": view.Every, "rows": len(view.Lines),
			},
		})
	})
	if err != nil {
		return PowerBreakdownExport{}, err
	}
	return PowerBreakdownExport{PowerBreakdownView: view}, nil
}
