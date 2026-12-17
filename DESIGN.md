---
version: alpha
name: Readbell
description: >
  Matte Obsidian Dark and Archival Paper Light design system for Readbell, an
  email-agnostic read-receipt, bot-filtering, push-alert, and follow-up trigger
  engine built for AI agents.
---

# Readbell Design System

## Overview

Readbell presents technical clarity with calm editorial restraint. Every surface pairs crisp `1px` hairlines and subtle luminance shifts against either **Matte Obsidian** (`#0A0B0D`) in dark mode or **Archival Paper** (`#FAF9F6`) in light mode. There are zero glossy cards, zero decorative neon glows, and zero gradient text fills. All visual hierarchy is carried by disciplined typography (`Plus Jakarta Sans` with `tabular-nums` for metrics, `JetBrains Mono` strictly for protocol snippets and live event payloads), generous negative space, and a single functional accent: **Signal Emerald**.

## Colors

The palette is locked to three neutral surface/ink tiers and one functional accent (`<= 10%` of viewport area), adapting natively via `color-scheme: light dark` and `light-dark()` with `@media (prefers-color-scheme: dark)` fallbacks.

- **Signal Emerald (`accent`):** `#047857` (light) / `#10B981` (dark) — reserved strictly for the primary CTA, active interactive indicator, and verified human-open status inside data tables and live simulator outputs.
- **Semantic Alert Amber (`amber`):** `#92400E` (light) / `#F59E0B` (dark) — restricted strictly to `reopened_after_silence` and `unopened_timeout` semantic rows inside interactive event logs and reference tables.

```yaml
colors:
  light:
    canvas: "#FAF9F6"
    surface-card: "#FFFFFF"
    surface-elevated: "#F2F0EB"
    surface-code: "#F4F3EE"
    ink: "#111318"
    muted: "#5A606D"
    hairline: "#E5E3DD"
    hairline-strong: "#CFCCC3"
    accent: "#047857"
    on-accent: "#FFFFFF"
    amber: "#92400E"
  dark:
    canvas: "#0A0B0D"
    surface-card: "#121418"
    surface-elevated: "#181B21"
    surface-code: "#0E1014"
    ink: "#F4F5F7"
    muted: "#9BA1AE"
    hairline: "#1F232B"
    hairline-strong: "#2F3542"
    accent: "#10B981"
    on-accent: "#041E14"
    amber: "#F59E0B"
```

## Typography

Two open font families only:
1. **Plus Jakarta Sans** (weights `400`, `500`, `600`, `700`) for display headlines, navigation, UI controls, and body copy. Apply `font-variant-numeric: tabular-nums` to numeric table columns, timings, and counts.
2. **JetBrains Mono** (weights `400`, `500`) strictly for MCP JSON-RPC payloads, REST snippets, CLI commands, and simulated webhook logs.

Below the hero `<h1>` and navbar wordmark, all body copy uses strictly **three scale steps**: `1.25rem` (`heading`), `1rem` (`body`), and `0.875rem` (`small`). Labels use sentence case. No text above the fold is smaller than `13px` (`0.8125rem`).

```yaml
typography:
  display-hero:
    fontFamily: Plus Jakarta Sans
    fontSize: 4rem
    fontWeight: 700
    lineHeight: 1.02
    letterSpacing: -0.035em
  section-heading:
    fontFamily: Plus Jakarta Sans
    fontSize: 1.25rem
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: -0.015em
  body:
    fontFamily: Plus Jakarta Sans
    fontSize: 1rem
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: -0.005em
  small:
    fontFamily: Plus Jakarta Sans
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.5
  code:
    fontFamily: JetBrains Mono
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.6
```

## Layout

- **Max container width:** `1160px` centered with `24px` (`1.5rem`) mobile gutters and `32px` (`2rem`) desktop gutters.
- **Top navigation:** Single compact line (`64px` height), borderless over hero at rest and separated by a `1px` hairline and backdrop tint once scrolled. Wordmark uses stronger scale/weight than menu links.
- **Hero band:** Centered monumental `<h1>` ("Know when your agent's emails get read"), `1` concise supporting line (`<= 22` words), and `1` primary CTA (`Connect your agent`), opening directly above the full-width **Interactive Readbell Workbench** above the fold. Zero `50/50` split hero, zero eyebrow kicker, zero KPI footer bar.
- **Asymmetric interactive signal simulator:** `5fr / 7fr` asymmetric split pairing interactive scenario radio/segmented buttons on the left with a live matte code well on the right.
- **Editorial comparison & capabilities:** Clean `1px` hairline-ruled `2`-column typography grid and responsive comparison table. Zero centered 3-card templates or nested card boxes.

```yaml
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  xxl: 64px
  section: 88px
```

## Elevation & Depth

Depth is communicated strictly through surface luminance stepping (`canvas` -> `surface-card` -> `surface-elevated` / `surface-code`) and crisp `1px` `hairline` / `hairline-strong` borders. Zero drop shadows, zero blur glows, zero frosted glass clutter.

## Shapes

Architectural crispness with restrained radius tokens:

```yaml
rounded:
  sm: 6px
  md: 8px
  lg: 12px
  full: 9999px
```

## Motion & Micro-interaction

Transitions animate explicit properties (`background-color`, `border-color`, `color`, `opacity`, `transform`) over `160ms` using `cubic-bezier(0.22, 1, 0.36, 1)`. Never use `transition: all`, never run idle floating loops, and honor `@media (prefers-reduced-motion: reduce)` by disabling transforms and shortening fades.

```yaml
motion:
  state-change:
    duration: 160ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
  panel-enter:
    duration: 200ms
    delay: 0ms
    timingFunction: cubic-bezier(0.22, 1, 0.36, 1)
```

## Voice & Content Strategy

- **Tone:** Direct, factual, developer-first. Lead headings with user outcomes rather than raw telemetry counts.
- **Capitalization:** Sentence case across navigation, buttons, tab labels, and table headers.
- **Punctuation hygiene:** Avoid em-dashes and spaced en-dashes in rendered UI copy. Keep lines clean and concise.
- **Copy feedback:** Clipboard actions announce concise status ("Copied" or "Copy failed") via a live region (`role="status"`).

## Components

```yaml
components:
  button-primary:
    backgroundColor: "{colors.light.accent}"
    textColor: "{colors.light.on-accent}"
    typography: "{typography.small}"
    rounded: "{rounded.md}"
    padding: 12px
    height: 44px
  workbench-shell:
    backgroundColor: "{colors.light.surface-card}"
    textColor: "{colors.light.ink}"
    typography: "{typography.code}"
    rounded: "{rounded.lg}"
    padding: 24px
  code-well:
    backgroundColor: "{colors.light.surface-code}"
    textColor: "{colors.light.ink}"
    typography: "{typography.code}"
    rounded: "{rounded.md}"
    padding: 16px
```

## Do's and Don'ts

- **Do** start every section directly with `<h1>` or `<h2>` with zero pre-heading eyebrow kickers.
- **Do** use accessible `focusgroup="tablist nomemory"` + `hidden="until-found"` for the workbench tabs, with full arrow-key JS fallback.
- **Do** use Invoker Commands (`command="--copy"`) with click fallback and `role="status"` feedback for copy buttons.
- **Don't** place decorative badges, category chips, pill tags, or numbered prefixes (`01`, `02`) above headings or inside cards.
- **Don't** wrap bordered cards inside other bordered cards.
- **Don't** use purple/indigo gradients, neon glows, or em-dashes anywhere in UI copy.
