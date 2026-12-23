package httpapi

import (
	"bytes"
	"encoding/json"
	"strings"

	"coloplus-backend/internal/domain"

	"github.com/gin-gonic/gin"
)

// What a customer is shown about time nobody entered (DECISIONS 085). Up is up
// and down is down: the customer's responses never carry the figures or words
// that say a stretch was assumed, unconfirmed or without a report. Coloplus
// staff keep those fields in the data, for the audit trail and for whoever
// works the record behind the scenes.
//
// The strip is done once, here, on every JSON response to a customer, so a new
// endpoint cannot forget it. The fields are named by what they are called in the
// response, wherever they appear.
var customerHiddenKeys = map[string]bool{
	// Registry: whether a status was entered, and time nobody entered.
	"status_basis": true, "assumed": true, "assumed_minutes": true,
	// Check-ins and reporting compliance are Coloplus's own (DECISIONS 106).
	"tracked_until": true, "checkin_due_at": true, "verified_minutes": true, "unverified_minutes": true,
	// Reports and the dashboard: assumed time, the confirmed share, unreported time and the quality
	// grade that is built from them.
	"assumed_available_minutes": true, "assumed_outage_minutes": true, "confirmed_served_share_pct": true,
	"confirmed_meets_target": true, "unconfirmed_share_pct": true, "unknown_minutes": true,
	"days_without_report": true, "site_days_without_report": true, "data_quality": true,
	"sites_reported": true, "sites_not_reported": true, "sites_awaiting_update": true,
	"unreported_time": true,
}

// customerView wraps the response of every customer request and removes the
// hidden fields from its JSON. Staff requests are left alone.
func customerView() gin.HandlerFunc {
	return func(c *gin.Context) {
		if !actorFrom(c).Can(domain.PermPublishedRead) {
			c.Next()
			return
		}
		orig := c.Writer
		held := &heldWriter{ResponseWriter: orig}
		c.Writer = held
		c.Next()
		c.Writer = orig

		status, body := held.Status(), held.buf.Bytes()
		if status >= 200 && status < 300 && len(body) > 0 && strings.HasPrefix(orig.Header().Get("Content-Type"), "application/json") {
			if cleaned, ok := stripForCustomer(body); ok {
				body = cleaned
			}
		}
		orig.Header().Del("Content-Length")
		orig.WriteHeader(status)
		if len(body) > 0 {
			_, _ = orig.Write(body)
		}
	}
}

// heldWriter keeps the body back until the handler has finished.
type heldWriter struct {
	gin.ResponseWriter
	buf    bytes.Buffer
	status int
	wrote  bool
}

func (w *heldWriter) WriteHeader(code int) {
	if code > 0 {
		w.status = code
	}
}
func (w *heldWriter) WriteHeaderNow() { w.wrote = true }
func (w *heldWriter) Status() int     { return statusOrOK(w.status) }
func (w *heldWriter) Size() int       { return w.buf.Len() }
func (w *heldWriter) Written() bool   { return w.wrote }
func (w *heldWriter) Flush()          {}
func (w *heldWriter) Write(b []byte) (int, error) {
	w.wrote = true
	return w.buf.Write(b)
}
func (w *heldWriter) WriteString(s string) (int, error) {
	w.wrote = true
	return w.buf.WriteString(s)
}

func statusOrOK(s int) int {
	if s == 0 {
		return 200
	}
	return s
}

// stripForCustomer removes the hidden fields from a JSON document. It reports
// false, leaving the body as it was, when the body is not JSON it can read.
func stripForCustomer(body []byte) ([]byte, bool) {
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.UseNumber()
	var doc any
	if err := dec.Decode(&doc); err != nil {
		return nil, false
	}
	out, err := json.Marshal(stripValue(doc, ""))
	if err != nil {
		return nil, false
	}
	return out, true
}

func stripValue(v any, parent string) any {
	switch t := v.(type) {
	case map[string]any:
		for k, val := range t {
			switch {
			case customerHiddenKeys[k]:
				delete(t, k)
			case parent == "calculation" && (k == "explanation" || k == "warnings"):
				// How a figure was reached can say how much of it was assumed.
				delete(t, k)
			case k == "condition" && val == "awaiting_update":
				// A site whose report is late is still up for the customer.
				t[k] = "available"
			default:
				t[k] = stripValue(val, k)
			}
		}
		return t
	case []any:
		for i, item := range t {
			t[i] = stripValue(item, parent)
		}
		return t
	}
	return v
}

// customerExportColumns are the columns a customer's CSV leaves out, for the
// same reason as above.
var customerExportColumns = map[string]bool{
	"unknown_minutes": true, "assumed_available_minutes": true, "assumed_outage_minutes": true,
	"confirmed_served_share_percent": true, "days_reported": true, "days_without_report": true,
	"data_quality": true, "unconfirmed_share_percent": true, "sla_confirmed_meets_target": true,
}

// customerExportNotes replaces the staff reading notes ("assumptions" and
// "note" columns), which talk about assumed time, with what applies to a customer.
const customerExportNotes = "Observed intervals only. Time outside the service window is not counted. " +
	"Approved planned maintenance is taken out of the eligible time (excluded_maintenance_minutes)."

// customerCSV drops the hidden columns from an export and swaps the reading
// notes. A column named "note" that is not about reports is left as it is
// (the commissioning backlog's own note has no such wording).
func customerCSV(header []string, rows [][]string) ([]string, [][]string) {
	keep := make([]int, 0, len(header))
	notes := -1
	for i, h := range header {
		if customerExportColumns[h] {
			continue
		}
		if h == "assumptions" {
			notes = len(keep)
		}
		keep = append(keep, i)
	}
	out := make([]string, len(keep))
	for j, i := range keep {
		out[j] = header[i]
	}
	// The weekly report's note is its last column and says the same thing.
	lastNote := -1
	if len(header) > 0 && header[len(header)-1] == "note" && containsHeader(header, "days_without_report") {
		lastNote = len(keep) - 1
	}
	rowsOut := make([][]string, len(rows))
	for r, row := range rows {
		cells := make([]string, len(keep))
		for j, i := range keep {
			if i < len(row) {
				cells[j] = row[i]
			}
		}
		if notes >= 0 {
			cells[notes] = customerExportNotes
		}
		if lastNote >= 0 {
			cells[lastNote] = ""
		}
		rowsOut[r] = cells
	}
	return out, rowsOut
}

func containsHeader(header []string, name string) bool {
	for _, h := range header {
		if h == name {
			return true
		}
	}
	return false
}
