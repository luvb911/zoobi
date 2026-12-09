# Brand system

## 1. The mark

A rounded square in neon lime, holding a black Z drawn as three strokes with rounded
caps. The strokes are the same weight, so the letter reads as a single gesture rather
than a constructed glyph. The diagonal is the motion: money moving from one point to
another. The rounded corners are the "smooth" half of the tagline.

It is deliberately simple enough to survive being 16px in a favicon and distinctive
enough to be recognised without the wordmark.

## 2. Files

| File | Use |
|---|---|
| `web/assets/brand/zoobi-mark.svg` | Primary mark on light surfaces |
| `web/assets/brand/zoobi-mark-dark.svg` | Mark on dark surfaces |
| `web/assets/brand/zoobi-icon.svg` | Circular icon (avatar, app badge) |
| `web/assets/brand/zoobi-app-icon.svg` | 512px app icon with gradient |
| `web/favicon.svg` | Browser favicon |
| `web/assets/brand/zoobi-wordmark-dark.svg` | Mark + wordmark on dark |
| `web/assets/brand/zoobi-wordmark-light.svg` | Mark + wordmark on light |
| `web/assets/brand/zoobi-horizontal.svg` | Horizontal lockup with accent dot |
| `web/assets/brand/zoobi-mono-black.svg` | Single-colour, dark |
| `web/assets/brand/zoobi-mono-white.svg` | Single-colour, inverted |
| `web/assets/brand/zoobi-social.svg` | 400×400 social profile |

## 3. Colour

| Token | Hex | Use |
|---|---|---|
| `--lime` | `#D9FF65` | Primary accent, CTAs, positive states |
| `--black` | `#101010` | Page background |
| `--surface` | `#181818` | Cards |
| `--surface-2` | `#1F1F1F` | Nested surfaces, inputs |
| `--line` | `#2A2A2A` | Borders |
| `--white` | `#FFFFFF` | Primary text |
| `--gray` | `#A1A1AA` | Secondary text |
| `--gray-dim` | `#71717A` | Tertiary text, labels |
| `--danger` | `#FF6B5A` | Failure, destructive |
| `--warn` | `#FFC759` | Pending, attention |
| `--info` | `#7CC7FF` | Informational |
| `--success` | `#58E08C` | Completed |

Lime is an accent, never a background for large areas except the single closing CTA
block. The design is dark-first because the product is a dashboard people stare at.

## 4. Type

- **Display and UI:** Inter, weights 400–900. Headlines at 800 with `letter-spacing:
  -0.035em`, which is what makes the type feel rounded and contemporary rather than
  default.
- **Code, ids, amounts in tables:** JetBrains Mono at 400/500.
- **Scale:** `clamp()` throughout, so nothing needs a breakpoint to stay readable.
  H1 2.6–5.1rem, H2 1.9–3.1rem, body 16px, small 0.78rem.

## 5. Shape and spacing

- Radii: 10px inputs, 14px cards, 20px panels, 28px feature blocks, pill buttons.
- Spacing scale is fluid: `clamp(18px, 4vw, 40px)` for page padding.
- Borders are 1px `--line`. No shadows on cards; one large soft shadow reserved for
  modals and toasts.
- Grid: 12-column mental model, implemented as `g2`/`g3`/`g4` helpers that collapse
  to one column under 760px.

## 6. Motion

- One easing curve: `cubic-bezier(0.22, 1, 0.36, 1)`.
- Durations: 180ms for interaction, 300ms for surfaces, 700ms for scroll reveal.
- Scroll reveal is a 14px rise plus fade, once, and is disabled entirely under
  `prefers-reduced-motion`.
- No parallax, no floating decoration, no animation that delays reading.

## 7. Components

Buttons (primary/ghost/dark/danger, three sizes), badges (status-mapped), stat cards,
chart cards, tables with tabular numerals, toolbars, tabs, modals, toasts, empty
states, notices, code blocks, copy rows, sidebar shell, topbar, form fields.

Status colours are centralised in one map, so `captured` is always green and `failed`
is always red across the dashboard, admin console and docs.

## 8. Rules

- No gradients except a single radial glow behind the hero and the app icon.
- No glassmorphism.
- No stock photography.
- No fake data presented as real; sample data is always labelled.
- Charts are drawn from real arrays, and an empty array renders an empty state rather
  than a decorative flat line.
