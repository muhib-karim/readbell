---
version: 1.0
name: readBell
description: >
  Clean light-first pure white and Stripe-aligned brand red design system for
  readBell, an email-agnostic read-receipt, bot-filtering, push-alert, and
  follow-up trigger engine built for AI agents.
---

# readBell Design System

## Overview

`readBell` pairs calm editorial clarity with crisp system typography and a pure `#FFFFFF` canvas accented by `#C62828` brand red. Every surface uses subtle `1px` `#E5E7EB` / `#D1D5DB` hairlines, light surface stepping (`#FFFFFF` -> `#F8F9FA` / `#F7F7F8`), and rounded geometry (`8px` / `10px` / `14px`). There are zero decorative neon glows, zero gradient text fills, and zero external webfont dependencies.

## Colors

The palette uses a single `color-scheme: light` surface hierarchy and one brand color (`#C62828`) aligned with Stripe Checkout branding:

- **Brand Red (`brand`):** `#C62828` (hover `#A61E1E`, active `#8E1919`, soft tint `#FEF2F2`, tint border `#F5C2C2`) — reserved for primary CTAs, brand mark badge, active tabs/scenario highlights, code well accent bars, and highlighted table/plan accents.
- **Semantic Alert Amber (`amber`):** `#92400E` on `#FFFBEB` with `#FDE68A` border — used sparingly for `reopened_after_silence` and `unopened_timeout` semantic rows inside interactive event logs and architecture diagrams.

```yaml
colors:
  light:
    canvas: "#FFFFFF"
    surface-card: "#FFFFFF"
    surface-elevated: "#F8F9FA"
    surface-code: "#F7F7F8"
    ink: "#111827"
    muted: "#4B5563"
    hairline: "#E5E7EB"
    hairline-strong: "#D1D5DB"
    brand: "#C62828"
    brand-hover: "#A61E1E"
    brand-active: "#8E1919"
    brand-tint: "#FEF2F2"
    brand-tint-border: "#F5C2C2"
    on-brand: "#FFFFFF"
    amber: "#92400E"
```

## Typography

Zero external webfonts; native OS system font stacks only:
1. **System Sans (`--font-sans`):** `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Oxygen, Ubuntu, Cantarell, "Helvetica Neue", Arial, sans-serif` for display headlines, navigation, UI controls, and body copy. Apply `font-variant-numeric: tabular-nums` to numeric table columns, prices, and counts.
2. **System Mono (`--font-mono`):** `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace` for MCP JSON-RPC payloads, REST snippets, CLI commands, and simulated webhook logs.

Below the hero `<h1>` and navbar wordmark, body copy uses three scale steps: `1.25rem` (`heading`), `1rem` (`body`), and `0.875rem` (`small`). Labels use sentence case, and the product name is always written exactly as `readBell` (lowercase `r`, uppercase `B`, no space).

```yaml
typography:
  display-hero:
    fontFamily: var(--font-sans)
    fontSize: clamp(2.125rem, 4.5vw, 3.25rem)
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: -0.025em
  section-heading:
    fontFamily: var(--font-sans)
    fontSize: 1.25rem
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: -0.015em
  body:
    fontFamily: var(--font-sans)
    fontSize: 1rem
    fontWeight: 400
    lineHeight: 1.6
  small:
    fontFamily: var(--font-sans)
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.5
  code:
    fontFamily: var(--font-mono)
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.6
```

## Layout

- **Max container width:** `980px` centered with `24px` (`1.5rem`) mobile gutters and `32px` (`2rem`) desktop gutters.
- **Top navigation:** Single compact line (`64px` height) with a `3px` `#C62828` top brand rule, subtle hairline on scroll, and clean links (`Setup`, `Signals`, `Compare`, `Pricing`, `GitHub`).
- **Hero band:** Centered `<h1>` ("Email tracking for AI agents."), single supporting line, and primary CTA (`Connect your agent`), opening directly above the **Interactive readBell Workbench**.
- **Asymmetric interactive signal simulator:** `5fr / 7fr` split pairing scenario radio buttons on the left with a live code well and single-line push summary on the right.
- **Pricing & comparison:** Clean `1px` hairline-ruled 4-column comparison table and 2-column Free (`$0`) vs `readBell Pro` (`$5/mo`) cards.

```yaml
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  xxl: 56px
  section: 68px
```

## Shapes & Elevation

Crisp rounded geometry paired with subtle neutral card elevation (`0 1px 2px rgba(17, 24, 39, 0.04), 0 3px 10px rgba(17, 24, 39, 0.03)`) and `1px` `#E5E7EB` borders:

```yaml
rounded:
  sm: 8px
  md: 10px
  lg: 14px
  full: 9999px
```

## Motion & Micro-interaction

Transitions animate explicit properties (`background-color`, `border-color`, `color`, `opacity`, `transform`) over `160ms` using `cubic-bezier(0.22, 1, 0.36, 1)`. Never use `transition: all`, never run idle floating loops, and honor `@media (prefers-reduced-motion: reduce)` by disabling transforms and shortening fades.

## Components

```yaml
components:
  button-primary:
    backgroundColor: "{colors.light.brand}"
    textColor: "{colors.light.on-brand}"
    typography: "{typography.small}"
    rounded: "{rounded.md}"
    padding: 12px
    height: 44px
  workbench-shell:
    backgroundColor: "{colors.light.surface-card}"
    textColor: "{colors.light.ink}"
    typography: "{typography.code}"
    rounded: "{rounded.lg}"
    padding: 20px
  code-well:
    backgroundColor: "{colors.light.surface-code}"
    textColor: "{colors.light.ink}"
    typography: "{typography.code}"
    rounded: "{rounded.sm}"
    padding: 16px
```

## Do's and Don'ts

- **Do** write the brand name strictly as `readBell` (lowercase `r`, uppercase `B`, no space).
- **Do** keep every page, SVG, poster, and diagram anchored to `#FFFFFF` + `#C62828` + `#111827`.
- **Do** use accessible `focusgroup="tablist nomemory"` + `hidden="until-found"` for the workbench tabs, with full arrow-key JS fallback.
- **Do** use Invoker Commands (`command="--copy"`) with click fallback and `role="status"` feedback for copy buttons.
- **Don't** place decorative badges, category chips, or numbered prefixes above HTML headings.
- **Don't** use emerald/green accents, dark obsidian backgrounds, purple/indigo gradients, or external Google Fonts.
