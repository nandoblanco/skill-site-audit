# ui-audit

**Read-only, cross-agent Playwright QA and accessibility auditing skill**: crawls up to 30 same-origin pages (or audits a single page or local file) at desktop (`1440px`) and mobile (`375px`), runs WCAG A/AA/AAA axe-core, headless ARIA tree checks, keyboard focus walks, layout/runtime/broken-asset detection, design-consistency heuristics, and optional local token scans, then writes annotated screenshots, `report.md`, a self-contained `report.html`, and automatic recheck diffs.

![ui-audit preview](./assets/screenshot.png)

## Background

Pre-launch QA and accessibility sweeps across multi-page web apps usually fall into one of two failure modes:

1. Ad-hoc manual spot checks miss subtle defects across breakpoints (mobile overflow, clipped labels, focus traps, broken subresources, duplicate `<title>` tags, or leaked `undefined`/`NaN` values).
2. Unstructured agent prompts either burn tokens rewriting Playwright boilerplate every session, skip mobile checks, forget to separate confirmed violations from heuristics, or accidentally start modifying application source during a read-only review.

`ui-audit` packages a repeatable, strictly read-only audit workflow into a portable Agent Skill and standalone Node.js runner:

1. **Passive browser execution:** Blocks every non-GET/HEAD request, never submits forms or signs in, and runs deterministic checks across desktop (`1440x900`) and mobile (`375x812`) viewports in one pass.
2. **Seven structured signal groups:** Combines WCAG 2.0/2.1/2.2 A/AA/AAA axe-core scans, Playwright `ariaSnapshot()` screen-reader trees, real Tab-key walks, shared DOM clipping/overflow/runtime checks, cross-page title checks, design-scale heuristics, and optional `--src` token scans.
3. **Shareable outputs and recheck diffs:** Draws numbered severity-colored outlines on screenshots (`p<N>-desktop.jpg`, `p<N>-mobile.jpg`), embeds them into a single self-contained `report.html`, writes agent-ready `report.md` and `findings.json`, and diffs fixed, still-open, and new issues automatically on reruns.

## Features

| Feature | Details |
| :--- | :--- |
| Multi-page & single-page crawl | Crawls up to `--max` same-origin pages (default `30`, `--max 1` for single page) using `--scope path` (default) or `--scope origin`. Supports `http://`, `https://`, and local `file://` URLs. |
| Strictly read-only | Intercepts network traffic with `context.route` and aborts all requests whose method is not `GET` or `HEAD`. Never submits forms, clicks destructive controls, or edits application files. |
| Accessibility (WCAG AAA) | Runs `@axe-core/playwright` with `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`, `wcag2aaa`, and `wcag21aaa`. Explicitly separates AAA-only findings from AA failures, plus flags cross-page `duplicate-title` issues. |
| Screen-reader ARIA tree | Captures `page.locator("body").ariaSnapshot()` per page to `p<N>-a11y.txt` (with collapsible previews in `report.html`) and checks placeholder-only inputs, missing `<main>`, unnamed duplicate landmarks, missing `<h1>`, skipped heading levels, and generic/ambiguous link names. |
| Keyboard & focus walk | Presses `Tab` up to `min(focusables + 5, 80)` times at both viewports to detect `focus-stuck` traps, `focus-loop` cycles, `focus-hidden` stops, `focus-invisible` missing indicators, `positive-tabindex`, and `pointer-only` non-focusable elements. |
| Responsive & runtime checks | Detects `horizontal-overflow`, `text-clipped` (hidden overflow without ellipsis/line-clamp), `value-clipped` (`<input>`, `<select>`, `<textarea>`), `leaked-value` (`undefined`, `NaN`, `[object Object]`, `Invalid Date`, stack frames), `broken-image` (`naturalWidth === 0`), `failed-request` (HTTP 4xx/5xx), `pageerror`, and `console-error`. |
| Design consistency & source tokens | Flags desktop `type-scale`, `spacing-scale`, `radius-scale`, and `control-variants` drift. With `--src <dir>`, scans local CSS/SCSS/LESS/JS/TS/Vue/Svelte/HTML files for hard-coded colours and raw `px` sizes outside CSS custom properties. |
| Annotated reports & recheck diffs | Writes `findings.json`, `report.md`, and a standalone base64-embedded `report.html`. Rerunning into the same `--out` directory adds a Recheck section listing fixed, still-open, and new findings. |
| Optional CI gate | Exits `0` by default for interactive audits, or exits `1` when `--fail-on high|medium|low` is tripped. |

## Installation

`ui-audit` follows the open [Agent Skills](https://agentskills.io) format (`SKILL.md` + `references/` + `scripts/`) and works in OpenCode, Claude Code, Codex, Cursor, or directly from the terminal with Node.js 22.20+.

### Option 1: Install via Agent Skills CLI (Recommended)

```sh
npx skills add nandoblanco/skill-ui-audit
```

Then install Node dependencies and Chromium once inside the installed skill directory (for example, `~/.agents/skills/ui-audit` or `~/.claude/skills/ui-audit`):

```sh
npm install
npm run setup
```

### Option 2: Clone Directly into Your Skills Folder

Clone into whichever skills directory your agent reads (`~/.agents/skills/ui-audit`, `~/.claude/skills/ui-audit`, or `.agents/skills/ui-audit` inside a project):

```sh
git clone https://github.com/nandoblanco/skill-ui-audit.git ~/.agents/skills/ui-audit
cd ~/.agents/skills/ui-audit
npm install
npm run setup
```

### Option 3: Install the Standalone Runner from npm

Install the runner in your project without registering the Agent Skill:

```sh
npm install @nandoblanco/ui-audit
npx playwright install chromium
node node_modules/@nandoblanco/ui-audit/scripts/ui-audit.mjs http://localhost:3000 --max 1
```

Use Option 1 or 2 when your coding agent should also discover `SKILL.md`.

### From a Local Directory

Run the CLI directly against any local dev server, staging URL, or `file://` page without registering the skill:

```sh
node /path/to/ui-audit/scripts/ui-audit.mjs http://localhost:3000 --max 1
```

## Usage

### Migration from site-audit

The skill and npm package are now named `ui-audit`; the GitHub repository is `skill-ui-audit`. Update installed skill folders and commands to the new names. `scripts/site-audit.mjs` remains a compatibility entrypoint inside the new package. Report filenames and schemas are unchanged. The default output folder is now `.screenshots/ui-audit-<host>/`; pass an existing audit's original `--out` folder to retain its recheck baseline.

### With an AI Coding Agent

Once installed in your skills directory, ask your agent naturally:

- "Audit `http://localhost:3000` (up to 30 pages) and scan `./src` for hard-coded tokens."
- "Check this single page for accessibility, mobile overflow, and runtime issues: `https://staging.example.com/pricing`."
- "Audit the open checkout modal dialog against the dialog accessibility checklist."
- "Recheck `http://localhost:3000` into the same output folder and show what was fixed."

### Direct CLI Examples

```sh
# Crawl up to 30 pages under the start URL's folder
node scripts/ui-audit.mjs http://localhost:3000/docs/ --max 30 --out .screenshots/ui-audit

# Single-page sweep with local CSS/JS token scan
node scripts/ui-audit.mjs http://localhost:3000/ --max 1 --src ./src --out .screenshots/home-audit

# Crawl the entire origin instead of only the start path folder
node scripts/ui-audit.mjs https://example.com/app/ --scope origin --max 20

# Audit a standalone local HTML file
node scripts/ui-audit.mjs file:///path/to/index.html --out .screenshots/local-audit

# Recheck after fixes (reuse the same --out folder to generate a Fixed / Still Open / New diff)
node scripts/ui-audit.mjs http://localhost:3000/ --max 1 --src ./src --out .screenshots/home-audit

# Fail CI if any high-severity finding is present
node scripts/ui-audit.mjs http://localhost:3000/ --max 10 --fail-on high
```

## CLI Flags & Outputs

### CLI Options

| Flag | Default | Description |
| :--- | :--- | :--- |
| `<url>` | required | Target `http://`, `https://`, or `file://` URL. |
| `--max <n>` | `30` (`1` for `file://`) | Maximum number of same-origin pages to crawl. |
| `--scope path\|origin` | `path` | Restrict crawl links to the start URL's folder (`path`) or the full host (`origin`). |
| `--src <dir>` | none | Optional local source folder to scan for hard-coded colours and raw `px` declarations. |
| `--out <dir>` | `.screenshots/ui-audit-<host>/` | Directory where reports, JSON data, ARIA trees, and screenshots are written. |
| `--fail-on high\|medium\|low` | none (exit `0`) | Exit with code `1` if any finding meets or exceeds the given severity. |
| `--help`, `-h` | - | Print CLI usage and exit `0`. |

### Generated Files

| File | Purpose |
| :--- | :--- |
| `report.html` | Self-contained HTML report with embedded base64 annotated screenshots and collapsible ARIA tree previews. |
| `report.md` | Structured Markdown report designed for quick agent triage and issue tracking. |
| `findings.json` | Machine-readable findings, crawled page list, and baseline snapshot used for automatic recheck diffs. |
| `p<N>-desktop.jpg`, `p<N>-mobile.jpg` | Full-page JPEG screenshots (capped at 6000px height) with numbered severity outlines (`#d10000` high, `#c25e00` medium, `#0055cc` low). |
| `p<N>-a11y.txt` | Full Playwright `ariaSnapshot()` accessibility tree captured on desktop for each audited page. |

## How It Works (Architecture & Internals)

### 1. Passive Same-Origin Crawler (`normalize` & `context.route`)

`scripts/ui-audit.mjs` maintains a breadth-first queue starting from `<url>`. Each viewport runs in a fresh Playwright `browser.newContext()` with `selectorInitScript` injected and a `context.route("**/*", ...)` handler that aborts any request whose HTTP method is not `GET` or `HEAD`. Links discovered during the desktop pass are filtered through `normalize(href)` to enforce same-origin, `--scope`, binary-extension exclusion, and hash stripping.

### 2. Accessibility & Cross-Page Title Checks (`checkAxe` & `checkDuplicateTitles`)

`checkAxe` runs `new AxeBuilder({ page }).withTags(axeTags).analyze()` across `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`, `wcag2aaa`, and `wcag21aaa`. AAA-only violations are downgraded to `low` and tagged `AAA` so teams can distinguish AA compliance blockers from enhanced AAA targets. After the crawl finishes, `checkDuplicateTitles` groups crawled pages by trimmed `<title>` and emits `duplicate-title` (WCAG 2.4.2) whenever two or more pages share the same title.

### 3. Headless Screen-Reader Tree & Structural Checks (`checkScreenReader`)

On the desktop pass, `checkScreenReader` saves `page.locator("body").ariaSnapshot()` to `p<N>-a11y.txt` and evaluates DOM rules that standard axe WCAG tags skip: `placeholder-only-label`, `missing-main-landmark`, `duplicate-landmark`, `missing-h1`, `skipped-heading-level`, `generic-link-name`, and `ambiguous-link-name`.

### 4. Keyboard Tab Walk (`checkKeyboard`)

`checkKeyboard` snapshots computed baseline focus styles (`outline*`, `boxShadow`, `backgroundColor`, `borderColor`, `color`, `textDecorationLine`) for visible focusable controls, blurs focus to the top of the document, and presses `Tab` up to `min(total + 5, 80)` times to detect `focus-stuck`, `focus-loop`, `focus-hidden`, `focus-invisible`, and `positive-tabindex`, followed by a heuristic pass for `pointer-only` elements with `cursor: pointer`.

### 5. Layout, Clipping, Broken Assets & Runtime Health (`checkDomLayoutAndRuntime` & `runDomChecks`)

`scripts/dom-checks.mjs` exports `selectorInitScript` (`window.__saPath`) and `runDomChecks(page)` to detect document `horizontal-overflow`, `text-clipped` containers (`overflow: hidden|clip` without ellipsis or line-clamp), `value-clipped` form inputs/selects/textareas (via `scrollWidth` and canvas text measurement), and `leaked-value` strings outside `pre`/`code`. `checkDomLayoutAndRuntime` layers on visible `broken-image` checks (`img.complete && img.naturalWidth === 0`), HTTP >= 400 `failed-request` records, `pageerror` exceptions, and deduplicated `console-error` entries.

### 6. Design Consistency & Local Token Scan (`checkDesign` & `scanSource`)

`checkDesign` tallies desktop font sizes (`> 8` triggers `type-scale`), off-4px-grid spacing values (`> 2` triggers `spacing-scale`), distinct corner radii (`> 4` triggers `radius-scale`), and identically labelled buttons with divergent visual signatures (`control-variants`). When `--src` is supplied, `scanSource` recursively reads non-minified CSS/SCSS/LESS/JS/TS/Vue/Svelte/HTML files (ignoring `node_modules`, `.git`, `.backups`, `.screenshots`, `dist`, `build`, `vendor`) to flag hard-coded colours and raw `px` declarations outside custom property definitions.

### 7. Numbered Annotation, Viewport Merging & Recheck Diffing (`annotate` & `writeReports`)

`annotate` groups markers by selector, paints severity-colored outlines and non-clipping number badges, and saves JPEG screenshots. Findings matching the same `page | rule | selector | title` across desktop and mobile merge into a single record listing both viewports and marker numbers. `writeReports` compares against an existing `findings.json` in `--out` (if present) using `page | viewport | rule | selector or title` to label findings `still open` or `new` and list `fixed` items, then writes `findings.json`, `report.md`, and `report.html`.

### 8. Token Usage Breakdown

| Operation | Token Cost | Why |
| :--- | :--- | :--- |
| Full site crawl, axe AAA, ARIA tree, keyboard walk, DOM checks, and report generation | 0 LLM tokens | Runs locally in Node.js + headless Chromium via `scripts/ui-audit.mjs`. |
| Reading `SKILL.md` when triggered | ~850 tokens | Loaded on demand by the agent only when an audit task matches the skill description. |
| Reading `references/*.md` | 0 tokens unless needed | Progressive disclosure: loaded only when checking rule thresholds, dialog lifecycles, or manual boundaries. |
| Triaging `report.md` and inspecting high-severity screenshots | Depends on page count | Agent reads the generated summary and inspects only annotated screenshots for pages with findings. |

## Directory Structure

```text
ui-audit/
├── SKILL.md                          # Agent Skill instructions and triage workflow
├── README.md                         # Project documentation
├── CHANGELOG.md                      # Version history
├── LICENSE                           # MIT license
├── package.json                      # Playwright and @axe-core/playwright dependencies
├── assets/
│   └── screenshot.png                # Example self-contained HTML report preview
├── references/
│   ├── checks.md                     # Rule thresholds, severities, and false positives
│   ├── dialog-checklist.md           # Modal and drawer open-operate-close checklist
│   └── manual-boundaries.md          # Required manual review items automation cannot prove
└── scripts/
    ├── dom-checks.mjs                # Shared overflow, clipping, and leaked-value browser checks
    ├── ui-audit.mjs                  # Read-only crawler, checks, annotator, and report generator
    └── site-audit.mjs                # Legacy runner entrypoint
```

Example `findings.json` excerpt:

```json
{
  "url": "http://localhost:4173/index.html",
  "date": "2026-11-24T04:03:13.442Z",
  "pages": [
    {
      "url": "http://localhost:4173/index.html",
      "title": "Acme Workspace - Dashboard",
      "errors": [],
      "shots": { "desktop": "p1-desktop.jpg", "mobile": "p1-mobile.jpg" },
      "a11yFile": "p1-a11y.txt"
    }
  ],
  "findings": [
    {
      "id": 1,
      "page": "http://localhost:4173/index.html",
      "viewport": "desktop, mobile",
      "category": "Runtime",
      "rule": "leaked-value",
      "severity": "high",
      "title": "Leaked runtime value \"NaN\" rendered in UI",
      "selector": "body > div > div:nth-of-type(2) > strong"
    }
  ]
}
```

## Limitations & Manual Review

Automated axe-core rules and Playwright's headless `ariaSnapshot()` cover only a subset of WCAG 2.2 criteria and do not run a real screen reader (NVDA, JAWS, or VoiceOver). Zero automated findings does not certify WCAG conformance. Always pair this report with manual checks for content meaning, real screen-reader announcements, 200%/400% zoom, and multi-step interactive flows (see `references/manual-boundaries.md`).

## License

MIT
