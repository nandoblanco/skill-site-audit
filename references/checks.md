# Checks reference

What `scripts/site-audit.mjs` measures, how severity is assigned, and known false positives.

## Accessibility (axe-core, both viewports + site-wide title check)

- Tags: `wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa, wcag2aaa, wcag21aaa`.
- Severity: axe `critical` / `serious` -> `high`, `moderate` -> `medium`, `minor` -> `low`. AAA-only rules (such as `color-contrast-enhanced`) are always `low` and labelled `AAA`, meaning they pass AA.
- Up to 8 nodes per rule per page are listed; `count` holds the full total.
- `duplicate-title` (multi-page crawl only, `medium`, heuristic, WCAG 2.4.2): flags when two or more crawled pages share the exact same non-empty `<title>`.
- False positives: contrast on text over images or gradients (axe marks those `incomplete`, which the script skips, so check visually); hidden off-canvas menus exposed at only one viewport.

## Screen reader (ARIA tree + landmarks/labels, desktop only)

Captures Playwright's `page.locator("body").ariaSnapshot()` to `p<N>-a11y.txt` (and embeds a collapsible preview in `report.html`), plus structural checks that axe WCAG tags omit:

| Rule | Meaning | Severity |
| --- | --- | --- |
| `placeholder-only-label` | Visible text input or textarea relies on `placeholder` with no `<label>`, `aria-label`, `aria-labelledby`, or `title` (WCAG 3.3.2) | medium |
| `missing-main-landmark` | No visible `<main>` or `role="main"` on the page (WCAG 1.3.1, 2.4.1) | medium |
| `duplicate-landmark` | Multiple `navigation`, `complementary`, `search`, `region`, or `form` landmarks without unique accessible names (WCAG 1.3.1) | medium |
| `missing-h1` | No visible level-1 heading (heuristic) | low |
| `skipped-heading-level` | Heading level jumps downward by more than 1, e.g. `h1` -> `h3` (heuristic) | low |
| `generic-link-name` | Link accessible name is a generic phrase like "click here" or "read more" (heuristic, WCAG 2.4.4) | medium |
| `ambiguous-link-name` | Multiple links share an accessible name but point to different URLs (heuristic, WCAG 2.4.4) | medium |

Limitation: `ariaSnapshot()` inspects what the browser exposes to assistive technology; it does not run a real screen reader (NVDA or VoiceOver) or verify `aria-live` timing or spoken phrasing quality.

## Keyboard (both viewports)

Tab walk up to `min(focusables + 5, 80)` presses from the top of the page.

| Rule | Meaning | Severity |
| --- | --- | --- |
| `focus-stuck` | Focus did not move after Tab (trap) | high |
| `focus-loop` | Focus cycled back early without reaching the rest | high |
| `focus-hidden` | Focused element is off-screen or zero-size | medium |
| `focus-invisible` | No outline and no style change on focus | high |
| `positive-tabindex` | `tabindex > 0` reorders focus | medium |
| `pointer-only` | `cursor:pointer` element that is not focusable (heuristic) | medium |

False positives: `focus-invisible` on elements whose focus style is a box-shadow or background change applied to a parent wrapper; `pointer-only` on decorative cards whose inner link is already focusable. Verify by tabbing in a real browser before reporting.

## Responsive layout & clipping (both viewports)

| Rule | Meaning | Severity |
| --- | --- | --- |
| `horizontal-overflow` | Document `scrollWidth > clientWidth`; lists top-level elements extending past the viewport outside scroll containers (WCAG 1.4.10 Reflow) | high |
| `text-clipped` | Visible text element overflows its own box under `overflow: hidden` or `clip` without `text-overflow: ellipsis` or `-webkit-line-clamp` | medium |
| `value-clipped` | Rendered `<input>`, `<select>`, or `<textarea>` value overflows its available inner width or height | medium |

False positives: decorative clipped banners or custom-styled inputs with extra invisible padding. Verify visually in the annotated screenshot before escalating.

## Runtime errors, broken assets & leaked values (both viewports)

| Rule | Meaning | Severity |
| --- | --- | --- |
| `leaked-value` | Visible non-code UI text contains literal `undefined`, `NaN`, `[object Object]`, `Invalid Date`, JS error prefix, or stack frame | high |
| `broken-image` | Visible `<img src="...">` finished loading with `naturalWidth === 0` | high |
| `failed-request` | Subresource (CSS, JS, image, font, fetch) returned HTTP 4xx (`medium`) or 5xx (`high`) | high / medium |
| `pageerror` | Uncaught JavaScript exception thrown during page load | high |
| `console-error` | `console.error(...)` logged during page load (deduplicated against Chromium's `Failed to load resource` message when `failed-request` already fired) | medium |

## Design consistency (desktop only, heuristic)

| Rule | Trigger | Severity |
| --- | --- | --- |
| `type-scale` | More than 8 distinct font sizes on a page | low |
| `spacing-scale` | More than 2 margin/padding/gap values not on a 4px grid | low |
| `radius-scale` | More than 4 distinct border radii | low |
| `control-variants` | Buttons with the same label render with different height, radius, font size/weight, background, or colour | medium |

These describe drift, not hard defects. Present them as cleanup suggestions and drop any that are deliberate (primary vs secondary actions, marketing hero display type).

## Source tokens (`--src` only)

Walks `css`, `scss`, `less`, `js`, `jsx`, `ts`, `tsx`, `vue`, `svelte`, and `html` files, skipping `node_modules`, `.git`, `.backups`, `.screenshots`, `dist`, `build`, `vendor`, and `.min.` files.

- Hard-coded colours (`hardcoded-color`, `low`): 3 or more hex/rgb/hsl values outside custom property definitions and comments (JS lines only when style-related).
- Raw px (`hardcoded-px`, `low`): 5 or more px declarations in stylesheets that do not use `var()`.

False positives: projects without a token system (treat as a refactor suggestion rather than a defect), or vendored third-party CSS copied into the repo.

## Recheck keys & CI exit codes

- Findings match across runs by `page | viewport | rule | selector or title`. A changed selector (for example after a DOM restructure) appears as one fixed plus one new finding; inspect the pair before claiming a fix.
- By default `site-audit.mjs` exits `0` after writing reports so interactive audits do not fail shell pipelines. Pass `--fail-on high`, `--fail-on medium`, or `--fail-on low` to exit `1` when any finding meets or exceeds that severity.
