---
name: "NekoFM Console"
description: "Dark-mode shadcn/ui neutral control console for NekoFM scrobble middleware, API tokens, and regex rule engine."
---

# Design System: NekoFM Console

Design system specification for **NekoFM**, a scrobble middleware dashboard (ListenBrainz / Last.fm relay, metadata rule engine, and live playback monitor) built on React 19, Tailwind CSS v4, and `shadcn/ui` (`base-nova`, `neutral` palette).

## 1. Visual Theme & Atmosphere

A quiet, dark-first technical control console built around `shadcn/ui` neutral primitives. Deep charcoal surfaces (`#0a0a0a`) paired with subtle `1px` structural hairlines (`#262626`) and elevated card surfaces (`#171717`) keep the interface focused on scrobble telemetry, API credentials, and regex rules without visual clutter, decorative gradients, or heavy drop shadows.

## 2. Color Palette & Roles

### Primary Foundation
- **Obsidian Canvas (`#0a0a0a`)**: Root application background (`--background`, `oklch(0.145 0 0)`).
- **Carbon Card (`#171717`)**: Primary surface for `Card`, `Popover`, and panel containers (`--card`, `oklch(0.205 0 0)`).
- **Graphite Surface (`#262626`)**: Secondary fill for muted blocks, code containers, table/list hover states, and secondary badges (`--secondary` / `--muted` / `--accent`, `oklch(0.269 0 0)`).
- **Hairline Border (`#262626` / `rgba(255, 255, 255, 0.10)`)**: `1px` structural borders dividing cards, headers, and list rows (`--border`).

### Accent & Interactive
- **Chalk Primary (`#e5e5e5`)**: High-contrast primary button fill and active tab indicator (`--primary`, `oklch(0.922 0 0)`), paired with **Carbon Ink (`#171717`)** foreground text (`--primary-foreground`).
- **Input Edge (`#333333` / `rgba(255, 255, 255, 0.15)`)**: Default border for `Input` and `Select` controls (`--input`).
- **Steel Ring (`#737373`)**: Keyboard focus ring (`--ring`, `oklch(0.556 0 0)`).

### Typography & Text Hierarchy
- **Alabaster Text (`#fafafa`)**: Primary headings, track titles, and active labels (`--foreground`, `oklch(0.985 0 0)`).
- **Ash Muted (`#a3a3a3`)**: Artist/release metadata, field descriptions, helper copy, and inactive tab labels (`--muted-foreground`, `oklch(0.708 0 0)`).
- **Dim Caption (`#737373`)**: Empty-state icons, subtle dividers, and disabled controls.

### Functional States
- **Signal Emerald (`#34d399` on `#052e16`)**: Active live playback indicator, saved confirmation, and applied rules.
- **Relay Amber (`#fbbf24` on `#451a03`)**: Modified scrobble status and relay-ready upstream state.
- **Destructive Red (`#ef4444` / `#f87171` on `#450a0a`)**: Dropped scrobbles, delete rule actions, and validation errors (`--destructive`).

```yaml
colors:
  background: "#0a0a0a"
  on-background: "#fafafa"
  surface: "#171717"
  on-surface: "#fafafa"
  on-surface-muted: "#a3a3a3"
  surface-container: "#262626"
  on-surface-container: "#fafafa"
  primary: "#e5e5e5"
  on-primary: "#171717"
  secondary: "#262626"
  on-secondary: "#fafafa"
  border: "#262626"
  input-border: "#333333"
  ring: "#737373"
  dim: "#737373"
  success: "#34d399"
  on-success: "#052e16"
  success-container: "#052e16"
  on-success-container: "#34d399"
  warning: "#fbbf24"
  on-warning: "#451a03"
  warning-container: "#451a03"
  on-warning-container: "#fbbf24"
  destructive: "#f87171"
  on-destructive: "#0a0a0a"
  destructive-container: "#450a0a"
  on-destructive-container: "#f87171"
```

## 3. Typography Rules

- **Primary UI Font (`Inter Variable`, sans-serif)**:
  - **App Title (`h1`)**: `20px / 28px`, weight `600`–`700`, tracking `-0.02em`.
  - **Card Title (`h2`)**: `16px / 24px`, weight `600`, tracking `-0.01em`.
  - **Section Subheading (`h3`)**: `14px / 20px`, weight `600`.
  - **Body & List Primary**: `14px / 20px`, weight `400`–`500`.
  - **Helper Copy & Metadata**: `12px / 16px`, weight `400`, `#a3a3a3`.
  - **Micro Labels / Section Overlines**: `11px / 16px`, weight `600`, uppercase, tracking `0.05em`.
- **Technical Monospace (`ui-monospace`, `SFMono-Regular`, `Menlo`, monospace)**:
  - Used strictly for API ingestion tokens, ListenBrainz endpoint URLs, regex patterns, client identifiers, and scrobble timestamps (`12px`–`13px`, tabular numerals).

Icons: Lucide

```yaml
typography:
  headline-lg:
    fontFamily: "Inter"
    fontSize: 20px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.02em
  headline-md:
    fontFamily: "Inter"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.01em
  headline-sm:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
  body-md:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
  body-sm:
    fontFamily: "Inter"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
  label-md:
    fontFamily: "Inter"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 20px
  label-sm:
    fontFamily: "Inter"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.05em
  mono-md:
    fontFamily: "JetBrains Mono"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 20px
  mono-sm:
    fontFamily: "JetBrains Mono"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
```

## 4. Component Stylings

- **App Shell & Navigation (`Tabs` with `variant="line"`)**: Minimal `56px`–`64px` top header (`NekoFM`) with a subtle bottom border, followed by horizontal line tabs (`Current Status`, `API & Tokens`, `Scrobble Rules`) with `16px` Lucide icons and a `2px` `#e5e5e5` active underline.
- **Cards (`shadcn/ui Card`)**: `#171717` background, `1px` `#262626` border, `10px` (`0.625rem` / `rounded-lg`) radius, no heavy shadow; structured with `CardHeader` (icon + title + count/status `Badge` on the left, `CardAction` controls on the right) and `CardContent`.
- **Buttons (`shadcn/ui Button`)**:
  - `default`: `#e5e5e5` fill, `#171717` text (`36px` standard height, `8px` radius).
  - `outline` / `secondary`: `#171717` or `#262626` fill with `1px` `#333333` border and `#fafafa` text.
  - `ghost` (`xs` / `icon-xs`): Used for toolbar refresh, polling toggle, and rule reorder/delete actions.
- **Inputs & Controls (`shadcn/ui Input`, `Select`, `Switch` / `Checkbox`)**: `#0a0a0a` or `#171717` surface, `1px` `#333333` border, `8px` radius, `36px` height, monospace text for tokens and regex patterns.
- **Badges (`shadcn/ui Badge`)**: Compact `20px`–`22px` height chips (`rounded-md`) for playback status (`Active` / `Idle`), scrobble disposition (`forwarded` / `modified` / `dropped`), and rule metadata (`track • regex`, `replace` / `drop`).
- **Domain Modules**:
  - **Now Playing Panel**: Single-row media telemetry with a `56x56px` muted artwork placeholder icon, track title, artist/release line, monospace client tag, and top-right 4s polling toggle + refresh action.
  - **Rule Pipeline & Live Sandbox**: Ordered list of scrobble rules divided by `1px` `#262626` hairlines (enable toggle, metadata badges, monospace pattern, reorder/delete icon buttons), paired with a 2-column Before/After live rule tester card.

## 5. Layout Principles

- **Container & Grid**: Centered desktop container (`max-w-5xl` / `1024px`) on a `1280px` reference viewport, `4px` / `8px` spacing baseline, `24px` vertical spacing (`space-y-6`) between stacked cards, and `16px`–`24px` internal card padding.
- **Multi-Column Splits**: Token management actions, upstream service cards (Last.fm / ListenBrainz), and the Live Rule Sandbox use balanced 2-column grids (`grid-cols-1 md:grid-cols-2` or `lg:grid-cols-2`) with `24px` gutters.
- **Responsive Behavior**: Collapses cleanly to a single column below `768px` with `16px` horizontal viewport padding and scrollable horizontal tabs.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  header-h: 56px
  container-max: 1024px
```

```yaml
rounded:
  sm: 6px
  DEFAULT: 8px
  md: 8px
  lg: 10px
  full: 9999px
```

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
```

## 6. Design System Notes for Stitch Generation

- **Atmosphere keywords**: Dark-mode developer console, `shadcn/ui` neutral minimalism, Obsidian Canvas (`#0a0a0a`), Carbon Card (`#171717`), Hairline Border (`#262626`), Chalk Primary (`#e5e5e5`), Inter + monospace telemetry, zero decorative gradients.
- **Core Screens**:
  1. **Current Status**: Top header + 3-tab line navigation (`Current Status` active), `Now Playing` card with Active badge and 4s polling controls, and `Recent Scrobbles` card listing recent tracks with `forwarded` / `modified` / `dropped` badges and monospace timestamps.
  2. **API & Tokens**: `Ingestion API Token` card with read-only monospace token + Copy button, ListenBrainz endpoint code block, and 2-column Regenerate / Set Custom Token actions; below it, `Upstream Forwarding Services` card with 2-column Last.fm and ListenBrainz integration cards.
  3. **Scrobble Rules**: `Scrobble Edit Rules` card with Add Rule primary button and ordered rule list (checkbox/switch, field/operator/action badges, monospace regex, up/down/delete icon buttons); below it, `Live Rule Sandbox` 2-column card with Track/Artist/Release inputs on the left and live transformed output + applied rule badges on the right.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Tabs** → `@components/tabs.html` — `tabs-horizontal`, `tabs-with-icon`
