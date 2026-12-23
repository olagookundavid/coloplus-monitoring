// Package ports holds the interfaces services depend on. Adapters implement
// them; nothing here imports an adapter, a driver or a vendor SDK.
package ports

import (
	"context"
	"time"

	"coloplus-backend/internal/domain"
)

// Clock is injected wherever the current time matters, so rules can be tested.
type Clock interface {
	Now() time.Time
}

// TxManager runs fn inside one database transaction. The context handed to fn
// carries the transaction, so repositories called with it join the same one.
type TxManager interface {
	WithTx(ctx context.Context, fn func(ctx context.Context) error) error
}

// AuditStore persists audit events. Insert joins a transaction carried by the
// context; InsertBatch is the bulk path used by the batcher.
type AuditStore interface {
	Insert(ctx context.Context, event domain.AuditEvent) error
	InsertBatch(ctx context.Context, events []domain.AuditEvent) error
	// Search returns events newest first, with the total that match.
	Search(ctx context.Context, f AuditFilter) (events []domain.AuditEvent, total int, err error)
}

// Directory turns ids into the words a person recognises (a user's name, a
// site's name, "INC-000012 · title"). Each call is one query for the whole
// batch; ids it does not know are simply missing from the answer.
type Directory interface {
	UserNames(ctx context.Context, ids []string) (map[string]string, error)
	SiteNames(ctx context.Context, ids []string) (map[string]string, error)
	// EntityLabels names records of one audit entity type; a type it cannot
	// name comes back empty.
	EntityLabels(ctx context.Context, entityType string, ids []string) (map[string]string, error)
}

// AuditFilter narrows an audit search. When AllSites is false only events
// that carry one of SiteIDs in their metadata are returned, so a reader
// scoped to some sites never sees the rest.
type AuditFilter struct {
	AllSites   bool
	SiteIDs    []string
	ActorID    string
	Action     string
	EntityType string
	EntityID   string
	From, To   *time.Time
	Limit      int
	Offset     int
}

// AuditQueue buffers audit events for batched writes. Add reports false when
// the event was not accepted.
type AuditQueue interface {
	Add(event domain.AuditEvent) bool
}

// WorkerPool runs background tasks (email sends, exports) off the request path.
type WorkerPool interface {
	Submit(task func()) error
}

// Pinger checks that a dependency is reachable.
type Pinger interface {
	Ping(ctx context.Context) error
}

// PasswordHasher hashes and checks passwords.
type PasswordHasher interface {
	Hash(password string) (string, error)
	Matches(hash, password string) bool
}

// TokenIssuer creates access tokens for signed-in users.
type TokenIssuer interface {
	Issue(userID string, ttl time.Duration) (token string, expiresAt time.Time, err error)
}

// TOTP generates and checks authenticator-app codes.
type TOTP interface {
	NewSecret() (string, error)
	Verify(secret, code string, now time.Time) bool
	URL(account, secret string) string
}

// SecretBox encrypts small secrets (such as TOTP seeds) for storage.
type SecretBox interface {
	Seal(plaintext string) (string, error)
	Open(sealed string) (string, error)
}

// RoleRepository reads and edits what each role holds (decision 087).
type RoleRepository interface {
	// Roles lists every role with its people count and permissions.
	Roles(ctx context.Context) ([]domain.RoleInfo, error)
	// Role returns one role; ErrNotFound when there is none. ForUpdate locks
	// its row inside the caller's transaction.
	Role(ctx context.Context, id string, forUpdate bool) (domain.RoleInfo, error)
	// Permissions is the catalogue: every permission and its description.
	Permissions(ctx context.Context) ([]domain.PermissionInfo, error)
	// SetPermissions replaces the role's permissions.
	SetPermissions(ctx context.Context, roleID string, permissions []string) error
	SetMFARequired(ctx context.Context, roleID string, required bool) error
	// CreateRole adds a role with no permissions; ErrConflict when the id is taken.
	CreateRole(ctx context.Context, id, name string) error
	// RenameRole changes a role's display name; ErrNotFound when there is none.
	RenameRole(ctx context.Context, id, name string) error
	// DeleteRole removes a role and what it holds; ErrNotFound when there is none.
	DeleteRole(ctx context.Context, id string) error
	// RolesExist reports whether every id is a role.
	RolesExist(ctx context.Context, ids []string) (bool, error)
	// UsersInRoles lists the active people holding one of the roles who can see
	// the site (all sites, or assigned to it).
	UsersInRoles(ctx context.Context, roleIDs []string, siteID string) ([]domain.User, error)
}

// UserRepository stores users, their permissions and their site assignments.
// Methods return apperrors.ErrNotFound or ErrConflict where they apply.
type UserRepository interface {
	Create(ctx context.Context, u domain.User) (domain.User, error)
	GetByID(ctx context.Context, id string) (domain.User, error)
	GetByEmail(ctx context.Context, email string) (domain.User, error)
	List(ctx context.Context) ([]domain.User, error)
	// Update changes name, role, active flag and password hash.
	Update(ctx context.Context, u domain.User) error
	RecordLoginSuccess(ctx context.Context, id string, at time.Time) error
	RecordLoginFailure(ctx context.Context, id string, failed int, lockedUntil *time.Time) error
	SetTOTP(ctx context.Context, id, sealedSecret string, enabled bool) error
	// ResetTOTP turns two-step verification off and ends older sessions.
	ResetTOTP(ctx context.Context, id string, at time.Time) error
	// RevokeAllSessions ends every session issued before at, for everyone,
	// and returns how many accounts it covered.
	RevokeAllSessions(ctx context.Context, at time.Time) (int64, error)
	// RoleRequiresMFA says whether the role must sign in with two steps.
	RoleRequiresMFA(ctx context.Context, role domain.Role) (bool, error)
	// RoleAssignable says whether a person can be given the role: it exists and is
	// not the system account's.
	RoleAssignable(ctx context.Context, role domain.Role) (bool, error)
	// SetPassword stores a new hash, clears lockout, and ends older sessions.
	SetPassword(ctx context.Context, id, hash string, at time.Time) error
	// UsersWithPermission returns active users whose role holds the
	// permission and who can see the site (all sites, or assigned to it).
	UsersWithPermission(ctx context.Context, perm domain.Permission, siteID string) ([]domain.User, error)

	PermissionsForRole(ctx context.Context, role domain.Role) ([]domain.Permission, error)
	SiteIDsForUser(ctx context.Context, userID string) ([]string, error)
	// SiteIDsForUsers batch-loads site assignments for every id given, keyed
	// by user id -- the List endpoint's answer to the N+1 that fetching each
	// user's sites one at a time would be.
	SiteIDsForUsers(ctx context.Context, userIDs []string) (map[string][]string, error)
	SetUserSites(ctx context.Context, userID string, siteIDs []string) error
}

// RecoveryCodeRepository keeps the hashes of a person's one-time recovery codes.
type RecoveryCodeRepository interface {
	// Replace removes all the person's codes and stores the new hashes.
	Replace(ctx context.Context, userID string, hashes []string) error
	// Consume uses a code up. It reports false when there is no unused match,
	// and never succeeds twice for one code, even under concurrent requests.
	Consume(ctx context.Context, userID, hash string, at time.Time) (bool, error)
	// Remaining counts the unused codes.
	Remaining(ctx context.Context, userID string) (int, error)
	DeleteAll(ctx context.Context, userID string) error
}

// TrustedDeviceRepository keeps the browsers a person asked to remember, by the
// hash of their secret.
type TrustedDeviceRepository interface {
	// Create stores the device and retires the person's oldest ones beyond
	// domain.MaxTrustedDevices. Call it inside a transaction: it locks the
	// person's row so two at once cannot both pass the cap.
	Create(ctx context.Context, d domain.TrustedDevice, hash string) (domain.TrustedDevice, error)
	// GetByHash finds one person's device by its secret's hash; a hash that
	// belongs to someone else is not found.
	GetByHash(ctx context.Context, userID, hash string) (domain.TrustedDevice, error)
	Touch(ctx context.Context, id string, at time.Time) error
	// ListUsable returns the person's devices that are neither expired nor
	// revoked, newest first, each with its secret's hash so the caller can mark
	// the one in use.
	ListUsable(ctx context.Context, userID string, now time.Time) ([]domain.TrustedDevice, []string, error)
	// Revoke forgets one of the person's devices. ErrNotFound when it is not theirs.
	Revoke(ctx context.Context, userID, id string, at time.Time) error
}

// SiteFilter narrows a site listing. SiteIDs applies only when AllSites is
// false, so a person never sees a site outside their assignment.
type SiteFilter struct {
	AllSites bool
	SiteIDs  []string
	Query    string
	State    string
	Region   string
	Status   domain.SiteStatus
	// Source keeps sites with that power source installed; AcceptanceStage
	// those whose acceptance is at that stage; AssignedTo those a given
	// person is assigned to.
	Source          domain.PowerSource
	AcceptanceStage domain.AcceptanceStage
	AssignedTo      string
	Limit           int
	Offset          int
}

type SiteRepository interface {
	Create(ctx context.Context, s domain.Site) (domain.Site, error)
	GetByID(ctx context.Context, id string) (domain.Site, error)
	Update(ctx context.Context, s domain.Site) error
	List(ctx context.Context, f SiteFilter) (sites []domain.Site, total int, err error)
	// GetMany returns the sites with the given ids, skipping unknown ones.
	GetMany(ctx context.Context, ids []string) ([]domain.Site, error)
	// CountExisting reports how many of the ids are real sites.
	CountExisting(ctx context.Context, ids []string) (int, error)
	// CodeIndex lists every site's id and codes, for matching an import file.
	CodeIndex(ctx context.Context) ([]SiteCodes, error)
}

// SiteCodes identifies a site by its two business codes.
type SiteCodes struct {
	ID, TenantID, SiteCode string
}

// ReportFilter narrows a report listing. Scope works as in SiteFilter.
type ReportFilter struct {
	AllSites bool
	SiteIDs  []string
	SiteID   string
	// AuthorID narrows to one author's own reports (e.g. a reporter's "my
	// reports"). Empty means no author narrowing.
	AuthorID string
	From     *time.Time
	To       *time.Time
	Statuses []domain.ReportStatus
	// Source narrows to hand-typed or registry reports; empty means both.
	Source domain.ReportSource
	Limit  int
	Offset int
}

type ReportRepository interface {
	// Create stores a new report with its intervals. ErrConflict when one is
	// already in progress or approved for that site and day.
	Create(ctx context.Context, r domain.DailyReport) (domain.DailyReport, error)
	// GetByID loads a report with its intervals. forUpdate locks the row for
	// the surrounding transaction.
	GetByID(ctx context.Context, id string, forUpdate bool) (domain.DailyReport, error)
	// SaveDraft replaces notes and intervals and sets the status back to
	// draft. ErrConflict when rowVersion is stale.
	SaveDraft(ctx context.Context, r domain.DailyReport, rowVersion int) (domain.DailyReport, error)
	MarkSubmitted(ctx context.Context, id string, at time.Time, lateReason string) error
	// MarkReviewed records approval or return, with who and why.
	MarkReviewed(ctx context.Context, id string, status domain.ReportStatus, reviewerID, comment string, at time.Time) error
	MarkSuperseded(ctx context.Context, id string) error
	// CloseAutomatically approves an in-progress report with no reviewing person:
	// the system closes a registry day itself (DECISIONS 083). When refresh is
	// set, the report's notes, generator hours, outage reason and intervals are
	// replaced by it first (a leftover draft is closed from the registry as it
	// stands now). It reports a conflict when the report is not in progress.
	CloseAutomatically(ctx context.Context, id string, at time.Time, comment string, refresh *domain.DailyReport) error
	// OpenRegistryReports lists registry reports for days before the given date
	// that are still in progress (draft, submitted or rejected), without intervals.
	OpenRegistryReports(ctx context.Context, before time.Time) ([]domain.DailyReport, error)
	// FindApproved returns the live approved report for a site and day.
	// ErrNotFound when there is none.
	FindApproved(ctx context.Context, siteID string, date time.Time) (domain.DailyReport, error)
	NextRevision(ctx context.Context, siteID string, date time.Time) (int, error)
	// List returns reports without intervals, newest first.
	List(ctx context.Context, f ReportFilter) (reports []domain.DailyReport, total int, err error)
	// ApprovedOnDate returns approved reports with intervals for the sites.
	ApprovedOnDate(ctx context.Context, siteIDs []string, date time.Time) ([]domain.DailyReport, error)
	// ApprovedBetween returns one site's approved reports, with intervals,
	// for report dates from..to inclusive, newest first.
	ApprovedBetween(ctx context.Context, siteID string, from, to time.Time) ([]domain.DailyReport, error)
	// ApprovedInRange returns the sites' approved reports, with intervals, for
	// report dates from..to inclusive, ordered by site and date.
	ApprovedInRange(ctx context.Context, siteIDs []string, from, to time.Time) ([]domain.DailyReport, error)
	// LatestApproved returns, per site, the approved report with the latest
	// report date, with intervals.
	LatestApproved(ctx context.Context, siteIDs []string) (map[string]domain.DailyReport, error)
	// GeneratorHoursByDay gives, per site and reporting day ("2006-01-02"), the
	// hours the generator ran according to the approved report: the figure the
	// reporter gave, otherwise the time shown served from the generator. A day
	// without an approved report is simply absent.
	GeneratorHoursByDay(ctx context.Context, siteIDs []string, from, to time.Time) (map[string]map[string]float64, error)
	// StatusForSitesOnDates returns, for each site and date, the report that
	// best represents that day's live status: the in-progress one (draft,
	// submitted or rejected) when there is one, otherwise the approved one.
	// Keyed by DayKey(siteID, date). Intervals are not attached; this is for
	// status display, not detail.
	StatusForSitesOnDates(ctx context.Context, siteIDs []string, dates []time.Time) (map[string]domain.DailyReport, error)
	// OutageDayCount counts the distinct site/day pairs in from..to
	// (inclusive) whose current submitted or approved report carries at
	// least one outage interval. An approximation, not a full weekly
	// aggregation.
	OutageDayCount(ctx context.Context, siteIDs []string, from, to time.Time) (int, error)
	// AnyForDay returns the latest revision for a site and day in any state
	// except superseded, with its intervals, when there is one.
	AnyForDay(ctx context.Context, siteID string, date time.Time) (domain.DailyReport, bool, error)
}

// IncidentFilter narrows an incident listing. Scope works as in SiteFilter.
type IncidentFilter struct {
	AllSites bool
	SiteIDs  []string
	SiteID   string
	OwnerID  string
	Statuses []domain.IncidentStatus
	Severity domain.Severity
	// OpenOnly leaves out closed incidents. PublishedOnly leaves out anything
	// not yet shared with the customer.
	OpenOnly      bool
	PublishedOnly bool
	// OverdueAt, when set, keeps only open incidents whose next update was
	// due before that time.
	OverdueAt *time.Time
	// StartedFrom and StartedBefore keep incidents that started in
	// [StartedFrom, StartedBefore).
	StartedFrom, StartedBefore *time.Time
	Limit                      int
	Offset                     int
}

// IncidentCounts is the headline numbers for a scope.
type IncidentCounts struct {
	Open, Active, Critical, Overdue int
}

type IncidentRepository interface {
	Create(ctx context.Context, i domain.Incident) (domain.Incident, error)
	// GetByID loads an incident without its history. forUpdate locks the row
	// for the surrounding transaction.
	GetByID(ctx context.Context, id string, forUpdate bool) (domain.Incident, error)
	// Save writes the mutable fields: status and its stamps, owner, plan,
	// root cause and publication.
	Save(ctx context.Context, i domain.Incident) error
	AddUpdate(ctx context.Context, u domain.IncidentUpdate) (domain.IncidentUpdate, error)
	// Updates returns the history oldest first; customerOnly keeps just the
	// updates marked for the customer.
	Updates(ctx context.Context, incidentID string, customerOnly bool) ([]domain.IncidentUpdate, error)
	// List returns incidents, newest first.
	List(ctx context.Context, f IncidentFilter) (incidents []domain.Incident, total int, err error)
	Counts(ctx context.Context, f IncidentFilter, now time.Time) (IncidentCounts, error)
}

// IncidentCorrectionFilter narrows an incident-correction listing. Scope
// works as in IncidentFilter.
type IncidentCorrectionFilter struct {
	AllSites   bool
	SiteIDs    []string
	SiteID     string
	IncidentID string
	Statuses   []domain.CorrectionStatus
	Limit      int
	Offset     int
}

type IncidentCorrectionRepository interface {
	// Create stores a new correction request. ErrConflict when the same
	// incident and field already has one awaiting review.
	Create(ctx context.Context, c domain.IncidentCorrection) (domain.IncidentCorrection, error)
	// GetByID loads a correction. forUpdate locks it for the surrounding
	// transaction.
	GetByID(ctx context.Context, id string, forUpdate bool) (domain.IncidentCorrection, error)
	// Save writes the mutable fields: status, reviewer, review note and
	// decided-at. The original/corrected values and reason are write-once,
	// set only at Create.
	Save(ctx context.Context, c domain.IncidentCorrection) error
	// List returns corrections, newest first.
	List(ctx context.Context, f IncidentCorrectionFilter) (items []domain.IncidentCorrection, total int, err error)
}

// DisputeDay is the dispute state of one site and reporting day.
type DisputeDay struct{ Open, Total int }

// DayKey identifies one site's reporting day in maps keyed by day.
func DayKey(siteID string, date time.Time) string { return siteID + "|" + date.Format("2006-01-02") }

// DisputeFilter narrows a dispute listing.
type DisputeFilter struct {
	AllSites bool
	SiteIDs  []string
	SiteID   string
	ReportID string
	Statuses []domain.DisputeStatus
	// OpenOnly leaves out closed disputes.
	OpenOnly bool
	Limit    int
	Offset   int
}

// DisputeCounts is the headline numbers for a scope. WithColoplus are waiting
// on Coloplus (open, under review, correction agreed); WithCustomer are waiting
// on the customer (evidence requested, or a resolution to acknowledge).
type DisputeCounts struct {
	Open, WithColoplus, WithCustomer int
}

type DisputeRepository interface {
	// Create stores a new dispute. ErrConflict when the same thing is already
	// being disputed and has not closed.
	Create(ctx context.Context, d domain.Dispute) (domain.Dispute, error)
	// GetByID loads a dispute without its history. forUpdate locks the row for
	// the surrounding transaction.
	GetByID(ctx context.Context, id string, forUpdate bool) (domain.Dispute, error)
	// Save writes the mutable fields: status, owner, resolution and
	// acknowledgement.
	Save(ctx context.Context, d domain.Dispute) error
	AddEvent(ctx context.Context, e domain.DisputeEvent) (domain.DisputeEvent, error)
	// Events returns the history oldest first; publicOnly leaves out
	// Coloplus's internal notes.
	Events(ctx context.Context, disputeID string, publicOnly bool) ([]domain.DisputeEvent, error)
	// List returns disputes, newest first.
	List(ctx context.Context, f DisputeFilter) (disputes []domain.Dispute, total int, err error)
	Counts(ctx context.Context, f DisputeFilter) (DisputeCounts, error)
	// OpenByReport counts, per report, the disputes that have not closed.
	OpenByReport(ctx context.Context, reportIDs []string) (map[string]int, error)
	// ByDay counts the disputes that touch each site and reporting day in
	// from..to: against any revision of that day's report, or covering the day
	// by period. Keyed by DayKey.
	ByDay(ctx context.Context, siteIDs []string, from, to time.Time) (map[string]DisputeDay, error)
}

// AcceptanceFilter narrows the commissioning backlog. Scope works as in SiteFilter.
type AcceptanceFilter struct {
	AllSites bool
	SiteIDs  []string
	Stages   []domain.AcceptanceStage
	// OpenOnly leaves out accepted sites.
	OpenOnly bool
	// OverdueAt, when set, keeps only those whose due time passed before it
	// and that are neither on hold nor accepted.
	OverdueAt *time.Time
	Limit     int
	Offset    int
}

type AcceptanceRepository interface {
	// Create starts the process for a site. ErrConflict when it already has one.
	Create(ctx context.Context, a domain.Acceptance) (domain.Acceptance, error)
	// GetBySite loads a site's acceptance; forUpdate locks it for the transaction.
	GetBySite(ctx context.Context, siteID string, forUpdate bool) (domain.Acceptance, error)
	Save(ctx context.Context, a domain.Acceptance) error
	AddEvent(ctx context.Context, e domain.AcceptanceEvent) (domain.AcceptanceEvent, error)
	Events(ctx context.Context, acceptanceID string) ([]domain.AcceptanceEvent, error)
	// List returns the backlog, longest-waiting first.
	List(ctx context.Context, f AcceptanceFilter) (items []domain.Acceptance, total int, err error)
}

// Mailer sends one email. A transient failure wraps apperrors.ErrUnavailable;
// a refusal that retrying cannot fix wraps apperrors.ErrMailRejected. The
// idempotency key lets the provider drop a repeat of the same send.
type Mailer interface {
	Send(ctx context.Context, mail domain.Email, idempotencyKey string) (providerID string, err error)
}

type NotificationFilter struct {
	Status domain.NotificationStatus
	Limit  int
	Offset int
}

// NotificationStore is the email outbox.
type NotificationStore interface {
	// Enqueue stores the notification unless one with the same dedupe key
	// exists. It reports whether this call queued it.
	Enqueue(ctx context.Context, n domain.Notification) (bool, error)
	// ClaimDue takes up to limit pending notifications that are due, counts an
	// attempt and pushes their next attempt out by lease, so a crash or a
	// second instance never sends the same one twice at once.
	ClaimDue(ctx context.Context, now time.Time, limit int, lease time.Duration) ([]domain.Notification, error)
	MarkSent(ctx context.Context, id, providerID string, at time.Time) error
	// MarkRetry schedules another attempt. MarkFailed gives up.
	MarkRetry(ctx context.Context, id, reason string, next time.Time) error
	MarkFailed(ctx context.Context, id, reason string) error
	// Requeue puts a failed notification back with a fresh set of attempts.
	// ErrNotFound when it is not failed.
	Requeue(ctx context.Context, id string, at time.Time) error
	// MarkBounced records that an email already sent was bounced or reported as
	// spam, found by the provider's id for it. False when none matches.
	MarkBounced(ctx context.Context, providerID, reason string) (id string, ok bool, err error)
	// Anonymise blanks the recipient, subject, body and error text of emails
	// sent or failed before the given time, keeping the row and its dedupe key so
	// the same reason is never emailed twice. With dryRun it only counts them.
	Anonymise(ctx context.Context, before time.Time, dryRun bool) (int, error)
	GetByID(ctx context.Context, id string) (domain.Notification, error)
	List(ctx context.Context, f NotificationFilter) (items []domain.Notification, total int, err error)
}

// UserTokenRepository stores one-time link tokens by hash.
type UserTokenRepository interface {
	Create(ctx context.Context, t domain.UserToken, hash string) (domain.UserToken, error)
	// GetByHash locks the row for the surrounding transaction.
	GetByHash(ctx context.Context, hash string) (domain.UserToken, error)
	MarkUsed(ctx context.Context, id string, at time.Time) error
	// RevokeOutstanding uses up every unused token of a purpose for a user.
	RevokeOutstanding(ctx context.Context, userID string, purpose domain.TokenPurpose, at time.Time) error
	// CountSince counts tokens of a purpose made for a user since a time.
	CountSince(ctx context.Context, userID string, purpose domain.TokenPurpose, since time.Time) (int, error)
}

// TicketFilter narrows a ticket listing. Scope works as in SiteFilter.
type TicketFilter struct {
	AllSites   bool
	SiteIDs    []string
	SiteID     string
	Statuses   []domain.TicketStatus
	Category   domain.TicketCategory
	Priority   domain.TicketPriority
	IncidentID string
	// OpenOnly leaves out resolved tickets.
	OpenOnly bool
	Limit    int
	Offset   int
}

// TicketCounts is the headline numbers for a scope. CriticalOpen are
// unresolved tickets whose requester asked for critical priority.
type TicketCounts struct {
	Open, InProgress, Resolved, CriticalOpen int
}

type TicketRepository interface {
	Create(ctx context.Context, t domain.Ticket) (domain.Ticket, error)
	// ByClientKey finds the ticket this person already made with the key;
	// ErrNotFound when none.
	ByClientKey(ctx context.Context, raisedBy, key string) (domain.Ticket, error)
	// GetByID loads a ticket. forUpdate locks the row for the surrounding
	// transaction.
	GetByID(ctx context.Context, id string, forUpdate bool) (domain.Ticket, error)
	// Save writes the mutable fields: status, assignee, resolution, incident link.
	Save(ctx context.Context, t domain.Ticket) error
	AddEvent(ctx context.Context, e domain.TicketEvent) (domain.TicketEvent, error)
	// Events returns the history oldest first; publicOnly leaves out
	// Coloplus's internal notes.
	Events(ctx context.Context, ticketID string, publicOnly bool) ([]domain.TicketEvent, error)
	// List returns tickets, newest first.
	List(ctx context.Context, f TicketFilter) (tickets []domain.Ticket, total int, err error)
	Counts(ctx context.Context, f TicketFilter) (TicketCounts, error)
}

// UploadRequest asks the store for a short-lived link a browser can PUT one
// file to. The link only works for exactly this key, type, size and digest.
type UploadRequest struct {
	Key         string
	ContentType string
	SizeBytes   int64
	// SHA256Hex is the lower-case hex digest the upload must match.
	SHA256Hex string
	TTL       time.Duration
}

type PresignedUpload struct {
	Method string
	URL    string
	// Headers must be sent with the PUT exactly as given (the browser adds
	// Content-Length itself).
	Headers   map[string]string
	ExpiresAt time.Time
}

// DownloadRequest asks for a short-lived link to read one file. The link
// makes the browser save it rather than display it.
type DownloadRequest struct {
	Key         string
	Filename    string
	ContentType string
	TTL         time.Duration
}

// ObjectInfo is what the store reports about a stored object.
type ObjectInfo struct {
	SizeBytes int64
	// SHA256Hex is the digest the store recorded; empty when it did not say.
	SHA256Hex string
}

// ObjectStore is private file storage. Nothing here is public: every read is
// a link issued after a permission check, and every link expires.
type ObjectStore interface {
	PresignUpload(req UploadRequest) (PresignedUpload, error)
	PresignDownload(req DownloadRequest) (url string, expiresAt time.Time, err error)
	// Stat reports a stored object; apperrors.ErrNotFound when it is not there.
	Stat(ctx context.Context, key string) (ObjectInfo, error)
	// Delete removes an object. Deleting one that is not there is not an error.
	Delete(ctx context.Context, key string) error
	// Put stores bytes the server itself holds, such as an issued export.
	Put(ctx context.Context, key, contentType string, data []byte) error
}

type AttachmentRepository interface {
	// Create stores a pending attachment.
	Create(ctx context.Context, a domain.Attachment) (domain.Attachment, error)
	// GetByID loads one; forUpdate locks it for the surrounding transaction.
	GetByID(ctx context.Context, id string, forUpdate bool) (domain.Attachment, error)
	// SetStatus moves a pending attachment to ready, rejected or expired. It
	// changes nothing and returns false when the attachment was not pending.
	SetStatus(ctx context.Context, id string, status domain.AttachmentStatus, at time.Time) (bool, error)
	// ListReady returns an owner's received files, oldest first; withInternal
	// includes Coloplus-only ones.
	ListReady(ctx context.Context, owner domain.AttachmentOwner, ownerID string, withInternal bool) ([]domain.Attachment, error)
	// CountForOwner counts the pending and ready files on an owner.
	CountForOwner(ctx context.Context, owner domain.AttachmentOwner, ownerID string) (int, error)
	// CountPendingBy counts a person's uploads not yet confirmed.
	CountPendingBy(ctx context.Context, userID string) (int, error)
	// StalePending returns uploads started before the given time and never confirmed.
	StalePending(ctx context.Context, before time.Time, limit int) ([]domain.Attachment, error)
}

type FuelRepository interface {
	// Create stores an entry. ErrConflict when the same person already sent it
	// with the same client key.
	Create(ctx context.Context, e domain.FuelEntry) (domain.FuelEntry, error)
	ByClientKey(ctx context.Context, recordedBy, key string) (domain.FuelEntry, error)
	GetByID(ctx context.Context, id string, forUpdate bool) (domain.FuelEntry, error)
	// Void marks an entry mistaken, once; false when it was already void.
	Void(ctx context.Context, id, by, reason string, at time.Time) (bool, error)
	// List returns a site's entries, newest first, voided ones included only
	// when asked for.
	List(ctx context.Context, siteID string, includeVoided bool, limit int) ([]domain.FuelEntry, error)
	// ListLive returns the entries that count (not voided) for several sites,
	// oldest first, at most the latest 500 per site. Sites with none are absent.
	ListLive(ctx context.Context, siteIDs []string) (map[string][]domain.FuelEntry, error)
}

type AlertRepository interface {
	// Add records an alert for a person; false when the same one (same dedupe
	// key) was already recorded for them.
	Add(ctx context.Context, userID, kind, title, body, dedupeKey string, at time.Time) (bool, error)
	// List returns a person's alerts, newest first, with how many of all of
	// their alerts are unacknowledged.
	List(ctx context.Context, userID string, unreadOnly bool, limit, offset int) (alerts []domain.Alert, total int, unread int, err error)
	// Acknowledge marks one of the person's own alerts; false when it is not
	// theirs. Repeating it changes nothing.
	Acknowledge(ctx context.Context, userID, alertID string, at time.Time) (bool, error)
	// AcknowledgeAll marks every open alert of the person and returns how many.
	AcknowledgeAll(ctx context.Context, userID string, at time.Time) (int, error)
}

// MailEventKind is what the email provider reported about a sent email.
type MailEventKind string

const (
	MailBounced    MailEventKind = "bounced"
	MailComplained MailEventKind = "complained"
	// MailIgnored is any event we do not act on (delivered, opened, ...).
	MailIgnored MailEventKind = "ignored"
)

type MailEvent struct {
	Kind       MailEventKind
	ProviderID string
	Reason     string
}

// MailEventVerifier checks that a provider's webhook is genuine and reads it.
// headers are lower case. A forged or stale one is apperrors.ErrUnauthorized.
type MailEventVerifier interface {
	Verify(headers map[string]string, body []byte, now time.Time) (MailEvent, error)
}

type IssuedExportRepository interface {
	Create(ctx context.Context, e domain.IssuedExport) (domain.IssuedExport, error)
	GetByID(ctx context.Context, id string) (domain.IssuedExport, error)
	// List returns issued exports newest first; issuedBy narrows to one person.
	List(ctx context.Context, issuedBy string, limit, offset int) (items []domain.IssuedExport, total int, err error)
}

// DigestPreferenceRepository keeps who has turned the weekly digest off.
type DigestPreferenceRepository interface {
	// OptedOut returns the ids of the people who turned the digest off.
	OptedOut(ctx context.Context) (map[string]bool, error)
	// Weekly says whether the person gets the digest (the default).
	Weekly(ctx context.Context, userID string) (bool, error)
	SetWeekly(ctx context.Context, userID string, on bool) error
}

// CalculationRunRepository keeps stored calculation runs. They are never
// changed or removed.
type CalculationRunRepository interface {
	// Create stores the run and all its rows together.
	Create(ctx context.Context, r domain.CalculationRun) (domain.CalculationRun, error)
	// Get loads a run with its rows.
	Get(ctx context.Context, id string) (domain.CalculationRun, error)
	// List returns runs newest first, without rows.
	List(ctx context.Context, limit, offset int) ([]domain.CalculationRun, int, error)
}

// PeriodClosureRepository keeps which months are closed.
type PeriodClosureRepository interface {
	// Close records the closure; a month already closed is a conflict.
	Close(ctx context.Context, c domain.PeriodClosure) (domain.PeriodClosure, error)
	// Reopen lifts the month's closure; ErrNotFound when it is not closed.
	Reopen(ctx context.Context, month time.Time, by, reason string, at time.Time) (domain.PeriodClosure, error)
	// IsClosed says whether the month (any day in it) is closed now.
	IsClosed(ctx context.Context, month time.Time) (bool, error)
	// List returns closures newest first, reopened ones included.
	List(ctx context.Context, limit int) ([]domain.PeriodClosure, error)
}

// MaintenanceFilter narrows a window listing. Scope works as in SiteFilter.
type MaintenanceFilter struct {
	AllSites bool
	SiteIDs  []string
	SiteID   string
	Status   domain.MaintenanceStatus
	// From and To keep windows that start in [From, To).
	From, To      *time.Time
	Limit, Offset int
}

// MaintenanceRepository keeps planned maintenance windows.
type MaintenanceRepository interface {
	Create(ctx context.Context, w domain.MaintenanceWindow) (domain.MaintenanceWindow, error)
	GetByID(ctx context.Context, id string, forUpdate bool) (domain.MaintenanceWindow, error)
	// Decide moves a requested window to approved or rejected, and an approved
	// or requested one to cancelled. False when it was not in a state that can
	// make that move, so a double click or a race changes nothing.
	Decide(ctx context.Context, id string, from []domain.MaintenanceStatus, to domain.MaintenanceStatus, by, note string, at time.Time) (bool, error)
	List(ctx context.Context, f MaintenanceFilter) ([]domain.MaintenanceWindow, int, error)
	// Approved returns the approved windows of the sites that start in [from, to).
	Approved(ctx context.Context, siteIDs []string, from, to time.Time) ([]domain.MaintenanceWindow, error)
	// Booked is the time already requested or approved for the site in windows
	// that start in [from, to); a rejected or cancelled window does not count.
	Booked(ctx context.Context, siteID string, from, to time.Time) (time.Duration, error)
	// Overlapping counts the site's requested or approved windows that overlap
	// the given time.
	Overlapping(ctx context.Context, siteID string, start, end time.Time) (int, error)
}

// OutageRow is an outage incident that a registry entry opened, as the
// registry lists it. The customer is shown it as it stands, without the notes.
type OutageRow struct {
	IncidentID string
	Number     int64
	SiteID     string
	Category   domain.IncidentCategory
	Severity   domain.Severity
	Status     domain.IncidentStatus
	Title      string
	StartedAt  time.Time
	RestoredAt *time.Time
	OwnerID    string
	ReasonCode string
}

// OutageFilter selects outages for a day or a period.
type OutageFilter struct {
	AllSites bool
	SiteIDs  []string
	From, To time.Time
	Status   string // "open", "restored" or empty for all
	// Region narrows to the sites of one region; empty means every region.
	Region string
	Limit  int
	Offset int
}

// OutageStats counts outages for a period: every outage that touches it, and
// the ones restored inside it with their total time down, so the mean time to
// restore uses each outage's whole duration whichever days it crossed.
type OutageStats struct {
	Count           int
	Restored        int
	RestoredSeconds float64
}

// RegistryRepository keeps the uptime registry: its entries, the list of
// downtime reasons, each site's operating values and who is told about alerts.
type RegistryRepository interface {
	// LockSite serialises writers on one site, so two people marking it down at
	// the same moment cannot both succeed.
	LockSite(ctx context.Context, siteID string) error
	Insert(ctx context.Context, e domain.RegistryEvent) (domain.RegistryEvent, error)
	// FindByClientKey returns the entry a retried request already made.
	FindByClientKey(ctx context.Context, userID, key string) (domain.RegistryEvent, bool, error)
	GetEvent(ctx context.Context, id string, forUpdate bool) (domain.RegistryEvent, error)
	// PairedEvent returns the other half of a past outage, locked for update.
	PairedEvent(ctx context.Context, e domain.RegistryEvent) (domain.RegistryEvent, bool, error)
	// ActiveEvents returns the entries that count for the given sites from since
	// on, plus, for each site and track, the last one before since, so a value
	// carries into the window.
	ActiveEvents(ctx context.Context, siteIDs []string, since time.Time) ([]domain.RegistryEvent, error)
	// AllEvents returns every entry of several sites, in any state, that
	// happened in [from, to) -- for reporting across a portfolio that needs
	// late, voided or rejected entries too, not only the ones that count.
	AllEvents(ctx context.Context, siteIDs []string, from, to time.Time) ([]domain.RegistryEvent, error)
	// OutageStats counts the outage incidents that touch the filter's period and
	// scope (the same set Outages lists) and the whole duration of those restored
	// inside it. Status, limit and offset are ignored.
	OutageStats(ctx context.Context, f OutageFilter) (OutageStats, error)
	// SiteEvents returns every entry of a site, in any state, that happened in
	// [from, to], newest first, for the change list.
	SiteEvents(ctx context.Context, siteID string, from, to time.Time) ([]domain.RegistryEvent, error)
	PendingCounts(ctx context.Context, siteIDs []string) (map[string]int, error)
	// PendingEvents lists late entries waiting for approval, oldest first.
	PendingEvents(ctx context.Context, allSites bool, siteIDs []string, limit int) ([]domain.RegistryEvent, error)
	// Decide moves a pending entry to active or rejected. It reports false when
	// the entry was no longer pending.
	Decide(ctx context.Context, id string, to domain.EventState, by, note string, at time.Time) (bool, error)
	// Void marks an active entry voided. It reports false when it no longer counts.
	Void(ctx context.Context, id, by, reason string, at time.Time) (bool, error)
	SetIncident(ctx context.Context, id, incidentID string) error

	Reasons(ctx context.Context, activeOnly bool) ([]domain.DowntimeReason, error)
	Reason(ctx context.Context, code string) (domain.DowntimeReason, error)
	// SaveReason adds a reason or changes the label, note rule and active flag of one.
	SaveReason(ctx context.Context, r domain.DowntimeReason, create bool) error

	Operations(ctx context.Context, siteIDs []string) (map[string]domain.SiteOperations, error)
	SaveOperations(ctx context.Context, ops domain.SiteOperations, by string, at time.Time) error
	// SetFuelThreshold writes only the site's low-diesel threshold, leaving its
	// other operating values as they are.
	SetFuelThreshold(ctx context.Context, siteID string, litres *float64, by string, at time.Time) error
	// SetFuelRate writes the site's agreed litres per hour and tank size.
	SetFuelRate(ctx context.Context, siteID string, lph, tankLitres *float64) error
	// StartRegistry records the first day of registry reports unless one is set.
	StartRegistry(ctx context.Context, siteID string, day time.Time) error

	AlertRule(ctx context.Context, siteID string, kind domain.AlertKind) (domain.AlertRule, bool, error)
	SaveAlertRule(ctx context.Context, rule domain.AlertRule, by string, at time.Time) error

	Outages(ctx context.Context, f OutageFilter) ([]OutageRow, int, error)
	// OutageByIncident returns the registry outage an incident stands for. It
	// reports false when the incident is not one, or when the DOWN entry that
	// opened it has been voided.
	OutageByIncident(ctx context.Context, incidentID string) (OutageRow, bool, error)
	// PowerRanges returns each site's kW range for every period it has set.
	PowerRanges(ctx context.Context, siteIDs []string) (map[string][]domain.PowerBand, error)
	// SavePowerRanges replaces a site's kW ranges (all five periods).
	SavePowerRanges(ctx context.Context, siteID string, bands []domain.PowerBand, by string, at time.Time) error
	// SavePower stores generated kW readings in one statement; a slot that
	// already has a reading keeps it. It returns how many were new.
	SavePower(ctx context.Context, readings []domain.PowerReading) (int, error)
	// PowerReadings returns one site's readings whose slot starts in [from, to).
	PowerReadings(ctx context.Context, siteID string, from, to time.Time) ([]domain.PowerReading, error)
	// LatestPower returns each site's most recent reading.
	LatestPower(ctx context.Context, siteIDs []string) (map[string]domain.PowerReading, error)
	// OpenIncidentFor returns the incident the site's current DOWN entry opened,
	// when there is one that has not been restored.
	OpenIncidentFor(ctx context.Context, siteID string) (string, error)
}

// CheckinRepository stores check-ins (DECISIONS 106): a person's attestation that a
// site was up across a span. Every write happens with the site row locked, by the
// registry service, so the spans of one site never overlap.
type CheckinRepository interface {
	Insert(ctx context.Context, c domain.Checkin) (domain.Checkin, error)
	// FindByClientKey returns the check-in a retried request already made.
	FindByClientKey(ctx context.Context, userID, key string) (domain.Checkin, bool, error)
	Get(ctx context.Context, id string, forUpdate bool) (domain.Checkin, error)
	// LastEnds returns, for each site, where its last active check-in ended.
	LastEnds(ctx context.Context, siteIDs []string) (map[string]time.Time, error)
	// Active returns the check-ins that count for the sites and reach into [from, to].
	Active(ctx context.Context, siteIDs []string, from, to time.Time) ([]domain.Checkin, error)
	// List returns a site's check-ins in any state whose span reaches into
	// [from, to], newest first.
	List(ctx context.Context, siteID string, from, to time.Time) ([]domain.Checkin, error)
	// Void marks an active check-in voided. It reports false when it no longer counts.
	Void(ctx context.Context, id, by, reason string, at time.Time) (bool, error)
}
