// Package config loads the typed, validated configuration. It is the only
// place that reads environment variables.
package config

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/joho/godotenv"
)

const (
	EnvDevelopment = "development"
	EnvProduction  = "production"
	EnvTest        = "test"
)

type Config struct {
	App       App
	DB        DB
	Auth      Auth
	CORS      CORS
	RateLimit RateLimit
	Workers   Workers
	Audit     Audit
	Mail      Mail
	Storage   Storage
	Dashboard Dashboard
	Fuel      Fuel
	SLA       SLA
	Periods   Periods
	Figures   Figures
	Response  Response
	Retention Retention
	Jobs      Jobs
	Swagger   Swagger
}

type App struct {
	Name            string
	Env             string
	HTTPAddr        string
	ShutdownTimeout time.Duration
	LogLevel        string
	// ReportingTimezone defines the reporting day (Africa/Lagos). It is
	// separate from the DB session zone and used by the domain's day maths.
	ReportingTimezone string
}

type DB struct {
	URL      string
	MaxConns int32
	MinConns int32
	// Timezone pins every session; day boundaries are still computed in the
	// domain layer from UTC timestamps.
	Timezone string
}

type Auth struct {
	// TokenKey is the 32-character PASETO symmetric key.
	TokenKey       string
	CookieName     string
	AccessTokenTTL time.Duration
	// TrustedDeviceTTL is how long a browser the person chose to remember skips
	// the authenticator step (DECISIONS 105). Zero turns the feature off.
	TrustedDeviceTTL time.Duration
	// SecretsKey is the 32-character key that encrypts TOTP seeds at rest.
	SecretsKey string
	// CookieSameSite is lax, strict or none. none is for a front end served
	// from a different site than the API and requires a secure cookie.
	CookieSameSite string
	CookieSecure   bool
	CookieDomain   string
	BcryptCost     int
	// MFAIssuer is the name shown in authenticator apps.
	MFAIssuer string
}

type CORS struct {
	AllowOrigins []string
}

type RateLimit struct {
	Enabled bool
	Rps     float64
	Burst   int
	// AuthPerMinute and AuthBurst bound sign-in attempts per client IP.
	AuthPerMinute int
	AuthBurst     int
}

type Workers struct {
	Size      int
	QueueSize int
}

type Audit struct {
	BatchSize     int
	BatchInterval time.Duration
	QueueSize     int
}

// Mail configures outgoing email. Resend is the provider; log only prints
// emails and is for local development.
type Mail struct {
	Provider     string
	ResendAPIKey string
	// ResendWebhookSecret, when set, switches on bounce handling from Resend's
	// webhooks (the "whsec_..." signing secret).
	ResendWebhookSecret string
	From                string
	RatePerSecond       int
	Timeout             time.Duration
	// BaseURL is where the front end lives. Invitation and reset links, and
	// links to incidents in alerts, are built from it.
	BaseURL string
}

// Dashboard tunes the portfolio view.
type Dashboard struct {
	// CacheTTL is how long a computed dashboard answer is reused for the same
	// site scope, period and region. 0 switches it off. It adds to the delay
	// before an approved entry shows, so keep it well under 60 seconds.
	CacheTTL time.Duration
}

// Fuel tunes the low-fuel alert and the "low" flag on the dashboard.
// SLA is the availability target. It defaults to the recommended 99.5 percent
// (DECISIONS 063); 0 means none is set and nothing is judged.
type SLA struct {
	TargetPercent float64
	AtRiskPoints  float64
}

// Retention configures how long operational data is kept. With Enabled off the
// retention job only reports what it would blank. On by default (DECISIONS 065).
type Retention struct {
	Enabled          bool
	NotificationDays int
}

// Response configures how long each side has to act before an alert goes out.
// The numbers are proposals until the customer agrees them.
type Response struct {
	// DisputeHours is how long Coloplus has to respond to a dispute that is
	// waiting on it; 0 turns the alerts off.
	DisputeHours int
	// AcceptanceEscalateDays is how long an overdue acceptance step waits before
	// the administrators are told as well; 0 turns escalation off.
	AcceptanceEscalateDays int
}

// Figures configures how figures are adjusted beyond a day's own report. The
// numbers are proposals until the customer agrees them.
type Figures struct {
	// MidnightCarryOver assumes an outage still going at the end of the day
	// continues into the next day until a report says otherwise.
	MidnightCarryOver bool
	// MaintenanceNoticeHours, MaintenanceMaxHours and MaintenanceMonthlyCapHours
	// bound planned maintenance, which is taken out of the eligible time.
	MaintenanceNoticeHours     int
	MaintenanceMaxHours        int
	MaintenanceMonthlyCapHours int
	// RegistryBackdateHours is how far back a person may set the time something
	// happened in the uptime registry; an older entry waits for a supervisor.
	RegistryBackdateHours int
	// CheckinGapHours is the longest acceptable time between updates of a site. It
	// sets the slots reporting compliance is counted in (DECISIONS 106): 1, 2, 3, 4,
	// 6, 8, 12 or 24, so slots line up with midnight. A setting of the system.
	CheckinGapHours int
	// AmpsDivisor turns kW into amps: amps = kW x 1000 / AmpsDivisor (DECISIONS 101).
	// A setting of the system, never of a site owner.
	AmpsDivisor float64
	// PowerInterval is how often a kW reading is made: 15m, 1h or 24h (DECISIONS 102).
	// A setting of the system, never of a site owner.
	PowerInterval time.Duration
}

// Periods configures closing reporting months.
type Periods struct {
	// CloseGraceDays are the days after a month ends before it may be closed.
	CloseGraceDays int
}

type Fuel struct {
	// LowHours is the estimated run time left, at or under which a tank counts
	// as low. The default is a proposal, not an agreed figure.
	LowHours float64
}

// Storage configures private file storage (Cloudflare R2). It is optional:
// without it the evidence endpoints answer "not set up yet" and everything else
// works. Giving any of the four credentials means giving all of them.
type Storage struct {
	AccountID       string
	AccessKeyID     string
	SecretAccessKey string
	Bucket          string
	// Endpoint overrides the account address, for a local S3-compatible server.
	Endpoint string
	// Timeout bounds the calls this server itself makes to storage.
	Timeout time.Duration
	// MaxUploadBytes caps one file.
	MaxUploadBytes int64
	UploadTTL      time.Duration
	DownloadTTL    time.Duration
	// PendingTTL is how long an unconfirmed upload may wait before it is
	// treated as abandoned. GCEnabled lets the cleanup job delete them; off,
	// it only reports what it would delete.
	PendingTTL time.Duration
	GCEnabled  bool
}

// Enabled says whether storage credentials were given.
func (s Storage) Enabled() bool {
	return s.AccessKeyID != "" || s.SecretAccessKey != "" || s.Bucket != "" || s.AccountID != "" || s.Endpoint != ""
}

// Jobs holds the cron specs (five fields) of the scheduled work.
type Jobs struct {
	DispatchEmailsCron   string
	IncidentAlertsCron   string
	AcceptanceAlertsCron string
	AttachmentGCCron     string
	FuelAlertsCron       string
	// PowerCron is how often the job looks for kW readings to make (DECISIONS 101);
	// the readings themselves come at POWER_INTERVAL.
	PowerCron        string
	WeeklyDigestCron string
	// WeeklyDigestEnabled turns the Monday email on (the default, DECISIONS 060);
	// every user can opt out of it.
	WeeklyDigestEnabled bool
	RetentionCron       string
	AnomalyAlertsCron   string
	DisputeAlertsCron   string
	// RegistryCloseCron closes yesterday's registry days: builds and approves
	// each site's daily report from the uptime registry, just after midnight
	// Lagos time (DECISIONS 083).
	RegistryCloseCron string
}

type Swagger struct {
	Enabled bool
}

func (c Config) IsProduction() bool { return c.App.Env == EnvProduction }

// FromEnv loads a local .env file when present (development convenience) and
// then reads the process environment.
func FromEnv() (Config, error) {
	_ = godotenv.Load()
	return Load(os.LookupEnv)
}

// Load builds the configuration from a lookup function and reports every
// problem at once rather than the first one.
func Load(lookup func(string) (string, bool)) (Config, error) {
	r := &reader{lookup: lookup}
	env := r.str("APP_ENV", EnvDevelopment)

	cfg := Config{
		App: App{
			Name:              r.str("APP_NAME", "coloplus"),
			Env:               env,
			HTTPAddr:          r.str("HTTP_ADDR", ":8080"),
			ShutdownTimeout:   r.duration("SHUTDOWN_TIMEOUT", 20*time.Second),
			LogLevel:          r.str("LOG_LEVEL", "info"),
			ReportingTimezone: r.str("REPORTING_TIMEZONE", "Africa/Lagos"),
		},
		DB: DB{
			URL:      r.str("DATABASE_URL", ""),
			MaxConns: int32(r.integer("DB_MAX_CONNS", 8)),
			MinConns: int32(r.integer("DB_MIN_CONNS", 1)),
			Timezone: r.str("DB_TIMEZONE", "Africa/Lagos"),
		},
		Auth: Auth{
			TokenKey:         r.str("TOKEN_SYMMETRIC_KEY", ""),
			CookieName:       r.str("AUTH_COOKIE_NAME", ""),
			AccessTokenTTL:   r.duration("ACCESS_TOKEN_TTL", 168*time.Hour),
			TrustedDeviceTTL: r.duration("TRUSTED_DEVICE_TTL", 90*24*time.Hour),
			SecretsKey:       r.str("SECRETS_KEY", ""),
			CookieSameSite:   strings.ToLower(r.str("AUTH_COOKIE_SAMESITE", "lax")),
			CookieSecure:     r.boolean("AUTH_COOKIE_SECURE", env == EnvProduction),
			CookieDomain:     r.str("AUTH_COOKIE_DOMAIN", ""),
			BcryptCost:       r.integer("BCRYPT_COST", 12),
			MFAIssuer:        r.str("MFA_ISSUER", "Coloplus"),
		},
		CORS: CORS{AllowOrigins: r.list("CORS_ALLOW_ORIGINS")},
		RateLimit: RateLimit{
			Enabled:       r.boolean("RATE_LIMIT_ENABLED", true),
			Rps:           float64(r.integer("RATE_LIMIT_RPS", 10)),
			Burst:         r.integer("RATE_LIMIT_BURST", 30),
			AuthPerMinute: r.integer("AUTH_RATE_LIMIT_PER_MINUTE", 10),
			AuthBurst:     r.integer("AUTH_RATE_LIMIT_BURST", 5),
		},
		Workers: Workers{
			Size:      r.integer("WORKER_POOL_SIZE", 8),
			QueueSize: r.integer("WORKER_POOL_QUEUE", 64),
		},
		Audit: Audit{
			BatchSize:     r.integer("AUDIT_BATCH_SIZE", 20),
			BatchInterval: r.duration("AUDIT_BATCH_INTERVAL", 5*time.Second),
			QueueSize:     r.integer("AUDIT_QUEUE_SIZE", 1000),
		},
		Mail: Mail{
			Provider:            strings.ToLower(r.str("MAIL_PROVIDER", "log")),
			ResendAPIKey:        r.str("RESEND_API_KEY", ""),
			ResendWebhookSecret: r.str("RESEND_WEBHOOK_SECRET", ""),
			From:                r.str("MAIL_FROM", ""),
			RatePerSecond:       r.integer("MAIL_RATE_PER_SECOND", 8),
			Timeout:             r.duration("MAIL_TIMEOUT", 10*time.Second),
			BaseURL:             strings.TrimRight(r.str("APP_BASE_URL", "http://localhost:5173"), "/"),
		},
		Fuel:      Fuel{LowHours: float64(r.integer("FUEL_LOW_HOURS", 24))},
		Retention: Retention{Enabled: r.boolean("RETENTION_ENABLED", true), NotificationDays: r.integer("NOTIFICATION_RETENTION_DAYS", 90)},
		Response:  Response{DisputeHours: r.integer("DISPUTE_RESPONSE_HOURS", 72), AcceptanceEscalateDays: r.integer("ACCEPTANCE_ESCALATE_DAYS", 7)},
		Figures: Figures{
			MidnightCarryOver:          r.boolean("MIDNIGHT_CARRY_OVER", true),
			MaintenanceNoticeHours:     r.integer("MAINTENANCE_NOTICE_HOURS", 48),
			MaintenanceMaxHours:        r.integer("MAINTENANCE_MAX_HOURS", 8),
			MaintenanceMonthlyCapHours: r.integer("MAINTENANCE_MONTHLY_CAP_HOURS", 12),
			RegistryBackdateHours:      r.integer("REGISTRY_BACKDATE_HOURS", 6),
			CheckinGapHours:            r.integer("REGISTRY_CHECKIN_GAP_HOURS", 4),
			AmpsDivisor:                r.float("POWER_AMPS_DIVISOR", 48),
			PowerInterval:              r.duration("POWER_INTERVAL", 15*time.Minute),
		},
		Periods:   Periods{CloseGraceDays: r.integer("PERIOD_CLOSE_GRACE_DAYS", 5)},
		SLA:       SLA{TargetPercent: r.float("SLA_TARGET_PERCENT", 99.5), AtRiskPoints: r.float("SLA_AT_RISK_POINTS", 0.2)},
		Dashboard: Dashboard{CacheTTL: r.duration("DASHBOARD_CACHE_TTL", 10*time.Second)},
		Storage: Storage{
			AccountID:       r.str("R2_ACCOUNT_ID", ""),
			AccessKeyID:     r.str("R2_ACCESS_KEY_ID", ""),
			SecretAccessKey: r.str("R2_SECRET_ACCESS_KEY", ""),
			Bucket:          r.str("R2_BUCKET", ""),
			Endpoint:        strings.TrimRight(r.str("R2_ENDPOINT", ""), "/"),
			Timeout:         r.duration("R2_TIMEOUT", 10*time.Second),
			MaxUploadBytes:  int64(r.integer("ATTACHMENT_MAX_MB", 10)) << 20,
			UploadTTL:       r.duration("ATTACHMENT_UPLOAD_TTL", 15*time.Minute),
			DownloadTTL:     r.duration("ATTACHMENT_DOWNLOAD_TTL", 2*time.Minute),
			PendingTTL:      r.duration("ATTACHMENT_PENDING_TTL", 24*time.Hour),
			GCEnabled:       r.boolean("ATTACHMENT_GC_ENABLED", false),
		},
		Jobs: Jobs{
			DispatchEmailsCron:   r.str("JOB_DISPATCH_EMAILS_CRON", "* * * * *"),
			IncidentAlertsCron:   r.str("JOB_INCIDENT_ALERTS_CRON", "*/10 * * * *"),
			AcceptanceAlertsCron: r.str("JOB_ACCEPTANCE_ALERTS_CRON", "*/30 * * * *"),
			AttachmentGCCron:     r.str("JOB_ATTACHMENT_GC_CRON", "17 3 * * *"),
			FuelAlertsCron:       r.str("JOB_FUEL_ALERTS_CRON", "*/10 * * * *"),
			PowerCron:            r.str("JOB_POWER_CRON", "*/5 * * * *"),
			WeeklyDigestCron:     r.str("JOB_WEEKLY_DIGEST_CRON", "0 7 * * 1"),
			WeeklyDigestEnabled:  r.boolean("WEEKLY_DIGEST_ENABLED", true),
			RetentionCron:        r.str("JOB_RETENTION_CRON", "37 3 * * *"),
			AnomalyAlertsCron:    r.str("JOB_ANOMALY_ALERTS_CRON", "*/30 * * * *"),
			DisputeAlertsCron:    r.str("JOB_DISPUTE_ALERTS_CRON", "*/30 * * * *"),
			RegistryCloseCron:    r.str("JOB_REGISTRY_CLOSE_CRON", "10 0 * * *"),
		},
		Swagger: Swagger{Enabled: r.boolean("SWAGGER_ENABLED", false)},
	}

	errs := append(r.errs, cfg.validate()...)
	if len(errs) > 0 {
		return Config{}, fmt.Errorf("invalid configuration: %w", errors.Join(errs...))
	}
	return cfg, nil
}

func (c Config) validate() []error {
	var errs []error
	bad := func(format string, args ...any) { errs = append(errs, fmt.Errorf(format, args...)) }

	switch c.App.Env {
	case EnvDevelopment, EnvProduction, EnvTest:
	default:
		bad("APP_ENV must be development, production or test, got %q", c.App.Env)
	}
	if c.DB.URL == "" {
		bad("DATABASE_URL is required")
	}
	if c.DB.MaxConns < 1 || c.DB.MinConns < 0 || c.DB.MinConns > c.DB.MaxConns {
		bad("DB_MIN_CONNS (%d) must be between 0 and DB_MAX_CONNS (%d), and DB_MAX_CONNS must be at least 1", c.DB.MinConns, c.DB.MaxConns)
	}
	if _, err := time.LoadLocation(c.DB.Timezone); err != nil {
		bad("DB_TIMEZONE %q is not a known time zone", c.DB.Timezone)
	}
	if len(c.Auth.TokenKey) != 32 {
		bad("TOKEN_SYMMETRIC_KEY must be exactly 32 characters")
	}
	if c.Auth.CookieName == "" {
		bad("AUTH_COOKIE_NAME is required")
	}
	if len(c.Auth.SecretsKey) != 32 {
		bad("SECRETS_KEY must be exactly 32 characters")
	}
	if c.Auth.SecretsKey != "" && c.Auth.SecretsKey == c.Auth.TokenKey {
		bad("SECRETS_KEY must differ from TOKEN_SYMMETRIC_KEY")
	}
	switch c.Auth.CookieSameSite {
	case "lax", "strict":
	case "none":
		if !c.Auth.CookieSecure {
			bad("AUTH_COOKIE_SAMESITE=none requires AUTH_COOKIE_SECURE=true")
		}
	default:
		bad("AUTH_COOKIE_SAMESITE must be lax, strict or none, got %q", c.Auth.CookieSameSite)
	}
	if c.Auth.BcryptCost < 4 || c.Auth.BcryptCost > 14 {
		bad("BCRYPT_COST must be between 4 and 14")
	}
	if _, err := time.LoadLocation(c.App.ReportingTimezone); err != nil {
		bad("REPORTING_TIMEZONE %q is not a known time zone", c.App.ReportingTimezone)
	}
	if c.RateLimit.AuthPerMinute < 1 || c.RateLimit.AuthBurst < 1 {
		bad("AUTH_RATE_LIMIT_PER_MINUTE and AUTH_RATE_LIMIT_BURST must be at least 1")
	}
	if c.Workers.Size < 1 || c.Workers.QueueSize < 0 {
		bad("WORKER_POOL_SIZE must be at least 1 and WORKER_POOL_QUEUE must not be negative")
	}
	if c.Audit.BatchSize < 1 || c.Audit.QueueSize < c.Audit.BatchSize || c.Audit.BatchInterval <= 0 {
		bad("AUDIT_BATCH_SIZE must be at least 1, AUDIT_QUEUE_SIZE at least AUDIT_BATCH_SIZE, AUDIT_BATCH_INTERVAL positive")
	}
	if c.RateLimit.Enabled && (c.RateLimit.Rps <= 0 || c.RateLimit.Burst < 1) {
		bad("RATE_LIMIT_RPS and RATE_LIMIT_BURST must be positive when the rate limit is enabled")
	}
	if s := c.Storage; s.Enabled() {
		var missing []string
		if s.AccountID == "" && s.Endpoint == "" {
			missing = append(missing, "R2_ACCOUNT_ID")
		}
		if s.AccessKeyID == "" {
			missing = append(missing, "R2_ACCESS_KEY_ID")
		}
		if s.SecretAccessKey == "" {
			missing = append(missing, "R2_SECRET_ACCESS_KEY")
		}
		if s.Bucket == "" {
			missing = append(missing, "R2_BUCKET")
		}
		if len(missing) > 0 {
			bad("file storage needs all of R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET, or none of them; missing or empty: %s", strings.Join(missing, ", "))
		}
		if s.Endpoint != "" && !strings.HasPrefix(s.Endpoint, "https://") && !strings.HasPrefix(s.Endpoint, "http://") {
			bad("R2_ENDPOINT must start with https:// or http://")
		}
		if c.IsProduction() && s.Endpoint != "" && !strings.HasPrefix(s.Endpoint, "https://") {
			bad("R2_ENDPOINT must be https in production")
		}
	}
	if f := c.Figures; f.MaintenanceNoticeHours < 0 || f.MaintenanceNoticeHours > 720 || f.MaintenanceMaxHours < 1 || f.MaintenanceMaxHours > 24 ||
		f.MonthlyCapOutOfRange() {
		bad("MAINTENANCE_NOTICE_HOURS must be 0 to 720, MAINTENANCE_MAX_HOURS 1 to 24 and MAINTENANCE_MONTHLY_CAP_HOURS 1 to 720 (and at least the maximum)")
	}
	if pi := c.Figures.PowerInterval; pi != 15*time.Minute && pi != time.Hour && pi != 24*time.Hour {
		bad("POWER_INTERVAL must be 15m, 1h or 24h")
	}
	if c.Figures.AmpsDivisor <= 0 {
		bad("POWER_AMPS_DIVISOR must be more than 0")
	}
	if c.Figures.RegistryBackdateHours < 1 || c.Figures.RegistryBackdateHours > 72 {
		bad("REGISTRY_BACKDATE_HOURS must be 1 to 72")
	}
	if g := c.Figures.CheckinGapHours; g < 1 || g > 24 || 24%g != 0 {
		bad("REGISTRY_CHECKIN_GAP_HOURS must be 1, 2, 3, 4, 6, 8, 12 or 24")
	}
	if c.Response.DisputeHours < 0 || c.Response.DisputeHours > 24*60 || c.Response.AcceptanceEscalateDays < 0 || c.Response.AcceptanceEscalateDays > 365 {
		bad("DISPUTE_RESPONSE_HOURS must be 0 to 1440 and ACCEPTANCE_ESCALATE_DAYS 0 to 365 (0 turns the alert off)")
	}
	if c.Retention.NotificationDays < 30 || c.Retention.NotificationDays > 3650 {
		bad("NOTIFICATION_RETENTION_DAYS must be between 30 and 3650")
	}
	if c.Periods.CloseGraceDays < 0 || c.Periods.CloseGraceDays > 60 {
		bad("PERIOD_CLOSE_GRACE_DAYS must be between 0 and 60")
	}
	if c.SLA.TargetPercent < 0 || c.SLA.TargetPercent >= 100 {
		bad("SLA_TARGET_PERCENT must be 0 (none set) or a percentage below 100, such as 99.5")
	}
	if c.SLA.AtRiskPoints < 0 || c.SLA.AtRiskPoints > 10 {
		bad("SLA_AT_RISK_POINTS must be between 0 and 10")
	}
	if c.Fuel.LowHours < 1 || c.Fuel.LowHours > 720 {
		bad("FUEL_LOW_HOURS must be between 1 and 720")
	}
	if c.Dashboard.CacheTTL < 0 || c.Dashboard.CacheTTL > 30*time.Second {
		bad("DASHBOARD_CACHE_TTL must be between 0 and 30s so approved entries still show within a minute")
	}
	if c.Storage.MaxUploadBytes < 1<<20 || c.Storage.MaxUploadBytes > 100<<20 {
		bad("ATTACHMENT_MAX_MB must be between 1 and 100")
	}
	if c.Storage.UploadTTL < time.Minute || c.Storage.UploadTTL > time.Hour ||
		c.Storage.DownloadTTL < 10*time.Second || c.Storage.DownloadTTL > 15*time.Minute {
		bad("ATTACHMENT_UPLOAD_TTL must be 1m to 1h and ATTACHMENT_DOWNLOAD_TTL 10s to 15m")
	}
	if c.Storage.PendingTTL < time.Hour || c.Storage.Timeout <= 0 {
		bad("ATTACHMENT_PENDING_TTL must be at least 1h and R2_TIMEOUT positive")
	}
	switch c.Mail.Provider {
	case "log":
	case "resend":
		if c.Mail.ResendAPIKey == "" || c.Mail.From == "" {
			bad("MAIL_PROVIDER=resend needs RESEND_API_KEY and MAIL_FROM")
		}
	default:
		bad("MAIL_PROVIDER must be log or resend, got %q", c.Mail.Provider)
	}
	if c.Mail.RatePerSecond < 1 || c.Mail.Timeout <= 0 {
		bad("MAIL_RATE_PER_SECOND must be at least 1 and MAIL_TIMEOUT positive")
	}
	if !strings.HasPrefix(c.Mail.BaseURL, "http://") && !strings.HasPrefix(c.Mail.BaseURL, "https://") {
		bad("APP_BASE_URL must start with http:// or https://")
	}
	for _, origin := range c.CORS.AllowOrigins {
		if origin == "*" {
			bad("CORS_ALLOW_ORIGINS must list explicit origins, never *")
		}
	}
	if c.IsProduction() {
		if len(c.CORS.AllowOrigins) == 0 {
			bad("CORS_ALLOW_ORIGINS is required in production")
		}
		if !c.RateLimit.Enabled {
			bad("RATE_LIMIT_ENABLED must be true in production")
		}
		if !c.Auth.CookieSecure {
			bad("AUTH_COOKIE_SECURE must be true in production")
		}
		if c.Auth.BcryptCost < 10 {
			bad("BCRYPT_COST must be at least 10 in production")
		}
		if c.Swagger.Enabled {
			bad("SWAGGER_ENABLED must be false in production")
		}
		if c.Mail.Provider != "resend" {
			bad("MAIL_PROVIDER must be resend in production")
		}
		if !strings.HasPrefix(c.Mail.BaseURL, "https://") {
			bad("APP_BASE_URL must be https in production")
		}
	}
	return errs
}

// reader collects parse errors so Load can report them together.
type reader struct {
	lookup func(string) (string, bool)
	errs   []error
}

func (r *reader) str(key, def string) string {
	if v, ok := r.lookup(key); ok && strings.TrimSpace(v) != "" {
		return strings.TrimSpace(v)
	}
	return def
}

func (r *reader) integer(key string, def int) int {
	v := r.str(key, "")
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		r.errs = append(r.errs, fmt.Errorf("%s must be a whole number, got %q", key, v))
		return def
	}
	return n
}

func (r *reader) float(key string, def float64) float64 {
	v := r.str(key, "")
	if v == "" {
		return def
	}
	n, err := strconv.ParseFloat(v, 64)
	if err != nil {
		r.errs = append(r.errs, fmt.Errorf("%s must be a number, got %q", key, v))
		return def
	}
	return n
}

func (r *reader) boolean(key string, def bool) bool {
	v := r.str(key, "")
	if v == "" {
		return def
	}
	b, err := strconv.ParseBool(v)
	if err != nil {
		r.errs = append(r.errs, fmt.Errorf("%s must be true or false, got %q", key, v))
		return def
	}
	return b
}

func (r *reader) duration(key string, def time.Duration) time.Duration {
	v := r.str(key, "")
	if v == "" {
		return def
	}
	d, err := time.ParseDuration(v)
	if err != nil {
		r.errs = append(r.errs, fmt.Errorf("%s must be a duration such as 5s or 2m, got %q", key, v))
		return def
	}
	return d
}

func (r *reader) list(key string) []string {
	v := r.str(key, "")
	if v == "" {
		return nil
	}
	var out []string
	for _, part := range strings.Split(v, ",") {
		if p := strings.TrimSpace(part); p != "" {
			out = append(out, p)
		}
	}
	return out
}

// MonthlyCapOutOfRange reports an unusable monthly cap for planned maintenance.
func (f Figures) MonthlyCapOutOfRange() bool {
	return f.MaintenanceMonthlyCapHours < f.MaintenanceMaxHours || f.MaintenanceMonthlyCapHours > 720
}
