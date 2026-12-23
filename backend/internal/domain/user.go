package domain

import (
	"errors"
	"fmt"
	"net/mail"
	"strings"
	"time"
	"unicode"
)

type Role string

const (
	RoleAdmin      Role = "admin"
	RoleReporter   Role = "reporter"
	RoleSupervisor Role = "supervisor"
	// RoleCustomer is a person at the customer: reads what has been approved
	// or published, raises and acknowledges disputes and tickets, and decides
	// site acceptance (DECISIONS 080).
	RoleCustomer Role = "customer"
	// RoleSystem belongs to the one account the system itself acts as (the
	// author of days it closes automatically). It cannot sign in, holds no
	// permission and is never listed or edited like a person (DECISIONS 083).
	RoleSystem Role = "system"
	// RoleAuditor is Coloplus management: reads reports and the audit log in
	// its assigned scope and can change nothing.
	RoleAuditor Role = "auditor"
)

// SystemUserID is the system account's id, fixed by migration 00035.
const SystemUserID = "00000000-0000-4000-8000-000000000001"

// Permission is what the code checks. Roles map to permission sets in the
// database; code never branches on a role name.
type Permission string

const (
	PermUsersManage   Permission = "users.manage"
	PermSitesAll      Permission = "sites.all"
	PermSitesRead     Permission = "sites.read"
	PermSitesManage   Permission = "sites.manage"
	PermReportsCreate Permission = "reports.create"
	PermReportsRead   Permission = "reports.read"
	PermReportsReview Permission = "reports.review"
	PermPublishedRead Permission = "published.read"
	PermAuditRead     Permission = "audit.read"
	PermExportsCreate Permission = "exports.create"

	PermNotificationsRead Permission = "notifications.read"

	PermIncidentsCreate Permission = "incidents.create"
	PermIncidentsRead   Permission = "incidents.read"
	PermIncidentsManage Permission = "incidents.manage"

	PermDisputesRead   Permission = "disputes.read"
	PermDisputesRaise  Permission = "disputes.raise"
	PermDisputesManage Permission = "disputes.manage"

	PermTicketsRead   Permission = "tickets.read"
	PermTicketsRaise  Permission = "tickets.raise"
	PermTicketsManage Permission = "tickets.manage"

	PermAlertsRead Permission = "alerts.read"

	PermFuelRead   Permission = "fuel.read"
	PermFuelRecord Permission = "fuel.record"
	PermFuelManage Permission = "fuel.manage"
	// PermFuelConfigure sets a site's litres per running hour, tank size and
	// low-diesel threshold, and nothing else about its operating values
	// (DECISIONS 100).
	PermFuelConfigure Permission = "fuel.configure"

	PermPeriodsManage Permission = "periods.manage"

	PermMaintenanceRead    Permission = "maintenance.read"
	PermMaintenanceRequest Permission = "maintenance.request"
	PermMaintenanceApprove Permission = "maintenance.approve"

	PermRegistryRead    Permission = "registry.read"
	PermRegistryRecord  Permission = "registry.record"
	PermRegistryApprove Permission = "registry.approve"
	// PermRegistryCompliance shows verified time and reporting compliance: how well
	// each site is tracked (DECISIONS 106). Coloplus staff only, never the customer.
	PermRegistryCompliance Permission = "registry.compliance"
	PermSitesConfigure     Permission = "sites.configure"
	PermAlertsConfigure    Permission = "alerts.configure"
	// PermRegistryDetail shows the generator, grid, power and fuel on the
	// registry; PermRolesManage lets the administrator edit what each role holds.
	PermRegistryDetail Permission = "registry.detail"
	PermRolesManage    Permission = "roles.manage"

	PermAcceptanceRead   Permission = "acceptance.read"
	PermAcceptanceManage Permission = "acceptance.manage"
	PermAcceptanceReview Permission = "acceptance.review"
)

const (
	MaxFailedLogins = 5
	LockDuration    = 15 * time.Minute
	minPasswordLen  = 12
	// bcrypt ignores everything past 72 bytes, so longer passwords are refused
	// rather than silently truncated.
	maxPasswordLen = 72
)

type User struct {
	ID           string
	Email        string
	FullName     string
	PasswordHash string
	Role         Role
	// RoleName is the role's display name as it stands now (the administrator can
	// rename a role); filled when the user is read from the database.
	RoleName string
	Active   bool

	// TOTPSecret is held sealed (encrypted) and only opened to verify a code.
	TOTPSecret  string
	TOTPEnabled bool

	FailedLogins int
	LockedUntil  *time.Time
	LastLoginAt  *time.Time
	// PasswordChangedAt ends every session issued before it.
	PasswordChangedAt time.Time
	CreatedAt         time.Time
	UpdatedAt         time.Time
}

// IsLocked reports whether sign-in is blocked after repeated failures.
func (u User) IsLocked(now time.Time) bool {
	return u.LockedUntil != nil && now.Before(*u.LockedUntil)
}

// AfterFailedLogin returns the new failure count and, when the limit is
// reached, the time the account unlocks.
func (u User) AfterFailedLogin(now time.Time) (int, *time.Time) {
	failed := u.FailedLogins + 1
	if failed < MaxFailedLogins {
		return failed, nil
	}
	until := now.Add(LockDuration)
	return 0, &until
}

// Actor is the signed-in person as the services see them: who they are, what
// they may do, and which sites they may touch.
type Actor struct {
	UserID      string
	Role        Role
	Permissions map[Permission]struct{}
	AllSites    bool
	SiteIDs     map[string]struct{}
	// MFASetupRequired is set when the person's role needs two-step sign-in
	// and they have not turned it on yet. Such an actor holds no permissions:
	// they can only finish setting it up.
	MFASetupRequired bool
}

func (a Actor) Can(p Permission) bool {
	_, ok := a.Permissions[p]
	return ok
}

// CanAccessSite is the site-scope check applied on every read and write.
func (a Actor) CanAccessSite(siteID string) bool {
	if a.AllSites {
		return true
	}
	_, ok := a.SiteIDs[siteID]
	return ok
}

// SiteIDList returns the assigned site ids; meaningless when AllSites is set.
func (a Actor) SiteIDList() []string {
	ids := make([]string, 0, len(a.SiteIDs))
	for id := range a.SiteIDs {
		ids = append(ids, id)
	}
	return ids
}

func NormalizeEmail(email string) string { return strings.ToLower(strings.TrimSpace(email)) }

func ValidateEmail(email string) error {
	addr, err := mail.ParseAddress(email)
	if err != nil || addr.Address != email || !strings.Contains(email[strings.LastIndex(email, "@"):], ".") {
		return errors.New("enter a valid email address")
	}
	return nil
}

// ValidatePassword enforces the password policy.
func ValidatePassword(pw string) error {
	if len(pw) < minPasswordLen {
		return fmt.Errorf("password must be at least %d characters", minPasswordLen)
	}
	if len(pw) > maxPasswordLen {
		return fmt.Errorf("password must be at most %d characters", maxPasswordLen)
	}
	var letter, digit bool
	for _, r := range pw {
		switch {
		case unicode.IsLetter(r):
			letter = true
		case unicode.IsDigit(r):
			digit = true
		}
	}
	if !letter || !digit {
		return errors.New("password must contain at least one letter and one number")
	}
	return nil
}

// Invited reports whether the person has yet to choose a password.
func (u User) Invited() bool { return u.PasswordHash == "" }
