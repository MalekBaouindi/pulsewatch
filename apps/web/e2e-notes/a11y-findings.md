# PulseWatch web: accessibility audit (read-only)

Date: 2026-12-19. App served with `VITE_MOCK=1` on a private port (stopped afterwards), driven in the built-in browser.
Pages: `/`, `/signin`, `/signup`, `/s/demo`, `/s/<own page>` (operational, partial and major outage banners), `/app`, `/app/monitors/:id` (down and paused monitors), `/app/status-page`, 404.
Source was not modified.

## What was checked, and the result

| Area | Method | Result |
| --- | --- | --- |
| Text contrast, dark and light | Script computing WCAG ratio for every visible text node (4.5:1, 3:1 for large text), transitions and animations frozen first | **Pass** on all pages and all three banner states, except the gradient text in light mode (F1). Tightest: banner title in light 4.52:1, `pill-up` 4.8:1 |
| Keyboard order, skip link, focus ring | Real Tab and Shift+Tab presses | Skip link is the first stop, logo, theme toggle, form, buttons in sensible order. 2px `--focus` outline everywhere except invalid inputs (F2) |
| Dialog (Add monitor) | Real key presses | **Pass.** First field focused, Tab and Shift+Tab cycle inside, Enter submits (including from the URL field), Escape closes, focus returns to the opener, page scroll lock released. Server error `unsafe_target` appears on the URL field with `aria-invalid` and `role=alert` |
| Chart and 90-day strip | Arrow keys, Home, End | **Pass.** Both are focusable groups with an `aria-label`, arrows move the active point, a polite live region announces it |
| Mobile 360 x 740 | Viewport emulation, then reset to desktop | **Pass:** no horizontal overflow on any page, dialog turns into a bottom sheet that fits. Small targets: F6 |
| Landmarks, headings, names | DOM script | One `main`, `nav` has a label, no unnamed buttons, links or inputs, no skipped heading levels, `lang="en"`, correct viewport meta. Issues: F5, F7 |
| `prefers-reduced-motion` | **Could not be emulated** with the available tools. Static review of `base.css` | Global `@media (prefers-reduced-motion: reduce)` clamps every animation and transition to 0.001 ms. No JS-driven animation. See F8 |

Note for whoever re-runs this: in a background browser tab CSS transitions do not tick, so a theme switch looks like a contrast failure for text with `transition: color` (for example the 24h/7d/30d buttons). Freeze transitions before measuring.

## Findings

Severity: **M** = should fix before the README demo, **L** = polish.

### F1 (M) Landing page, light theme: gradient text has weak contrast at the cyan end
- Where: `/` (`users do.`, the four band numbers `1 min`, `90 days`, `0 sign-ins`, `1 command`) and the `404` on `/nope`, light theme. Class `.grad-text` in `src/styles/base.css`.
- Issue: `--grad-brand` runs `#7c5cff` to `#22d3ee`. On the light background (`#f4f6fb`) violet is about 3.9:1 but cyan is about 1.7:1. It is large text (needs 3:1), so the right-hand part of each word fails. Visible in the hero: "do." is pale blue.
- Fix: in `[data-theme='light']` override the gradient, for example `--grad-brand: linear-gradient(120deg, #5b3df5, #0a75a8);` (both ends above 4.5:1). Dark theme is fine.

### F2 (M) Invalid inputs lose their focus indicator
- Where: any invalid field, for example `/signin` after tabbing through an empty form. `src/styles/ui.css` line 74: `.input[aria-invalid='true']:focus-visible { box-shadow: 0 0 0 3px var(--down-soft); }`.
- Issue: `--down-soft` is a 13% alpha red, and the border is already red when unfocused, so focused and unfocused invalid inputs look almost the same. Fails WCAG 2.4.7 (and 2.4.13 intent) for exactly the users who most need the cue.
- Fix: use a visible ring, `box-shadow: 0 0 0 3px color-mix(in srgb, var(--down) 45%, transparent);`, or keep a solid 2px outline in `--down`.

### F3 (M) Password "Show" toggle announces badly and sits before its field
- Where: `/signin`, `/signup` (`src/pages/SignIn.tsx` line 85, `SignUp.tsx` line 89).
- Issue 1: the button has `aria-pressed` and its text changes between "Show" and "Hide". Screen readers read "Hide, toggle button, pressed", which is a double negative. Pick one pattern.
- Issue 2: the button lives in the label row, so Tab order is Email, Show, Password. The toggle is reached before the field it controls, and its name has no context.
- Fix: keep a static `aria-label="Show password"` with `aria-pressed`, or drop `aria-pressed` and keep the changing text. Add `aria-controls={id}`. Optionally move it after the input in DOM order and position it with CSS.

### F4 (L) Errors appear just from tabbing through an empty form
- Where: `/signin`. Tabbing past an untouched field marks it touched on blur and shows "Enter your email address." with an alert role.
- Issue: noisy for keyboard and screen-reader users who are only moving through the form (each blur triggers a `role=alert`).
- Fix: validate on blur only when the field has a value or was edited, and keep validate-all on submit.

### F5 (L) Two `<h1>` on the status page editor, duplicate ids
- Where: `/app/status-page`. The page title is an `h1` and the embedded preview (`StatusView`, `src/components/StatusView.tsx`) renders the user's page title as a second `h1`.
- Fix: add a `headingLevel` prop (or use `h2` when `preview` is true).
- Also: duplicate `id`s `pw-logo-g` (logo SVG gradient, appears on `/` and `/app/status-page`) and `hb-fade` (heartbeat on `/`). `url(#id)` resolves to the first match, which breaks if that one is `display:none`. Fix: build the id with `useId()` in `Logo`/`Heartbeat`.
- Also: two decorative SVGs on `/` and one on `/nope` have no `aria-hidden="true"`. Add it.

### F6 (L) Small touch targets
- Targets under 24 x 24 CSS px, the WCAG 2.5.8 minimum, or text links 20 px high with nothing around them:
  - Landing header text links "Demo", "Sign in", "GitHub" (about 20 px high).
  - "Powered by PulseWatch" on public pages (180 x 20).
  - "All monitors" back link and the URL link on the monitor detail page (20 px high).
  - Status page editor checkboxes are 18 x 18. The row label probably extends the hit area. Please confirm that the label is clickable.
- Under 44 px (AAA, best practice on phones): icon buttons are 36 x 36 (theme toggle, sign out, pause on cards, "Monitors" and "Status page" nav icons at 360 px).
- Fix: `min-height: 32px` (or padding) on those links, 40+ px for mobile icon buttons.

### F7 (L) Sticky headers may cover focused elements
- Where: `.shell-head` and `.lp-nav` are `position: sticky` (60 px, `src/styles/pages.css` lines 34 and 133), and no `scroll-padding-top` exists anywhere in the CSS.
- Issue: when Shift+Tab scrolls the page up to reveal a control, the browser can leave it under the header (WCAG 2.4.11). I could not reproduce it reliably in the embedded browser, so this is from the CSS only.
- Fix: `html { scroll-padding-top: calc(var(--header-h) + var(--s-4)); }`.

### F8 (L) Reduced motion: spinner and shimmer freeze
- `base.css` clamps all animations to 0.001 ms and one iteration. That is the right default, but the spinner (`pw-spin`) then becomes a static ring and the skeleton shimmer stops, so loading has no moving cue. Loading states are announced (`role=status`, `aria-busy`), so this is only visual.
- Fix (optional): keep the spinner under reduced motion with a slow rotation (`@media (prefers-reduced-motion: reduce) { .spinner { animation-duration: 1.6s !important; animation-iteration-count: infinite !important; } }`), or swap it for a pulsing dot.
- Not testable here: emulation of the media query was not available. Please check once in DevTools (Rendering, "Emulate prefers-reduced-motion").

### F9 (L) Colour is the only difference between uptime bars
- The 90-day strip (green, amber, red, grey) relies on colour for sighted users who cannot hover or use the keyboard (touch, colour-blind). Keyboard and screen-reader users are covered by arrow keys plus the live region.
- Fix (optional): add a pattern or a second shape for `degraded` and `outage` bars (for example a 2px top notch or a hatch), and make bars tappable on touch (tap sets the active day).

### F10 (L) Global `:focus-visible { border-radius }`
- `src/styles/base.css` sets `border-radius: var(--r-xs)` on every focused element. It can square off round or pill-shaped controls while they are focused (ring looks different from the resting shape). Cards and the Add monitor button looked fine in the pages checked, so this is low risk. Fix: remove the radius from the global rule and set `outline-offset` only.

## Verified good (no action)

- Public status banner is `role="status"` with text, not colour alone, in all three states. Icon is `aria-hidden`.
- Status badges always carry text ("Up", "Down", "Paused").
- Dialog is `role="dialog"`, `aria-modal`, labelled and described; closing returns focus to the opener.
- Inputs are labelled, hints and errors are wired through `aria-describedby`, errors use `role="alert"`, invalid fields set `aria-invalid`.
- Segmented control uses radiogroup semantics with a roving tabindex and arrow keys.
- No horizontal scroll at 360 px, bottom-sheet dialog at that width.
