# Frontend guide

Standing rules for all code under `frontend/`. Follow them without being asked. Add each new rule the owner gives here, and keep this file succinct.

**Scope:** when you edit a file, apply every rule to the whole file (text icons, native `confirm()`/`alert()`, responsiveness gaps, hand-written tables, dashboard headers, first-time usability, §7 controls, §11-§13 trust and provenance rules), and to the components a page renders for responsiveness. Don't edit other files just for these rules.

**Two portals, one app.** `frontend/` is a single React app with two permission-gated, lazily-loaded route groups: `pages/customer/` (the customer role — the monitoring portal where they also dispute, ask and accept sites) and `pages/ops/` (Coloplus administrator, field officer, operations supervisor, model administrator — entry, approval and formula management, PRD §4). Both share the same `DataTable`, `ConfirmDialog`, dashboard chrome, domain types and API base. `usePermissions()` (architecture standard §4) decides what a signed-in user sees and can do; never a separate build, and never a client-side-only check. See DECISIONS 039.

## 1. No text icons

Never use emoji, Unicode symbols or text as icons (`✅ 🔍 ⚡ ⭐ ✕ ✓ ← → ▲ ▼ ●`, an `x` or `>` for an icon, `...` as a loading indicator) in JSX, labels, headings, `toast()` or dialog strings. Currency signs, the `—` empty-cell placeholder and punctuation are typography and stay. `—` has one meaning here: _not reported_. Never replace it with a fabricated `0`, a repeated last-known value, or any other inferred number (§11).

1. **Heroicons** (`@heroicons/react`): `24/outline`, or `24/solid` for filled or active states. Check `node_modules/@heroicons/react/24/outline` before deciding one doesn't exist.
2. **Custom SVG**, only when no heroicon depicts the exact thing (a site mast, a fuel drop), never a loosely related one. Outline style: `viewBox="0 0 24 24"`, `fill="none"`, `stroke="currentColor"`, `strokeWidth={1.5}`, round caps and joins, sized with `className`. Used in more than one place? Make it a component in `src/components/icons/`.

- Size `w-4 h-4` beside text, `w-5 h-5` in headings and larger controls. Align with `inline-flex items-center gap-1.5`.
- Decorative icons get `aria-hidden="true"`. Icon-only buttons use `IconButton` (§7), which requires a `label`.
- **Loading** has three tiers — never substitute one for another:
  - **App boot, auth bootstrap, or first entry into a not-yet-loaded route chunk:** `MainLoader` (`src/components/ui/MainLoader.tsx`) — a fixed, full-screen overlay with a pulsing Coloplus logo. Used only by `RequireAuth`, `PublicOnlyRoute`, `RequireRole`, `RequireMfaSetup` and the `Suspense` fallback around each lazy portal layout in `App.tsx`. Never rendered inside a page.
  - **A page or section's first data load:** the shared skeleton system (`src/components/skeletons/`) — the base `Skeleton` block plus its composed shapes (`SkeletonStatCards`, `SkeletonListItems`, `SkeletonDetailPane`, `SkeletonCardGrid`, `SkeletonChartRow`, ...). Shape a new one to match the real layout it replaces rather than reusing a near-fit; key it off the same `.isLoading` the page's query already exposes, never a new trigger. `DataTable`'s own `loading` prop already renders shimmering skeleton rows — never additionally wrap a `DataTable` in a page-level table skeleton.
  - **A small inline wait inside content that's already on screen** (a button mid-submit, a modal's own secondary lookup, a nested per-row detail fetch): `ArrowPathIcon` with `animate-spin`, or `<Spinner />` (`src/components/ui/`) — unchanged.

## 2. Confirm key writes, and logout

Key or destructive actions — approve, publish to the customer, activate a formula version, correct or supersede an approved record, reopen a closed reporting period, deactivate a site or user, assign or resolve an incident, raise a dispute, revoke access — and logout run only after a confirm dialog. Plain saves/updates, and reading, filtering, sorting, paging, switching tabs, opening a form and marking notifications read, don't.

- `ConfirmDialog` (`src/components/ui/ConfirmDialog.tsx`) props: `open`, `title`, `description?`, `body?`, `confirmLabel`, `tone`, `icon` (a heroicon), `pending`, `maxWidth?` (`'md'` unless the body needs room), `dontAskAgainKey?`, `dontAskAgainLabel?`, `onConfirm`, `onCancel`. Name the affected record with a `ConfirmSummary` (`src/components/ui/ConfirmSummary.tsx`) in `body` — the site, period or record, never just "this item."
- `dontAskAgainKey` (a stable, page+operation-scoped string like `"ops-incidents:assign"`) offers a "don't ask me again" checkbox; once checked and confirmed, later opens for that key skip straight to `onConfirm`. Opt-in per call site, and never offered when `tone="danger"` — enforced inside the component itself, so a correction or any other irreversible action can never be silenced even by mistake.
- Tone: `success` for positive completions (approve, publish), `info` for neutral changes, `warning` for reopen/revoke/deactivate, `danger` for anything that discards or overwrites a record — red, so it always reads as irreversible at a glance.
- Logout: title "Log out?", `confirmLabel` "Log out", `tone="info"`, `icon={ArrowRightOnRectangleIcon}`.
- Never use `confirm()`, `window.confirm()` or `alert()`. Report results with the shared `toast` helper (`src/utils/toast.ts` + `src/components/ui/Toast.tsx`/`ToastViewport.tsx`, mounted once in `main.tsx`) — a custom component, not `react-hot-toast` (DECISIONS 040).
- Pattern:
  1. The button stores the pending action (`setPendingAction({ kind, item })`) instead of calling the handler.
  2. One `<ConfirmDialog>` per page reads that state. Its title says what will happen, and its body names the record.
  3. `onConfirm` runs the handler with `pending` true while the request is in flight, then the dialog closes. `onCancel` clears the state.

## 3. Responsive at every size

Every page you change or build works from a 320px phone to a wide monitor. This isn't just polish: the daily entry and incident-reporting screens in `pages/ops/` are mobile-first by requirement, not default politeness — field officers fill them in on site, on a phone (PRD §5, §6).

- **Mobile first.** Base classes are for the smallest screen. Add `sm:` (640px), `md:` (768px), `lg:` (1024px), `xl:` (1280px), `2xl:` (1536px). Don't write desktop styles and undo them with `max-*:`.
- **No horizontal page scroll.**
  - No fixed pixel widths on containers. Use `w-full` with `max-w-*`, percentages, grid or flex.
  - Give flex and grid children whose text must shrink `min-w-0`.
  - Use `truncate`, `break-words` or `line-clamp-*` on long values, and `max-w-full` on media.
- **Reflow.** Grids collapse (`grid-cols-1 sm:grid-cols-2 lg:grid-cols-3`). Control rows wrap (`flex-wrap`) or stack (`flex-col sm:flex-row`). Spacing and type scale up with the breakpoint.
- **Tables:** see §4. Don't hide a column unless its information is offered another way.
- **Touch targets** are at least 44px (`min-h-11 min-w-11`, or padding), with room between them. Nothing that matters depends on hover — a field officer on a phone must be able to do everything a desk reviewer can.
- **Modals fit the viewport.**
  - Height: `max-h-[calc(100dvh-2rem)]` (prefer `dvh` to `vh`), with an `overflow-y-auto` body.
  - Width: `w-full` up to `max-w-*`, with a margin on small screens.
  - Footer buttons stack or wrap (`Modal`'s `footer` does this).
- **Fixed chrome.**
  - Layout provides the page width, the sticky navbar and the mobile bottom nav. Don't add a page-level max-width.
  - Keep anything pinned to a screen edge clear of the bottom nav and the notch (`env(safe-area-inset-*)`).
- **Check** at about 320, 375, 768, 1024 and 1440px before calling it done: no sideways scroll, nothing overlapping or clipped, every control reachable.

## 4. Tables: DataTable

Every table uses `DataTable` (`src/components/ui/DataTable.tsx`, built on TanStack Table). Never hand-write a `<table>`.

- **Columns** are `Column<T>` (`header`, `accessor`, `cell`, `sortable`, `sortValue`, `align`, `className`). Pages don't use TanStack Table directly.
  - Define columns once with `useMemo`. When a page shows the same columns twice, share them.
  - Keep `data` stable too: a module-level `const NO_ROWS: Row[] = []`, not an inline `?? []`.
- **Server-paginated lists** pass `serverPage`, `totalServerPages` and `onPageChange`, plus `onSearchSubmit` for server search. A sortable header there only reorders the loaded rows. Local lists let `DataTable` search, sort and page in the browser.
- **Other props:** `loading`, `paginated={false}`, `getRowId`, `emptyMessage`, `searchable={false}`, `compact` (no 800px minimum width, for tables in dialogs or narrow cards), `headerActions` (toolbar filters and buttons), `rowClassName`, `onRowClick`, `stickyHeader` with `maxHeight`. A column can take `onSort`/`sortActive` for a sort the page controls, and `headerClassName` for tighter header padding.
- **The same table on every screen.** On phones it scrolls sideways inside its card. No separate mobile card layout.
- **The first column is frozen,** so it must name the row (site, ticket, incident). Never lead with a narrow column like `#` or a bare code; fold it into the name cell or put it second.
- **Roles are data (DECISIONS 091).** Never list role ids or names in the app: the administrator makes, renames and deletes roles. Spell a role with `roleLabel(user.role, user.roleName)`, build role dropdowns from `useRoleChoices()` (GET /roles), and decide what a screen shows by permission (`can(...)`), never by role id. **`roles.manage` marks the administrator; `users.manage` on its own is the people-and-sites manager (the NOC Manager).** Gate admin-only screens (Settings, the administrator's workspace group, calculation runs, the Admin portal label) on `roles.manage`, and the Users and Sites screens on `users.manage` / `sites.manage`. The server lists only the roles a person may hand out (`useRoleChoices`), so a person whose role is not in that list is read-only on the Users screens.
- **Row navigation vs. row actions.** A table whose signed-in role has no mutating action on a row (the customer's site list, ticket list) ends in a trailing, centered `ArrowRightIcon` — a real 44px tap target (`Link` when `getRowHref` is set, `button` when only `onRowClick` is) — never an empty or disabled `RowActions` menu standing in for "nothing to do here." Only that arrow opens the record's detail; the rest of the row has no click handler, so a cell's own text stays selectable and nothing else in the row fires navigation by accident. Rows with real mutating actions end in an `Actions` column (`align: 'right'`) holding `<RowActions>` (`src/components/ui/RowActions.tsx`): a three-dot button that opens a dropdown of that row's actions, no inline action buttons, an action that can't run stays in the menu disabled with a `hint`. This is the rule wherever a table exposes mutating actions to the signed-in role (`pages/ops/`: assign incident, approve entry, correct a record, deactivate a site or user). **One owner-approved exception:** on the Uptime Registry board, Mark DOWN and Mark UP are inline solid buttons (changing status is that screen's core job); every other row action there stays in the menu. The same `DataTable` and column set can serve both roles — which ending a given table gets follows from whether `usePermissions()` grants any action on that row, not a per-page stylistic choice.
- **Missing a feature?** Add it to `DataTable` as an optional prop instead of hand-writing a table. Ask first if the change is large.

## 5. Dashboards

Dashboard layouts (`pages/customer/`, `pages/ops/`) render `DashboardShell` (`src/components/dashboard/`) with a nav file per portal (`customerNav.ts`, `opsNav.ts`).

Every dashboard page starts with its own `DashboardPageHeader` (`src/components/dashboard/DashboardPageHeader.tsx`). Never hand-write an `<h1>`, banner or card header there. The look lives in that component only; change it there.

- **Eyebrow:** a small uppercase, letter-tracked label in the brand teal above the title (e.g. "PORTFOLIO INTELLIGENCE", "SITE OPERATIONS") — a `DashboardPageHeader` prop, Coloplus's own addition. The title itself stays normal case; only the eyebrow is uppercase.
- **Title:** the page's sidebar label in Title Case (`Sites`, `Reports`), so page and sidebar agree. Detail pages (a site, an incident) use their own title plus `back={{ to, label }}`.
- **Subtitle:** one sentence on every page saying what it's for. Pass a `ReactNode` for live values.
- **Actions:** primary buttons go in `actions`, on the right from 640px up.
- **Topbar** (`src/components/dashboard/Topbar.tsx`) carries a live WAT clock (`TopbarClock`, Africa/Lagos explicitly — never the browser's local zone) and the signed-in user's account menu (`AccountMenu`: avatar, name, email, Log out). Logout runs immediately today; `frontend/CLAUDE.md` §2's "logout behind a confirm dialog" rule still applies once `ConfirmDialog` exists — a known gap, not a change of the rule.
- **Filters and recency, below the header.** Every page that shows reported data (not a pure settings or admin form) carries a second row: a region/period filter, persisted across navigation, and a data-recency indicator — a dot plus "as of [time] WAT" or "Sample snapshot · [time] WAT," matched to what the environment actually is. This isn't decoration: PRD §5 requires the dashboard header to show the selected period, Africa/Lagos time zone, publication cutoff and last refresh on every data screen.
- **Uptime Registry is the landing page for every role** (owner direction): `/registry`, the first item of every Workspace group, reached by `landingRouteFor` whenever the person holds `registry.read`. It replaces the per-portal overview as the first screen only; the old overview pages stay on their own routes.
- **A site opens as a full page, not a panel** (DECISIONS 108): `/registry/:siteId` is `pages/registry/SiteReport.tsx`, the site's report for every role: a site dropdown, Day / Week / Month, the live status card with today's bar, the uptime timeline (`UptimeTimeline.tsx`: one bar per day from 00:00 to 24:00, the stretches in words), power and current (`SitePowerTrend`), the outages and the CSVs, with the old panel's tabs beside it. The forms behind the registry's actions are opened through `useRegistryFlows`, shared by the board and the page. Every place that names a site links to this page (`registrySitePath`), never a panel of its own; `/sites/:id` redirects to it. Anything new about one site becomes a tab or a section of this page.
- **An UP site is described by today, never by "since" its last change** (owner direction, DECISIONS 108): "Up all day today" or "Back up at 12:35 · 30 min down today" (`todayWords`), never "UP since 9 Dec · 2 w". DOWN and pending still say since when.
- No italics, icon tiles or per-page sizes beyond the eyebrow above.

## 6. First-time users

Every UI change and new page must be easy for someone using the app for the first time. Put UX and UI first.

- **Say what things are.** Plain-word labels, a subtitle saying what the page is for, a heading on each section.
- **Show, don't hide.** Put what people need to decide (which site, what status, who owns it) on the page, not behind a dialog or an extra click.
- **Obvious next step.** One primary action per page or section. Links look like links, and a record's name opens its detail page. A status badge is never a secret button.
- **Helpful empty states.** Say what's missing, why it matters, and give a link or button to fix it.
- **Predictable.** Reuse the shared components and patterns above so every page behaves the same way, in both portals.
- **Check** by walking the page as a newcomer: can they tell where they are, what they can do, and how to get back?

## 7. Controls

Buttons, form fields and dialogs come from the shared primitives in `src/components/ui/`. Never style a raw `<button>`, `<input>`, `<select>`, `<textarea>` or `fixed inset-0` overlay with page classes. Look changes go in the primitive; layout goes in `className`.

- **Button:** `variant` (`primary | secondary | outline | danger | ghost | link | success | info | warning`), `size` (`sm | md | lg`), `icon` with `iconPosition`, `loading` (spinner, disabled), `fullWidth`. Defaults to `type="button"`. `ButtonLink` looks the same on a router link, for navigation only.
- **IconButton:** icon-only. `icon` and `label` (required; becomes the `aria-label` and tooltip). `variant` `ghost | secondary | danger`.
- **Field:** `label`, `htmlFor`, `hint`, `error`.
- **Checkbox:** `label` and `hint` make a labelled row, and the whole row is the tap target.
- **Tabs:** an underline tab bar. `items` (`value`, `label`, optional `icon`), `value`, `onChange`, `aria-label`.
- **Input, Textarea, Select:** native controls with the shared look. `invalid` gives an error border.
- **Modal:** `title`, `subtitle`, `footer` (Cancel first, primary last; stacked on phones), `maxWidth`. Omit `onClose` for a gate that can't be dismissed. Reserved for confirmations and short, single-purpose dialogs that aren't a standalone record form (account/security actions, CSV import, closing/reopening a period, editing an existing assignment list) — these still put a form in the body with its submit button in the footer as `form="<id>"`. Render a `ConfirmDialog` outside the Modal, or its backdrop clicks close the Modal.
- **SidePanel:** a right-anchored slide-over — `eyebrow`, `title`, `subtitle` (caller composes the meta row: a location line, status badges), `headerActions` (e.g. a future "Create ticket" next to the close button), `footer` (same philosophy as Modal's), `maxWidth`. Shares its focus-trap/Escape/scroll-lock behavior with `Modal` via `dialogBehavior.ts`, so a change to that behavior is made once, not per-dialog. Two uses: reading one record's detail without leaving the list, when the row's own detail page would otherwise be the destination (frontend/CLAUDE.md §4's "clickable to the record's detail page" row convention — the panel _is_ that detail page, reachable by a real `getRowHref` link, not `onRowClick`); and, as the default, a form that creates a new, free-standing record (a ticket, incident, dispute, correction, a stored calculation run) — whether or not that record ever gets an edit view of its own (DECISIONS 069). A few older dialogs (`InviteUserModal`, `ImportSitesModal`, `EditAuditorSitesModal`, `ClosePeriodModal`) are still on `Modal` — judgment calls, not settled precedent (069) — since each acts on or extends an existing record rather than starting a free-standing new one.
- **Pointer cursor:** set globally in `src/index.css` for buttons, selects, checkboxes and radios. Disabled controls show `not-allowed`. Don't add `cursor-pointer` per element.
- **Corners are round by default,** matching the stakeholder mockup; no page currently needs the sharp-corner exception Showtime reserves for its store. If one ever does, it's a `shape="square"` prop on the primitive, recorded in `docs/DECISIONS.md`, not a page override.
- **On a dark surface** (a dark modal header, a dark hero): pass `tone="dark"` to any control on it.
- **Text in controls** is `text-base` on phones and `sm:text-sm` above, because iOS zooms into smaller text.
- **Brand tokens.** Components reference semantic Tailwind v4 theme tokens (`primary`, `primary-soft`, `warning`, `danger`, `surface`, …), never a raw hex. Tokens are seeded in `src/index.css`'s `@theme` block when the app is scaffolded, provisionally from the stakeholder mockup pending an official brand kit (DECISIONS 039): primary teal ≈ Tailwind `teal-600`/`teal-700` (soft background `teal-50`/`100`), warning = `amber-500`/`100`, danger = `red-600`/`50`, neutrals = `slate`. The Sidebar's "AT" organization avatar is the one place the customer's own red appears, borrowing the `danger` token's hue for brand identity, not to signal an actual error or warning. When the real brand kit lands, only `@theme` changes; no component touches.
- **Custom animation.** `--animate-pulse-fade` (`src/index.css`: an `@theme` token plus a bare `@keyframes pulse-fade` block) is this codebase's first hand-authored keyframe — used only by `MainLoader`'s logo. Tailwind's built-in `animate-pulse` stays the default for routine skeleton shimmer; add a new custom keyframe, registered the same way, only for a deliberate branded moment like this one, not for ordinary loading chrome.

## 8. Types

Every domain/API type lives in `src/types/<domain>.ts`: `site`, `incident`, `measurement` (power source intervals, daily summaries), `fuel`, `formula`, `report`, `ticket`, `dispute`, `user`. Never declare one inline in a component or page, and never in `services/api.ts` — that file only imports types back from `src/types/` for its own function signatures. Add a new domain file when none fits; cross-domain references import from the other domain file.

**Stays local, not moved:** `*Props` interfaces; local UI-state unions whose only job is one component's `useState` (`PendingAction`, `FormState`, tab/filter state); client-computed view types derived from already-fetched data; hardcoded static content shapes.

## 9. Barrel imports (index.ts)

Every folder under `src/components/` (plus `utils/`, `hooks/`, `types/`, `contexts/`, `constants/`, and the eagerly-loaded part of `src/pages/`) re-exports its contents through that folder's `index.ts` — not just components, every colocated helper too (`opsNav.ts`, `statusStyles.ts`, `useSiteActions.ts`, ...). A new file isn't done until its barrel export is added in the same change.

- **Cross-folder imports go through the barrel:** `from '../components'`, not `from '../components/DataTable'`.
- **Same-folder sibling imports stay direct** — the rule is about crossing folder boundaries, not internal organization.
- **`pages/index.ts` covers only eagerly-loaded top-level pages.** `pages/customer/` and `pages/ops/` are lazily loaded via `lazy(() => import('./pages/...'))` for code-splitting and intentionally bypass it.

## 10. Sitemap

No `public/sitemap.xml`. Coloplus has no public, evergreen pages — both `pages/customer/` and `pages/ops/` sit behind auth, org- and site-scoped. The whole app is disallowed in `robots.txt`. Don't add a sitemap "for consistency" with other Fusewall products; this product has the opposite shape — nothing to index.

## 11. Data trust and status language

**Up is up and down is down** (owner direction, 30 November 2026, DECISIONS 085). A site on the Uptime Registry reads UP until someone records a change, and DOWN until someone records it back up. No screen, chart, export or email shows UP as "assumed", "unconfirmed" or "not confirmed", with a dashed outline, a separate "assumed minutes" figure or a count of unreported days; the words and styles do not exist for any role. Supervisors can change anything behind the scenes through the registry's own entries and voids. For a site that is not on the registry (hand-typed reports), an overdue or missing report still shows as "Update overdue" or "Awaiting update", never as a green "Available". **PENDING CONFIRMATION is the one other status** (DECISIONS 088): a sign of an outage that is not confirmed. It is never DOWN and never an outage in any figure (its time counts as UP), it is amber and always the words ("PENDING" on a narrow hour cell), it has its own board tile and filter, and after `PENDING_STALE_MINUTES` (30) the board row and site panel highlight it as waiting a long time. It ends in **Confirm DOWN** (the real cause, DOWN from the time it was first marked, no time field) or **Mark UP**; a DOWN is never entered around it. Never read `status` as `up | down`: handle `pending_confirmation` wherever a status is spelled out.

Status is always text _and_ icon or dot alongside color, never color or a bare dot alone. A day that has not closed yet says so ("closing"), and today, still going, is shown as a day in progress wherever it appears ("Today, in progress", a hollow dot or a lighter bar, never mixed into the closed days' line); a day with no figures stays a visible gap on every chart: never interpolate, zero-fill or otherwise paper over it. The mean time to restore averages only the outages that have been restored, so a card showing it says how many that is and how many are still open; one restored outage makes it equal that outage's time. Real estimates stay labelled as such: the fuel estimate keeps its `Estimated` basis badge (§12), and an estimated series on a chart uses a visibly different line style from a measured one. **The one exception is the kW readings** (DECISIONS 086, carried to kW by 101 and 104): generated, but shown as plain readings with no basis badge, "simulated" word or special line style; their line still breaks where a slot has no reading (`powerChartPoints`).

## 12. Provenance and measurement basis

Every derived metric (not a raw passthrough) carries two independent badges, never merged into one pill: a **basis** (`Measured | Calculated | Estimated | Unavailable`) and a **review state** (`Draft | Submitted | Approved | Superseded | Disputed`). Approving a record never upgrades its basis — an approved estimate is still `Estimated`, just no longer `Draft`. Every derived metric exposes a "How calculated" affordance (`src/components/ui/`) showing input record IDs and revisions, coverage period, units, formula ID and version, parameter set and effective dates, execution time, output precision, warnings and approver. Use shared `BasisBadge` / `ReviewStateBadge` primitives everywhere a figure appears — never a one-off colored span.

## 13. Exports and reports

Every export or report surface discloses its scope, data basis, missing-data convention and time standard once per surface (a panel or banner), not repeated per row or per file: reporting scope (site IDs, region, period), data context (units, basis, observation timestamps), how missing data reads (blank, never zero or "available"), and the time standard (`Africa/Lagos · WAT (UTC+1)`). Totals exclude unavailable values while stating the count and scope excluded. Provisional, approved and reconciled are separate views and exports, never flattened into one. A screenshot is never the only way to get data out.

**A printable report view is analytics only, at its own route** (DECISIONS 096): stat cards, callouts and charts built from `components/dashboard`'s report primitives (`ReportPrintHeader`, `ReportCallouts`, `ReportBarChart`, `ReportDonutChart`, `ReportSectionHeader`) — never a `DataTable` of every row (that's what the CSV download next to it is for). It lives on its own route outside every portal layout (`pages/exports/ExportPrintView.tsx`, reached via `exportPrintPath()`), not swapped into a tab's content, so a print of it carries no sidebar, topbar or hub tab bar to hide. It opens with a letterhead (the Coloplus `Logo`, `tone="dark"`, on the app's own teal, plus "Coloplus Remote Monitoring System" and a "Generated [date time] WAT" stamp captured once on mount) that is never `print:hidden` — unlike the toolbar below it, the letterhead is the page's actual content, not UI chrome. A new report kind follows this pattern instead of re-embedding a table in a tab. A preview can exist with no CSV export behind it at all (DECISIONS 097's staff-only Operations health pack): `ReportCard.onDownload` is optional, and a card with no `onDownload` renders only its "Preview & download PDF" button, never a Download CSV button wired to nothing.

## 14. Scope and permissions

Org and site scope is enforced on every page, query, attachment and export — a copied URL must never reveal another org's or another site's data. Never fetch cross-org data and filter it client-side "for convenience"; the query is scoped server-side, and the frontend doesn't additionally rely on CSS to hide fields a response shouldn't have included. Internal-only content (draft commentary, internal notes, staff names, internal cost figures) never renders on a `pages/customer/` surface, regardless of what a shared component shows elsewhere. The registry's operating detail is not internal any more (owner direction, 30 November 2026): the generator and grid state, fuel, power and the fault behind an outage are shown to anyone who holds `registry.detail` (every role by default, the customer's people too), and what a person may change comes from the server (`canChange` on a site, the action permissions), never from the role name. Show those parts by permission, not by guessing from what the response contains, and never test for a role. Access itself is set by an administrator under Settings, Roles and access, so a permission a screen needs can be given or taken away: gate on the permission string only. The backend remains the authority; `usePermissions()` is UI convenience, not the security boundary.

## 15. Session expiry

A 401 from anywhere other than `/auth/*` means the session (the 12h PASETO cookie, no refresh) has expired or gone invalid mid-use. The one axios instance's response interceptor (`src/services/api.ts`) catches it and calls the handler `AuthContext` registers (`setSessionExpiredHandler`), which clears local session state, shows a "Your session has expired. Sign in again." toast, and flips `status` to `unauthenticated` — the same status `RequireAuth` already redirects on, so no separate redirect path exists for this case. `RequireAuth` attaches the page it redirected from as router state (`state={{ from: location }}`), and `Login` sends the user back there once fully signed in (not through the first-time MFA-enrollment detour, which only ever applies to an account that was never enrolled). `/auth/*` calls are excluded because each already owns its own 401 handling (the login form's own error, `AuthContext`'s initial `/auth/me` check) and must not be redirected out from under that.

## 16. Installable app (PWA)

DECISIONS 090: installable only, for field reporters launching from a phone home-screen icon — no offline report data or drafting. Configured in `vite.config.ts`'s `VitePWA()` call (manifest fields, `registerType: 'autoUpdate'`, default `generateSW` strategy); the manifest `<link>` and the service-worker registration script are injected into `index.html` automatically at build time, never by hand. `index.html` still carries by hand what the plugin doesn't inject: `<meta name="theme-color">` and the `apple-mobile-web-app-*` tags iOS Safari needs for a real standalone launch. The two icons (`public/pwa-192x192.png`, `public/pwa-512x512.png`) are generated from `src/assets/images/coloplus-mark-red.png` and declared `purpose: 'any'` only — not `maskable`, which needs an icon with real safe-zone padding. `vite-plugin-pwa` only runs on `npm run build`/`vite preview`, not `npm run dev`; test it there, not in dev. Swap the icons and `theme_color` here, not `Logo.tsx`, once the real brand kit lands.
