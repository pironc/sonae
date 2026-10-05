---
name: sonae-design
description: >-
  Sonae frontend visual design system — light editorial "Airtable" theme plus the
  product's buttons, morph/motion, and form/error/modal rules (AuthField,
  FormErrorBanner, WipeCopy, confirm overlays). Load BEFORE any styling or
  UI-component work in the Sonae frontend — new components, CSS, layout, colors,
  typography, buttons, forms, dialogs, validation — so the result matches the
  established system.
---

# Sonae design system

Sonae's UI follows the **DESIGN-airtable** system: a light, editorial
workflow-app look — white canvas, dark-ink type, generous whitespace, hairline
borders, a near-black primary CTA, and blue reserved for links. The full source
spec (rationale, component catalog, responsive behavior) is `DESIGN-airtable.md`
next to this file (Airtable extraction; not Sonae-specific product chrome).
**This SKILL is the operative guide** for day-to-day Sonae UI work — tokens,
controls, layout, **buttons**, **motion/morph**, and **form / error / modal**
behaviour.

## Source of truth
- **Live tokens:** `frontend/src/styles.css` `:root` — every color, radius, and
  spacing value is a CSS variable there. **Always reference the variables; never
  hardcode a hex.** If you need a new token, add it to `:root`.
- **Airtable extraction:** `DESIGN-airtable.md` (this folder) — palette rationale
  and do/don'ts; form validation there is marked as a known gap — **ignore that
  gap for Sonae** and follow this skill instead.
- **Engineering / auth wiring:** `CLAUDE.md` (repo root). Design rules live
  **here**; don't fork a second design doc at the repo root.

## Palette (defined in `:root`)
- Surfaces: `--canvas #ffffff`, `--surface-soft #f8fafc`, `--surface-strong #e0e2e6`
- Text: `--ink #181d26` (headings + primary), `--body #333840`, `--muted`, `--faint`
- Borders: `--hairline #dddddd`, `--border-strong #9297a0`
- Action: `--primary #181d26` (near-black), `--primary-active #0d1218`, `--on-primary #ffffff`
- Accent: `--link #1b61c9` (links only), `--focus-border #458fff` (focus ring)
- Brand: `--logo #015d68` — the `LogoMark` mountain only; not a UI accent
- Semantic: `--success`, `--warning`, `--danger` (+ `--danger-tint` / `--danger-border`
  for banners and soft danger hovers)

## Rules
- **Light theme only.** White canvas, dark ink. No dark surfaces, no gradient /
  mesh / aurora backdrops.
- **Near-black is the action color, not blue.** Primary buttons and active
  selections use `--primary`. Blue (`--link`) is for links only — never the
  primary button. Keyboard focus uses a near-black ring (`--focus-border`),
  not the browser/macOS blue glow. (This is the single most common mistake
  reading Airtable's palette.)
- **Type:** Inter (loaded in `frontend/index.html`; `system-ui` fallback). Modest
  weights — 400 for large/display sizes, 500 for headings/labels/buttons. Never
  700. Emphasis comes from size and color contrast, not weight.
- **Radius scale:** inputs/dropdowns `--radius-sm` (6px); cards/menus/waypoint
  rows `--radius-md` (10px); buttons + large cards `--radius-lg` (12px). No pill
  shapes.
- **Borders over shadows.** 1px hairline borders define structure; shadows stay
  minimal (only popovers/overlays and the zoom badge get a soft one).

---

## Buttons (hierarchy)

One primary action per view/dialog. Prefer existing classes over new ones.

| Role | Where | Look |
| --- | --- | --- |
| **Primary** | Auth submit (`.auth-submit`), modal save (`.account-modal-save`), map primary CTAs | `--primary` fill, `--on-primary` text, `--radius-lg`, height ~36–40px. Hover → `--primary-active`. |
| **Secondary / cancel** | Modal Cancel (`.confirm-btn-cancel`), outlined secondaries | `--canvas` + 1px `--hairline`, `--ink` text. Hover → `--surface-soft`. |
| **Danger** | Sign out confirm (`.confirm-btn-danger`), destructive confirms | `--danger` fill, `--on-primary` text. Soft danger (nav Sign out): text `--danger`, hover `--danger-tint` — not a blue link. |
| **Link action** | Settings row **Edit** (`.account-inline-btn`) | No chrome; `--link` text; underline on hover. Locked (Google email): `.is-disabled` muted + hover reason bubble — not a fake primary. |
| **Google** | `.auth-google` | Outlined secondary-style control with Google mark — never the near-black primary. |
| **Busy** | Primary/danger while in flight | `disabled` + opacity ~0.5 on the **button**; optional `Spinner` to the left of the label. Label text still goes through `WipeCopy` (idle ↔ “Saving…” / “Disconnecting…”). |

**Do not:**
- Use `--link` blue as a filled primary CTA.
- Put `disabled={busy}` on `.confirm-backdrop` (global `button:disabled { opacity: 0.4 }`
  fades the gray overlay — see Modals).
- Invent a third button style when primary / secondary / danger / link covers it.

---

## Control patterns
- **2 mutually-exclusive choices → `SegmentedControl`** (hairline-bordered toggle;
  active option = near-black fill). Currently: Units (Settings only).
  Prefer `Dropdown` for 3+ options.
- **3+ choices, or options that need caveat subtext → `Dropdown`** (custom
  component, not a native `<select>`; menu items can carry a muted caveat line).
  Currently: Surface, Elevation. Triggers are borderless (transparent + soft
  hover fill); the open menu keeps a hairline border.
- Both components live in `frontend/src/App.tsx` — **reuse them**, don't hand-roll.
- **Never use a native `<select>`** (renders OS-styled chrome) or native pickers
  where a custom control is feasible.

## Layout
- **Product chrome:** `AppNav` is a full-width top bar (logo, Map / Routes / Profile
  tabs with active underline, avatar). Map covers `/` and `/route/:hash/edit`;
  **Routes** covers My Routes (`/routes`) and the route **view** page
  (`/route/:hash`). Profile is `/account`. Authenticated views render inside
  `AppShell`, which crossfades panes without remounting the map.
- **Map view:** Full-bleed MapLibre canvas under a floating toolbar (location search,
  **Create Route**, **My Routes**) and left map controls (locate me, zoom ±, reset
  north, 3D pitch). Route tools (waypoints, prefs, Ask Sonae dates) open as a
  floating panel when composing — not a permanent left column. A Strava-style route
  detail bar docks below the map canvas, with an optional expandable terrain profile.
  The other allowed floating overlay is the Sonae chat panel in the bottom-right.
  Map clicks only place waypoints while **Create Route** / edit mode is active.
  Distance/elevation **units** live in Profile → Settings (`units_pref`), not on the map.
- **Route view (`/route/:hash`):** Wide canvas shell (~1120px) with breadcrumb
  title (**My Routes / {name}** — the name is the page `h1`), left meta column
  (Edit + overflow menu, stats, creator), right map + elevation with a favourite
  **star** over the terrain graph (owners). Saving from the map opens
  `SaveRouteDialog` (name, description, privacy, favourite) before `POST /api/routes`.
  Edit goes to `/route/:hash/edit`. No photo collage until route media exists.
- **My Routes (`/routes`):** Wide soft-canvas shell (~1120px) with page title, primary
  **Create New Route** CTA, search toolbar, and a responsive card grid
  (thumbnail polyline, date, title, distance/time/gain). Cards open the view page.
  Units come from account Settings — no per-page toggle.
- **Profile / Settings:** Wide centered shell (~1120px) with side breathing room, left
  sub-nav (Profile, Settings, Sign out). Identity on Profile; **Units**
  (metric/imperial), password + Google connections on Settings. Sign out uses
  `--danger` and a confirm dialog.
- Prefer opacity/fade transitions for page panes (avoid `transform` on ancestors of
  `position: fixed` modals). Honor `prefers-reduced-motion`.

---

## Motion — things morph in, they don't pop

State changes **transition**, they don't snap. A new element that abruptly pops in
(or shoves layout around it) reads as a bug.

### How each morph appears

| Morph | Mechanism | Timing / notes |
| --- | --- | --- |
| **Text wipe** | `WipeCopy` → `.auth-wipe` `clip-path` inset left→right | `--auth-wipe-ms` **200ms** on `.auth-card` / `.confirm-dialog` / `.account-modal` / `.account-page`. Slot is full-width so short and long labels share one clock. |
| **Error banner open** | `.auth-error-slot` `grid-template-rows: 0fr → 1fr` + banner `opacity` + `margin-bottom` | ~**150ms**. Grows the form **downward** (banner above fields). First open only; later messages wipe text via `errorGen`, slot stays open. |
| **Modal card enter** | `.confirm-dialog.is-entering` → `confirm-dialog-in` (fade + slight rise/scale) | **0.22s**. Class from `useConfirmEnter`; cleared on a **~280ms timer** (not `animationend` — child WipeCopy / reduced-motion must not stick `entering`). |
| **Gray backdrop** | Static `.confirm-backdrop` | **No animation, no disabled opacity.** Instant dim for the life of the overlay. |
| **Account section** | `.account-section` → `account-section-in` | **0.28s** fade + 8px rise on Profile↔Settings. |
| **Auth title** | login↔register copy via wipe | Same `--auth-wipe-ms` clock as fields. |
| **AppShell panes** | Map ↔ Profile crossfade | Keep MapLibre mounted; opacity/fade only. |
| **Chat reply** | `StreamingText` word-by-word | **~8ms/word**, `setInterval` (not rAF — rAF freezes in hidden tabs). |
| **Row status flash** | Settings Password/Email value via `WipeCopy` | After dialog closes: “Updated” / “Link sent” ~2s, then wipe back to dots/address (`animateInitial={false}` on the steady value). |
| **Route fetch skeleton** | Static `.skeleton-bone` chrome + topo `MapLoadCover` (centered round spinner on the map) | Bones use `--surface-strong` / app radii. Cover stays until **route loaded and map idle** — no bone shimmer, no traveler highlights, no min display time. Spinner is part of `MapLoadCover` so editor / view / public share all get it. |
| **My Routes loading** | Spinner beside “My Routes”; refresh icon when idle | Click refresh to reload the list. |
| **My Routes thumb** | Baked MapTiler terrain image via `/api/routes/{hash}/thumbnail`, else SVG polyline | No waypoint markers. Bake on save stitches free-tier outdoor-v2 **raster tiles** + route line (`MAPTILER_API_KEY` server-side). Soft-fail → SVG. |

**WipeCopy rules:** Key on the displayed string (or `errorGen`). Identical copy twice
must not re-wipe. `animateInitial={false}` for status already known on load (password
dots `●●●●●●●●`, Google “Connected”). Static chrome that never changes → plain text,
not `WipeCopy`.

Always honor `@media (prefers-reduced-motion: reduce)` — wipe/enter/section animations
become instant / none.

---

## Forms, errors & modals (required product behaviour)

This is part of the design system, not an auth-only shortcut. Sign-in, register,
and every account dialog must feel identical.

### Building blocks
| Piece | File | Role |
| --- | --- | --- |
| Field chrome | `AuthField` | Label + red `*`, `aria-invalid` red border + danger focus ring, `aria-describedby` → banner |
| Enter → submit | `submitFormOnEnter` | Same path as the primary CTA (needed for `type="email"`) |
| Error banner | `FormErrorBanner` + `useFormErrorBanner` | Slot **above** the fields; opens once, then wipes text |
| Modal enter | `useConfirmEnter` | One-shot `.is-entering` on the **dialog card** only |
| Centered OAuth popup | `openCenteredPopup` | Google link window: `left`/`top` from the current browser window |

`AuthPage` inlines the same field/banner markup (predates extraction) — keep it in
sync. **`EmailDialog` is the reference** for account-modal validation + ownership.

### Validation & banner rules
1. On submit, validate **all** fields in one client-side pass before any API call.
   Light every invalid field red; one banner message (priority order for copy, all
   bad fields highlighted). Clear a field's red only when its value becomes valid
   (not on every keystroke).
2. Banner sits **above** the fields (`.auth-error-slot` morph) so the form grows
   **downward** — never nudges the submit button up. Message text uses `WipeCopy`.
   Tint: `--danger-tint` / `--danger-border` / `--danger`.
3. Banner opens once; a later different message only wipes (`errorGen`). **Never**
   clear `error` to `null` mid-submit then re-set it (collapse → re-open flicker,
   dialog jumps). Reset banner state on open, not per-submit.
4. Own `busy` / `error` **inside** the dialog — never drive banner open/close from
   parent prop churn (that remounted overlays and emptied fields).
5. If a banner is already open, **skip the busy/spinner** on retry so the dialog
   doesn't flash “Saving…” over an existing error.
6. Do **not** use a static `.auth-error.is-static` block inside a form/dialog —
   that variant is only for the top-of-page account banner.
7. Surface the banner **before** closing on success. Prefer client-side messages
   for empty/invalid fields over opaque server errors.
8. Keep field values on failure (especially passwords) — never reset the form
   because `busy` flipped.

### Modal shell & gray overlay
- Shared shell: `.confirm-dialog` + primary or danger CTA
  (`ConfirmDialog`, `PasswordDialog`, `EmailDialog`, `PasswordConfirmDialog`).
- One stable root element per modal — don't swap `<form>`↔`<div>` between states
  (remount replays the entrance).
- **Never animate `.confirm-backdrop`.**
- **Never `disabled={busy}` the backdrop.** Global `button:disabled { opacity: 0.4 }`
  fades the dimmer while the API runs, then snaps it back — the classic “gray
  blinks off/on” on “Current password is incorrect”. Guard dismiss with
  `if (!busy) onClose()`; keep `.confirm-backdrop { opacity: 1 }` even if disabled.
- Why Email “looked fine” vs password: Email’s first checks are often client-side
  and return before `busy`; password / Google step-up hit the API (and used to
  disable the backdrop). Same structure + backdrop rule for all of them.

### After-success row flashes
Password / email success **closes** the dialog; the Settings row flashes status
(“Updated” / “Link sent”) via `WipeCopy`, then returns to the steady value —
don't stack an in-modal “check your inbox” state that remounts the shell.

---

## Workflow when making UI changes
1. Read `frontend/src/styles.css` `:root` first; extend tokens there and
   reference them — no inline hexes.
2. Pick a button role from the hierarchy table — don't invent a new filled color.
3. Follow the control-pattern rule (toggle vs dropdown by option count).
4. For any new form, dialog, or validated field: copy **EmailDialog** /
   **AuthField** / **FormErrorBanner** — do not invent a second error pattern.
5. Any text that changes → `WipeCopy`; any overlay → static backdrop + one-shot
   card enter.
6. Honor the do/don'ts in `DESIGN-airtable.md` — especially: don't make link-blue
   the primary button, don't bold display type, don't add hero gradients, don't
   introduce accent colors outside the documented palette.
