---
name: talos-design
description: Talos frontend visual design system — a light, editorial "Airtable" theme (white canvas, dark-ink type, hairline borders, near-black primary CTAs, blue for links only). Load this BEFORE any styling or UI-component work in the Talos frontend — new components, CSS edits, layout, colors, typography, buttons, form controls — so the result matches the established system. Covers the token palette, when to use a segmented toggle vs a dropdown, button hierarchy, layout, and the do/don't rules.
---

# Talos design system

Talos's UI follows the **DESIGN-airtable** system: a light, editorial
workflow-app look — white canvas, dark-ink type, generous whitespace, hairline
borders, a near-black primary CTA, and blue reserved for links. The full source
spec (rationale, component catalog, responsive behavior) is `DESIGN-airtable.md`
next to this file. This SKILL is the operative summary for day-to-day work.

## Source of truth
- **Live tokens:** `frontend/src/styles.css` `:root` — every color, radius, and
  spacing value is a CSS variable there. **Always reference the variables; never
  hardcode a hex.** If you need a new token, add it to `:root`.
- **Full spec:** `DESIGN-airtable.md` (this folder).

## Palette (defined in `:root`)
- Surfaces: `--canvas #ffffff`, `--surface-soft #f8fafc`, `--surface-strong #e0e2e6`
- Text: `--ink #181d26` (headings + primary), `--body #333840`, `--muted`, `--faint`
- Borders: `--hairline #dddddd`, `--border-strong #9297a0`
- Action: `--primary #181d26` (near-black), `--primary-active #0d1218`, `--on-primary #ffffff`
- Accent: `--link #1b61c9` (links only), `--focus-border #458fff` (focus ring)
- Semantic: `--success`, `--warning`, `--danger`

## Rules
- **Light theme only.** White canvas, dark ink. No dark surfaces, no gradient /
  mesh / aurora backdrops.
- **Near-black is the action color, not blue.** Primary buttons and active
  selections use `--primary`. Blue (`--link`) is for links only — never the
  primary button. Keyboard focus uses a near-black ring (`--focus-border`),
  not the browser/macOS blue glow. (This is the single most common mistake
  reading Airtable's palette.)
- **Buttons:** primary = `--primary` fill + white text, `--radius-lg` (12px);
  secondary = `--canvas` + 1px `--hairline` outline, same radius. One primary
  action per view.
- **Type:** Inter (loaded in `frontend/index.html`; `system-ui` fallback). Modest
  weights — 400 for large/display sizes, 500 for headings/labels/buttons. Never
  700. Emphasis comes from size and color contrast, not weight.
- **Radius scale:** inputs/dropdowns `--radius-sm` (6px); cards/menus/waypoint
  rows `--radius-md` (10px); buttons + large cards `--radius-lg` (12px). No pill
  shapes.
- **Borders over shadows.** 1px hairline borders define structure; shadows stay
  minimal (only popovers/overlays and the zoom badge get a soft one).

## Control patterns
- **2 mutually-exclusive choices → `SegmentedControl`** (hairline-bordered toggle;
  active option = near-black fill). Currently: Sport, Units.
- **3+ choices, or options that need caveat subtext → `Dropdown`** (custom
  component, not a native `<select>`; menu items can carry a muted caveat line).
  Currently: Surface, Elevation. Triggers are borderless (transparent + soft
  hover fill); the open menu keeps a hairline border.
- Both components live in `frontend/src/App.tsx` — **reuse them**, don't hand-roll.
- **Never use a native `<select>`** (renders OS-styled chrome) or native pickers
  where a custom control is feasible.

## Layout
- **Product chrome:** `AppNav` is a full-width top bar (logo, Map / Profile tabs with
  active underline, avatar). Map is a tab — not a sidebar-branded “main” product.
  Authenticated views render inside `AppShell`, which crossfades Map and Profile panes
  without remounting the map.
- **Map view:** The sidebar is a fixed left column (`flex: 0 0 20%`, `min-width: 320px`,
  `max-width: 440px`) and is the **only** scrollable region on that view; the map fills
  the rest. A Strava-style route detail bar docks below the map canvas (not over it),
  with an optional expandable terrain elevation profile. The one allowed floating
  overlay is the compact Talos chat panel / launcher bubble in the bottom-right of the
  map canvas — don't add other floating panels.
- **Profile / Settings:** Wide centered shell (~1120px) with side breathing room, left
  sub-nav (Profile, Settings, Sign out). Identity on Profile; password + Google
  connections on Settings. Sign out uses `--danger` and a confirm dialog. Destructive
  confirm CTAs may use `--danger` fill; keep link-blue for links only.
- Prefer opacity/fade transitions for page panes (avoid `transform` on ancestors of
  `position: fixed` modals). Honor `prefers-reduced-motion`.

## Workflow when making UI changes
1. Read `frontend/src/styles.css` `:root` first; extend tokens there and
   reference them — no inline hexes.
2. Follow the control-pattern rule above (toggle vs dropdown by option count).
3. Honor the do/don'ts in `DESIGN-airtable.md` — especially: don't make link-blue
   the primary button, don't bold display type, don't add hero gradients, don't
   introduce accent colors outside the documented palette.
