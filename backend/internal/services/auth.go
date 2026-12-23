package services

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"coloplus-backend/internal/domain"
	apperrors "coloplus-backend/internal/errors"
	"coloplus-backend/internal/ports"
)

// AuthService signs people in, with an optional authenticator-app step, and
// turns a verified token into the Actor that every other service checks.
type AuthService struct {
	users  ports.UserRepository
	hasher ports.PasswordHasher
	tokens ports.TokenIssuer
	totp   ports.TOTP
	box    ports.SecretBox
	// recovery, tx and notifier serve the one-time recovery codes: using one
	// is a single transaction that also audits it and warns the owner.
	recovery ports.RecoveryCodeRepository
	tx       ports.TxManager
	notifier *NotificationService
	audit    *AuditService
	clock    ports.Clock
	log      *slog.Logger
	ttl      time.Duration

	// devices and deviceTTL serve "remember this device". Without them (or
	// with a zero life) the feature is off and every sign-in asks for a code.
	devices   ports.TrustedDeviceRepository
	deviceTTL time.Duration

	// dummyHash lets a lookup for an unknown email cost the same as a real
	// one, so response time does not reveal which emails have accounts.
	dummyHash string
}

func NewAuthService(
	users ports.UserRepository, hasher ports.PasswordHasher, tokens ports.TokenIssuer,
	totp ports.TOTP, box ports.SecretBox, recovery ports.RecoveryCodeRepository, tx ports.TxManager,
	notifier *NotificationService, audit *AuditService, clock ports.Clock,
	ttl time.Duration, log *slog.Logger,
) (*AuthService, error) {
	dummy, err := hasher.Hash("not-a-real-password-0000")
	if err != nil {
		return nil, fmt.Errorf("preparing auth service: %w", err)
	}
	return &AuthService{
		users: users, hasher: hasher, tokens: tokens, totp: totp, box: box,
		recovery: recovery, tx: tx, notifier: notifier,
		audit: audit, clock: clock, ttl: ttl, log: log, dummyHash: dummy,
	}, nil
}

// WithTrustedDevices turns on "remember this device": a browser the person
// asked to remember skips the authenticator step for ttl. A zero ttl keeps it off.
func (s *AuthService) WithTrustedDevices(devices ports.TrustedDeviceRepository, ttl time.Duration) *AuthService {
	s.devices, s.deviceTTL = devices, ttl
	return s
}

// DevicesEnabled reports whether a person can be offered "remember this device".
func (s *AuthService) DevicesEnabled() bool { return s.devices != nil && s.deviceTTL > 0 }

// LoginInput is one sign-in attempt. DeviceSecret is the remembered-device
// cookie the browser sent, if any; RememberDevice asks to remember this browser
// after a correct authenticator code; DeviceLabel describes the browser.
type LoginInput struct {
	Email, Password, Code string
	RememberDevice        bool
	DeviceSecret          string
	DeviceLabel           string
}

// LoginResult is what a sign-in attempt produced. When MFARequired is set the
// password was right but a code is still needed; no token is issued. When
// MFASetupRequired is set the person is signed in but may do nothing except
// turn two-step verification on.
type LoginResult struct {
	MFARequired      bool
	MFASetupRequired bool
	Token            string
	ExpiresAt        time.Time
	User             domain.User
	// DeviceSecret and DeviceExpiresAt are set when this sign-in remembered the
	// browser: the caller puts the secret in a cookie. ForgetDevice asks the
	// caller to drop a remembered-device cookie that no longer counts.
	DeviceSecret    string
	DeviceExpiresAt time.Time
	ForgetDevice    bool
}

// Login checks the password and, if the account has two-step verification on,
// the authenticator code.
func (s *AuthService) Login(ctx context.Context, in LoginInput) (LoginResult, error) {
	now := s.clock.Now()
	email, password, code := domain.NormalizeEmail(in.Email), in.Password, in.Code

	user, err := s.users.GetByEmail(ctx, email)
	if errors.Is(err, apperrors.ErrNotFound) {
		s.hasher.Matches(s.dummyHash, password)
		return LoginResult{}, apperrors.ErrInvalidCredentials
	}
	if err != nil {
		return LoginResult{}, fmt.Errorf("looking up user: %w", err)
	}
	if user.IsLocked(now) {
		return LoginResult{}, apperrors.ErrAccountLocked
	}
	if !user.Active || !s.hasher.Matches(user.PasswordHash, password) {
		return LoginResult{}, s.failLogin(ctx, user, now, "bad_password")
	}

	setupRequired := false
	var remembered LoginResult
	trustedID := ""
	if user.TOTPEnabled {
		// A remembered browser skips the code, never the password. If a code is
		// sent anyway it is checked like any other.
		if code == "" && in.DeviceSecret != "" {
			id, ok := s.deviceTrusted(ctx, user, in.DeviceSecret, now)
			if ok {
				trustedID = id
			} else {
				remembered.ForgetDevice = true
			}
		}
		if trustedID == "" {
			if code == "" {
				return LoginResult{MFARequired: true, ForgetDevice: remembered.ForgetDevice}, nil
			}
			if err := s.checkSecondStep(ctx, user, code, now); err != nil {
				return LoginResult{}, err
			}
			if in.RememberDevice && s.DevicesEnabled() {
				secret, expires, err := s.rememberDevice(ctx, user, in.DeviceLabel, now)
				if err != nil {
					return LoginResult{}, err
				}
				remembered.DeviceSecret, remembered.DeviceExpiresAt, remembered.ForgetDevice = secret, expires, false
			}
		}
	} else if setupRequired, err = s.users.RoleRequiresMFA(ctx, user.Role); err != nil {
		return LoginResult{}, fmt.Errorf("checking two-step policy: %w", err)
	}

	token, expires, err := s.tokens.Issue(user.ID, s.ttl)
	if err != nil {
		return LoginResult{}, fmt.Errorf("issuing token: %w", err)
	}
	if err := s.users.RecordLoginSuccess(ctx, user.ID, now); err != nil {
		return LoginResult{}, fmt.Errorf("recording sign-in: %w", err)
	}
	event := domain.AuditEvent{ActorID: user.ID, Action: "auth.login", EntityType: "user", EntityID: user.ID}
	if trustedID != "" {
		event.Metadata = map[string]any{"trusted_device_id": trustedID}
	}
	_ = s.audit.Record(ctx, event)
	return LoginResult{
		Token: token, ExpiresAt: expires, User: user, MFASetupRequired: setupRequired,
		DeviceSecret: remembered.DeviceSecret, DeviceExpiresAt: remembered.DeviceExpiresAt, ForgetDevice: remembered.ForgetDevice,
	}, nil
}

// deviceTrusted reports whether secret is one of this person's remembered
// devices that still counts: not expired, not revoked, and set up after their
// password last changed (a password change, reset or two-step reset ends it,
// like it ends sessions). It returns the device's id.
func (s *AuthService) deviceTrusted(ctx context.Context, user domain.User, secret string, now time.Time) (string, bool) {
	if !s.DevicesEnabled() {
		return "", false
	}
	d, err := s.devices.GetByHash(ctx, user.ID, hashToken(secret))
	if err != nil {
		if !errors.Is(err, apperrors.ErrNotFound) {
			s.log.Error("looking up remembered device", "user_id", user.ID, "error", err)
		}
		return "", false
	}
	if !d.Usable(now) || d.CreatedAt.Add(sessionSkew).Before(user.PasswordChangedAt) {
		return "", false
	}
	if err := s.devices.Touch(ctx, d.ID, now); err != nil {
		s.log.Error("recording remembered device use", "user_id", user.ID, "error", err)
	}
	return d.ID, true
}

// rememberDevice stores a new remembered device and its audit row together and
// returns the secret for the browser's cookie.
func (s *AuthService) rememberDevice(ctx context.Context, user domain.User, label string, now time.Time) (string, time.Time, error) {
	secret, err := newToken()
	if err != nil {
		return "", time.Time{}, err
	}
	// The browser's User-Agent is untrusted bytes: keep it valid UTF-8 and cut it
	// by character, so a long or malformed one can never fail the sign-in.
	label = strings.ToValidUTF8(label, "")
	if r := []rune(label); len(r) > maxDeviceLabel {
		label = string(r[:maxDeviceLabel])
	}
	expires := now.Add(s.deviceTTL)
	err = s.tx.WithTx(ctx, func(ctx context.Context) error {
		d, err := s.devices.Create(ctx, domain.TrustedDevice{UserID: user.ID, Label: label, ExpiresAt: expires}, hashToken(secret))
		if err != nil {
			return err
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: user.ID, Action: "auth.device_remembered", EntityType: "user", EntityID: user.ID,
			Metadata: map[string]any{"device_id": d.ID, "label": label},
		})
	})
	if err != nil {
		return "", time.Time{}, fmt.Errorf("remembering device: %w", err)
	}
	return secret, expires, nil
}

// DeviceView is one remembered device as the person sees it.
type DeviceView struct {
	domain.TrustedDevice
	// Current is true for the browser asking.
	Current bool
}

// Devices lists the person's remembered devices. secret is the asking browser's
// remembered-device cookie, so its own entry can be marked.
//
// Only devices that would still skip the code are listed: one made before the
// person's password last changed (a change, reset, two-step reset or logout-all)
// no longer counts, so it is not shown either. With the feature off the list is
// empty.
func (s *AuthService) Devices(ctx context.Context, actor domain.Actor, secret string) ([]DeviceView, error) {
	if actor.MFASetupRequired {
		return nil, apperrors.ErrForbidden
	}
	if !s.DevicesEnabled() {
		return []DeviceView{}, nil
	}
	user, err := s.users.GetByID(ctx, actor.UserID)
	if err != nil {
		return nil, err
	}
	list, hashes, err := s.devices.ListUsable(ctx, actor.UserID, s.clock.Now())
	if err != nil {
		return nil, err
	}
	mine := ""
	if secret != "" {
		mine = hashToken(secret)
	}
	out := make([]DeviceView, 0, len(list))
	for i, d := range list {
		if d.CreatedAt.Add(sessionSkew).Before(user.PasswordChangedAt) {
			continue
		}
		out = append(out, DeviceView{TrustedDevice: d, Current: mine != "" && hashes[i] == mine})
	}
	return out, nil
}

// ForgetDevice stops remembering one of the person's own devices.
func (s *AuthService) ForgetDevice(ctx context.Context, actor domain.Actor, id string) error {
	if actor.MFASetupRequired {
		return apperrors.ErrForbidden
	}
	if s.devices == nil {
		return apperrors.ErrNotFound
	}
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		if err := s.devices.Revoke(ctx, actor.UserID, id, s.clock.Now()); err != nil {
			return err
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: actor.UserID, Action: "auth.device_forgotten", EntityType: "user", EntityID: actor.UserID,
			Metadata: map[string]any{"device_id": id},
		})
	})
	return err
}

// checkSecondStep accepts an authenticator code, or one of the person's
// recovery codes. A wrong code counts towards the lockout like a wrong password.
func (s *AuthService) checkSecondStep(ctx context.Context, user domain.User, code string, now time.Time) error {
	if domain.LooksLikeRecoveryCode(code) {
		return s.useRecoveryCode(ctx, user, code, now)
	}
	secret, err := s.box.Open(user.TOTPSecret)
	if err != nil {
		return fmt.Errorf("opening totp secret: %w", err)
	}
	if !s.totp.Verify(secret, code, now) {
		return s.failLogin(ctx, user, now, "bad_code")
	}
	return nil
}

// useRecoveryCode spends a recovery code. The owner is audited and emailed
// each time: a code used by someone else must not go unnoticed.
func (s *AuthService) useRecoveryCode(ctx context.Context, user domain.User, code string, now time.Time) error {
	used := false
	err := s.tx.WithTx(ctx, func(ctx context.Context) error {
		ok, err := s.recovery.Consume(ctx, user.ID, domain.HashRecoveryCode(code), now)
		if err != nil || !ok {
			return err
		}
		used = true
		left, err := s.recovery.Remaining(ctx, user.ID)
		if err != nil {
			return err
		}
		subject, body := recoveryCodeUsedEmail(user.FullName, left)
		if _, err := s.notifier.Enqueue(ctx, domain.Notification{
			Kind: "mfa-recovery-used", Recipient: user.Email, Subject: subject, Body: body,
			DedupeKey: fmt.Sprintf("mfa-recovery-used:%s:%d", user.ID, now.UnixNano()),
		}); err != nil {
			return err
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{
			ActorID: user.ID, Action: "auth.recovery_code_used", EntityType: "user", EntityID: user.ID,
			Metadata: map[string]any{"remaining": left},
		})
	})
	if err != nil {
		return fmt.Errorf("using recovery code: %w", err)
	}
	if !used {
		return s.failLogin(ctx, user, now, "bad_code")
	}
	return nil
}

func (s *AuthService) failLogin(ctx context.Context, user domain.User, now time.Time, reason string) error {
	failed, lockedUntil := user.AfterFailedLogin(now)
	if err := s.users.RecordLoginFailure(ctx, user.ID, failed, lockedUntil); err != nil {
		s.log.Error("recording failed sign-in", "user_id", user.ID, "error", err)
	}
	_ = s.audit.Record(ctx, domain.AuditEvent{
		ActorID: user.ID, Action: "auth.login_failed", EntityType: "user", EntityID: user.ID,
		Metadata: map[string]any{"reason": reason, "locked": lockedUntil != nil},
	})
	if reason == "bad_code" {
		return apperrors.ErrInvalidCode
	}
	return apperrors.ErrInvalidCredentials
}

// sessionSkew tolerates a small clock difference between this process and the
// database, which stamps password changes made by an administrator.
const sessionSkew = 2 * time.Second

// maxDeviceLabel is the most characters of a browser's User-Agent kept as a
// remembered device's label.
const maxDeviceLabel = 200

// Authenticate builds the Actor for a verified token's user. A deactivated
// user is refused here, so revoking access takes effect on the next request,
// and so is a token issued before the person's password last changed.
func (s *AuthService) Authenticate(ctx context.Context, userID string, issuedAt time.Time) (domain.Actor, error) {
	user, err := s.users.GetByID(ctx, userID)
	if errors.Is(err, apperrors.ErrNotFound) || (err == nil && !user.Active) {
		return domain.Actor{}, apperrors.ErrUnauthorized
	}
	if err != nil {
		return domain.Actor{}, fmt.Errorf("loading user: %w", err)
	}
	if issuedAt.Add(sessionSkew).Before(user.PasswordChangedAt) {
		return domain.Actor{}, apperrors.ErrUnauthorized
	}

	return s.ActorFor(ctx, user)
}

// ActorFor builds the Actor for a user already loaded: their role's
// permissions and site scope, as every request would see them.
func (s *AuthService) ActorFor(ctx context.Context, user domain.User) (domain.Actor, error) {
	// A role that needs two-step sign-in holds no permissions until the
	// person has turned it on, so every service refuses them by default.
	if !user.TOTPEnabled {
		required, err := s.users.RoleRequiresMFA(ctx, user.Role)
		if err != nil {
			return domain.Actor{}, fmt.Errorf("checking two-step policy: %w", err)
		}
		if required {
			return domain.Actor{
				UserID: user.ID, Role: user.Role, MFASetupRequired: true,
				Permissions: map[domain.Permission]struct{}{}, SiteIDs: map[string]struct{}{},
			}, nil
		}
	}

	perms, err := s.users.PermissionsForRole(ctx, user.Role)
	if err != nil {
		return domain.Actor{}, fmt.Errorf("loading permissions: %w", err)
	}
	actor := domain.Actor{
		UserID:      user.ID,
		Role:        user.Role,
		Permissions: make(map[domain.Permission]struct{}, len(perms)),
		SiteIDs:     map[string]struct{}{},
	}
	for _, p := range perms {
		actor.Permissions[p] = struct{}{}
	}
	if actor.Can(domain.PermSitesAll) {
		actor.AllSites = true
		return actor, nil
	}
	ids, err := s.users.SiteIDsForUser(ctx, user.ID)
	if err != nil {
		return domain.Actor{}, fmt.Errorf("loading site assignments: %w", err)
	}
	for _, id := range ids {
		actor.SiteIDs[id] = struct{}{}
	}
	return actor, nil
}

// Me returns the signed-in user's profile.
func (s *AuthService) Me(ctx context.Context, actor domain.Actor) (domain.User, error) {
	return s.users.GetByID(ctx, actor.UserID)
}

// MFASetup is a fresh authenticator secret waiting to be confirmed.
type MFASetup struct {
	Secret string
	URL    string
}

// SetupMFA creates a secret for the user. Two-step verification only turns on
// once EnableMFA proves the app produces a valid code.
func (s *AuthService) SetupMFA(ctx context.Context, actor domain.Actor) (MFASetup, error) {
	user, err := s.users.GetByID(ctx, actor.UserID)
	if err != nil {
		return MFASetup{}, err
	}
	if user.TOTPEnabled {
		return MFASetup{}, fmt.Errorf("%w: two-step verification is already on", apperrors.ErrConflict)
	}
	secret, err := s.totp.NewSecret()
	if err != nil {
		return MFASetup{}, err
	}
	sealed, err := s.box.Seal(secret)
	if err != nil {
		return MFASetup{}, fmt.Errorf("sealing totp secret: %w", err)
	}
	if err := s.users.SetTOTP(ctx, user.ID, sealed, false); err != nil {
		return MFASetup{}, err
	}
	return MFASetup{Secret: secret, URL: s.totp.URL(user.Email, secret)}, nil
}

// EnableMFA turns two-step verification on after checking a code and returns
// the recovery codes. They are shown once: only their hashes are kept.
func (s *AuthService) EnableMFA(ctx context.Context, actor domain.Actor, code string) ([]string, error) {
	user, err := s.users.GetByID(ctx, actor.UserID)
	if err != nil {
		return nil, err
	}
	if user.TOTPEnabled {
		return nil, nil
	}
	if user.TOTPSecret == "" {
		return nil, invalid("start two-step setup first")
	}
	now := s.clock.Now()
	if user.IsLocked(now) {
		return nil, apperrors.ErrAccountLocked
	}
	secret, err := s.box.Open(user.TOTPSecret)
	if err != nil {
		return nil, fmt.Errorf("opening totp secret: %w", err)
	}
	if !s.totp.Verify(secret, code, now) {
		return nil, s.failLogin(ctx, user, now, "bad_code")
	}
	codes, err := domain.NewRecoveryCodes()
	if err != nil {
		return nil, err
	}
	err = s.tx.WithTx(ctx, func(ctx context.Context) error {
		if err := s.users.SetTOTP(ctx, user.ID, user.TOTPSecret, true); err != nil {
			return err
		}
		if err := s.recovery.Replace(ctx, user.ID, hashAll(codes)); err != nil {
			return err
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{ActorID: user.ID, Action: "auth.mfa_enabled", EntityType: "user", EntityID: user.ID})
	})
	if err != nil {
		return nil, err
	}
	return codes, nil
}

// NewRecoveryCodes replaces the person's recovery codes with a fresh set. It
// needs a current authenticator code, so a stolen session cannot mint codes.
func (s *AuthService) NewRecoveryCodes(ctx context.Context, actor domain.Actor, code string) ([]string, error) {
	user, err := s.users.GetByID(ctx, actor.UserID)
	if err != nil {
		return nil, err
	}
	if !user.TOTPEnabled {
		return nil, invalid("turn on two-step verification first")
	}
	now := s.clock.Now()
	if user.IsLocked(now) {
		return nil, apperrors.ErrAccountLocked
	}
	secret, err := s.box.Open(user.TOTPSecret)
	if err != nil {
		return nil, fmt.Errorf("opening totp secret: %w", err)
	}
	if !s.totp.Verify(secret, code, now) {
		return nil, s.failLogin(ctx, user, now, "bad_code")
	}
	codes, err := domain.NewRecoveryCodes()
	if err != nil {
		return nil, err
	}
	err = s.tx.WithTx(ctx, func(ctx context.Context) error {
		if err := s.recovery.Replace(ctx, user.ID, hashAll(codes)); err != nil {
			return err
		}
		return s.audit.RecordInTx(ctx, domain.AuditEvent{ActorID: user.ID, Action: "auth.recovery_codes_renewed", EntityType: "user", EntityID: user.ID})
	})
	if err != nil {
		return nil, err
	}
	return codes, nil
}

// RecoveryCodesLeft is how many unused recovery codes the person has.
func (s *AuthService) RecoveryCodesLeft(ctx context.Context, actor domain.Actor) (int, error) {
	return s.recovery.Remaining(ctx, actor.UserID)
}

func hashAll(codes []string) []string {
	out := make([]string, len(codes))
	for i, c := range codes {
		out[i] = domain.HashRecoveryCode(c)
	}
	return out
}
