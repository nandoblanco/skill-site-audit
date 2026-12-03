# Changelog

## 1.1.0 (2026-12-03)

- Rename the Agent Skill to `ui-audit`, the GitHub repository to `skill-ui-audit`, and the npm package to `@nandoblanco/ui-audit` to clarify its frontend quality and accessibility scope.
- Make `scripts/ui-audit.mjs` the primary runner and use `.screenshots/ui-audit-<host>/` by default; retain `scripts/site-audit.mjs` as a compatibility entrypoint. Pass the previous `--out` folder to retain an existing recheck baseline.
- Update report headings and installation documentation without changing audit checks, read-only behavior, or report schemas.

## 1.0.1 (2026-12-02)

- Correct the Node.js requirement to 22.20+ across package metadata, the lockfile, skill compatibility, and installation documentation to cover the locked dependencies and Skills CLI.
- Prepare the first public npm release as `@nandoblanco/site-audit` with public access and standalone runner installation instructions. The Agent Skill name and GitHub installation command remain unchanged.

## 1.0.0 (2026-11-27)

- Initial public release of the `site-audit` Agent Skill (`SKILL.md`, `references/checks.md`, `references/dialog-checklist.md`, `references/manual-boundaries.md`, `scripts/site-audit.mjs`, `scripts/dom-checks.mjs`).
- Passive, read-only multi-page and single-page Chromium crawler (`--max`, `--scope path|origin`, `http://`, `https://`, and `file://` URL support) blocking all non-GET/HEAD requests at desktop (`1440x900`) and mobile (`375x812`).
- Seven audit categories: WCAG 2.0/2.1/2.2 A/AA/AAA via `@axe-core/playwright` (plus cross-page `duplicate-title` detection), headless Playwright `ariaSnapshot()` screen-reader trees (`p<N>-a11y.txt`) with landmark/heading/link/placeholder checks, Tab-walk keyboard focus trap/visibility checks, responsive overflow and clipped text/value checks, runtime errors (`pageerror`, `console-error`, `leaked-value`, `broken-image`, `failed-request`), desktop design-consistency heuristics, and optional `--src` local CSS/JS token scanning.
- Numbered-outline annotated screenshots (`p<N>-desktop.jpg`, `p<N>-mobile.jpg`), Markdown (`report.md`), self-contained client HTML (`report.html` with embedded base64 screenshots and ARIA tree previews), machine-readable `findings.json`, automatic recheck diffs (fixed / still open / new) when rerunning into the same `--out`, and optional CI gate via `--fail-on high|medium|low`.
