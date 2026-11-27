"use strict";
// Multi-page and single-page read-only site audit:
// axe-core (WCAG A/AA/AAA), headless ARIA tree + landmarks/labels, keyboard focus walk,
// responsive overflow/clipping, runtime errors/broken assets, design consistency, and optional local token scan.
// Usage: node site-audit.mjs <url> [--max 30] [--scope path|origin] [--src <dir>] [--out <dir>] [--fail-on high|medium|low]
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import fs from "fs";
import path from "path";
import { selectorInitScript, runDomChecks } from "./dom-checks.mjs";

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log([
    "Usage: node site-audit.mjs <url> [options]",
    "",
    "Options:",
    "  --max <n>                 Max same-origin pages to crawl (default: 30; 1 for file:// URLs)",
    "  --scope path|origin       Crawl under start URL folder (path, default) or whole host (origin)",
    "  --src <dir>               Optional local source folder for hard-coded color/px token scan",
    "  --out <dir>               Output folder (default: .screenshots/site-audit-<host>/)",
    "  --fail-on high|medium|low Exit with code 1 if any finding meets or exceeds severity (default: exit 0)",
    "  --help, -h                Show this help"
  ].join("\n"));
  process.exit(0);
}

const startUrl = args.find(function (a) { return /^(https?|file):\/\//i.test(a); });
if (!startUrl) {
  console.error("Usage: node site-audit.mjs <url> [--max 30] [--scope path|origin] [--src <dir>] [--out <dir>] [--fail-on high|medium|low]");
  process.exit(1);
}
function flag(name, def) { const i = args.indexOf(name); return i > -1 ? args[i + 1] : def; }
const isFile = /^file:\/\//i.test(startUrl);
const maxPages = isFile ? 1 : Number(flag("--max", 30));
const srcDir = flag("--src", null);
const failOn = flag("--fail-on", null);
if (failOn && !/^(high|medium|low)$/.test(failOn)) {
  console.error("Invalid --fail-on value: " + failOn + " (expected high, medium, or low)");
  process.exit(1);
}
const parsedStart = new URL(startUrl);
const origin = parsedStart.origin;
const scopePrefix = flag("--scope", "path") === "origin" ? origin + "/" : startUrl.split(/[?#]/)[0].replace(/[^/]*$/, "");
const defaultSlug = isFile
  ? path.basename(decodeURIComponent(parsedStart.pathname)).replace(/[^a-z0-9]+/gi, "-")
  : parsedStart.host.replace(/[^a-z0-9]+/gi, "-");
const outDir = path.resolve(flag("--out", path.join(".screenshots", "site-audit-" + (defaultSlug || "local"))));
fs.mkdirSync(outDir, { recursive: true });

const viewports = [{ name: "desktop", width: 1440, height: 900 }, { name: "mobile", width: 375, height: 812 }];
const axeTags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "wcag2aaa", "wcag21aaa"];
const findings = [];
const pages = [];
const ariaTrees = new Map();

const browser = await chromium.launch();
const queue = [isFile ? startUrl : normalize(startUrl)];
const seen = new Set(queue);
while (queue.length && pages.length < maxPages) {
  const url = queue.shift();
  const pageInfo = { url, title: "", errors: [], shots: {}, a11yFile: null };
  pages.push(pageInfo);
  for (const vp of viewports) {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    await context.addInitScript(selectorInitScript);
    await context.route("**/*", function (route) {
      const method = route.request().method();
      return method === "GET" || method === "HEAD" ? route.continue() : route.abort();
    });
    const page = await context.newPage();
    const vpRuntime = [];
    page.on("pageerror", function (e) { pageInfo.errors.push(vp.name + ": " + e.message); vpRuntime.push({ kind: "pageerror", msg: e.message }); });
    page.on("console", function (m) { if (m.type() === "error") { pageInfo.errors.push(vp.name + ": " + m.text()); vpRuntime.push({ kind: "console-error", msg: m.text() }); } });
    page.on("response", function (res) {
      if (res.status() < 400) return;
      const req = res.request();
      if (req.resourceType() === "document" && res.url() === url) return;
      vpRuntime.push({ kind: "failed-request", status: res.status(), type: req.resourceType(), url: res.url() });
    });
    try {
      const res = await page.goto(url, { waitUntil: "networkidle", timeout: 30000 });
      if (!isFile && (!res || !res.ok())) throw new Error("HTTP " + (res ? res.status() : "no response"));
    } catch (e) {
      pageInfo.errors.push(vp.name + ": " + e.message);
      await context.close();
      continue;
    }
    pageInfo.title = await page.title();
    if (vp.name === "desktop" && !isFile && maxPages > 1) {
      const links = await page.$$eval("a[href]", function (as) { return as.map(function (a) { return a.href; }); });
      for (const link of links) {
        const n = normalize(link);
        if (n && !seen.has(n)) { seen.add(n); queue.push(n); }
      }
    }
    const local = [];
    function add(f) { local.push(Object.assign({ page: url, viewport: vp.name }, f)); }
    await checkAxe(page, add);
    if (vp.name === "desktop") await checkScreenReader(page, pageInfo, add);
    await checkKeyboard(page, add);
    await checkDomLayoutAndRuntime(page, vpRuntime, add);
    if (vp.name === "desktop") await checkDesign(page, add);
    await annotate(page, pageInfo, vp, local);
    findings.push(...local);
    await context.close();
  }
  console.log("Audited " + pages.length + ": " + url);
}
await browser.close();

// Deduplicate findings that fire on the same element across desktop and mobile.
const merged = new Map();
for (const f of findings) {
  const k = [f.page, f.rule, f.selector || "", f.title].join(" | ");
  const prev = merged.get(k);
  if (prev) { prev.viewport += ", " + f.viewport; prev.marks = (prev.marks || []).concat(f.marks || []); }
  else merged.set(k, f);
}
findings.length = 0;
findings.push(...merged.values());
checkDuplicateTitles();
if (srcDir) scanSource(path.resolve(srcDir));
writeReports();

if (failOn) {
  const sevOrder = { high: 0, medium: 1, low: 2 };
  const threshold = sevOrder[failOn];
  const tripped = findings.some(function (f) { return sevOrder[f.severity] <= threshold; });
  if (tripped) process.exit(1);
}

function normalize(href) {
  try {
    const u = new URL(href);
    if (u.origin !== origin || !u.href.startsWith(scopePrefix)) return null;
    if (/\.(pdf|zip|jpe?g|png|gif|svg|webp|mp4|mp3|docx?|xlsx?|pptx?)$/i.test(u.pathname)) return null;
    u.hash = "";
    return u.href;
  } catch (e) { return null; }
}

async function checkAxe(page, add) {
  let results;
  try {
    results = await new AxeBuilder({ page }).withTags(axeTags).analyze();
  } catch (e) {
    add({ category: "Accessibility", rule: "axe-error", severity: "low", title: "axe scan failed", problem: e.message, why: "The automated accessibility scan could not run on this page.", fix: "Rerun the audit; check for CSP or script errors." });
    return;
  }
  const sev = { critical: "high", serious: "high", moderate: "medium", minor: "low" };
  for (const v of results.violations) {
    const aaaOnly = v.tags.some(function (t) { return /aaa$/.test(t); }) && !v.tags.some(function (t) { return /^wcag2\d?a{1,2}$/.test(t); });
    const wcag = v.tags.filter(function (t) { return /^wcag\d{3,}$/.test(t); }).map(function (t) { return t.replace("wcag", "").split("").join("."); });
    for (const node of v.nodes.slice(0, 8)) {
      add({
        category: "Accessibility",
        rule: v.id,
        severity: aaaOnly ? "low" : (sev[v.impact] || "medium"),
        level: aaaOnly ? "AAA" : "A/AA",
        wcag: wcag.join(", "),
        title: v.help,
        selector: node.target.flat().join(" "),
        snippet: node.html.slice(0, 300),
        problem: node.failureSummary.split("\n").map(function (s) { return s.trim(); }).filter(Boolean).join("; ").replace(/:;/g, ":"),
        why: v.description + (aaaOnly ? " (fails AAA, passes AA)" : ""),
        fix: "See " + v.helpUrl,
        count: v.nodes.length
      });
    }
  }
}

async function checkScreenReader(page, pageInfo, add) {
  let tree = "";
  try {
    tree = await page.locator("body").ariaSnapshot();
    const file = "p" + pages.length + "-a11y.txt";
    fs.writeFileSync(path.join(outDir, file), tree + "\n");
    pageInfo.a11yFile = file;
    ariaTrees.set(pageInfo.url, tree);
  } catch (e) {
    add({ category: "Screen reader", rule: "aria-snapshot-error", severity: "low", title: "ARIA snapshot failed", problem: e.message, why: "Could not capture the browser accessibility tree.", fix: "Inspect the page for DOM/iframe errors and rerun." });
  }
  const sr = await page.evaluate(function () {
    function vis(el) {
      if (el.closest("[aria-hidden='true'], [hidden]")) return false;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      const cs = getComputedStyle(el);
      return cs.visibility !== "hidden" && cs.display !== "none";
    }
    function labelledBy(el) {
      const ids = (el.getAttribute("aria-labelledby") || "").trim().split(/\s+/).filter(Boolean);
      return ids.map(function (id) { const t = document.getElementById(id); return t ? t.textContent.trim() : ""; }).filter(Boolean).join(" ");
    }
    function nameOf(el) {
      const by = labelledBy(el);
      if (by) return by;
      const al = (el.getAttribute("aria-label") || "").trim();
      if (al) return al;
      let txt = (el.innerText || "").trim();
      if (!txt) {
        const img = el.querySelector("img[alt]");
        if (img) txt = (img.getAttribute("alt") || "").trim();
      }
      return txt.replace(/\s+/g, " ");
    }
    const placeholderOnly = [];
    document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]):not([type=checkbox]):not([type=radio]), textarea").forEach(function (el) {
      if (placeholderOnly.length >= 8 || !vis(el)) return;
      const ph = (el.getAttribute("placeholder") || "").trim();
      if (!ph) return;
      const hasLabel = (el.labels && el.labels.length > 0) || Boolean(labelledBy(el)) || Boolean((el.getAttribute("aria-label") || "").trim()) || Boolean((el.getAttribute("title") || "").trim());
      if (!hasLabel) placeholderOnly.push({ selector: window.__saPath(el), html: el.outerHTML.slice(0, 200), ph });
    });
    const hasMain = Array.from(document.querySelectorAll("main, [role='main']")).some(vis);
    const lmMap = {};
    const lmSpecs = [
      ["navigation", "nav, [role='navigation']"],
      ["complementary", "aside, [role='complementary']"],
      ["search", "search, [role='search']"],
      ["region", "[role='region'], section[aria-label], section[aria-labelledby]"],
      ["form", "[role='form'], form[aria-label], form[aria-labelledby]"]
    ];
    lmSpecs.forEach(function (pair) {
      const role = pair[0];
      const list = Array.from(document.querySelectorAll(pair[1])).filter(vis).map(function (el) {
        const n = (labelledBy(el) || el.getAttribute("aria-label") || "").trim();
        return { selector: window.__saPath(el), name: n };
      });
      if (list.length > 1) {
        const seenLm = new Set();
        const bad = [];
        list.forEach(function (item) {
          const k = item.name.toLowerCase();
          if (!k || seenLm.has(k)) bad.push(item);
          if (k) seenLm.add(k);
        });
        if (bad.length) lmMap[role] = { total: list.length, bad: bad, all: list };
      }
    });
    const headings = [];
    document.querySelectorAll("h1, h2, h3, h4, h5, h6, [role='heading']").forEach(function (el) {
      if (!vis(el)) return;
      const lvl = el.hasAttribute("aria-level") ? Number(el.getAttribute("aria-level")) : Number(el.tagName.slice(1));
      if (lvl >= 1 && lvl <= 6) headings.push({ level: lvl, text: nameOf(el).slice(0, 80), selector: window.__saPath(el), html: el.outerHTML.slice(0, 200) });
    });
    const skipped = [];
    for (let i = 1; i < headings.length; i++) {
      if (headings[i].level > headings[i - 1].level + 1 && skipped.length < 5) {
        skipped.push({ from: headings[i - 1].level, to: headings[i].level, selector: headings[i].selector, html: headings[i].html, text: headings[i].text });
      }
    }
    const genericRe = /^(click here|here|read more|more|learn more|details|link|view|view more|info|go|see more)$/;
    const genericLinks = [];
    const byLinkName = {};
    document.querySelectorAll("a[href]").forEach(function (a) {
      if (!vis(a)) return;
      const nm = nameOf(a);
      const low = nm.toLowerCase();
      if (!low) return;
      if (genericRe.test(low)) {
        if (genericLinks.length < 8) genericLinks.push({ name: nm, selector: window.__saPath(a), html: a.outerHTML.slice(0, 200) });
        return;
      }
      if (!byLinkName[low]) byLinkName[low] = { name: nm, urls: new Map() };
      if (!byLinkName[low].urls.has(a.href)) byLinkName[low].urls.set(a.href, { selector: window.__saPath(a), html: a.outerHTML.slice(0, 200) });
    });
    const ambiguousLinks = Object.values(byLinkName).filter(function (g) { return g.urls.size > 1; }).slice(0, 6).map(function (g) {
      const items = Array.from(g.urls.entries());
      return { name: g.name, urls: items.map(function (x) { return x[0]; }), selectors: items.map(function (x) { return x[1].selector; }), html: items[0][1].html };
    });
    return { placeholderOnly, hasMain, dupLandmarks: lmMap, hasH1: headings.some(function (h) { return h.level === 1; }), headingCount: headings.length, skipped, genericLinks, ambiguousLinks };
  });
  for (const p of sr.placeholderOnly) add({ category: "Screen reader", rule: "placeholder-only-label", severity: "medium", level: "A/AA", wcag: "3.3.2", title: "Input relies on placeholder instead of a label", selector: p.selector, snippet: p.html, problem: "Field uses placeholder=\"" + p.ph + "\" with no associated <label>, aria-label, or aria-labelledby.", why: "Placeholders disappear as soon as users type and are inconsistent across screen readers (WCAG 3.3.2 Labels or Instructions).", fix: "Add a visible <label for=\"...\"> linked to this input's id." });
  if (!sr.hasMain) add({ category: "Screen reader", rule: "missing-main-landmark", severity: "medium", level: "A/AA", wcag: "1.3.1", title: "Page has no <main> landmark", problem: "No visible <main> or role=\"main\" element was found.", why: "Screen reader users rely on landmarks to jump directly to the main content (WCAG 1.3.1, 2.4.1).", fix: "Wrap the primary page content in a single <main> element." });
  for (const role of Object.keys(sr.dupLandmarks)) {
    const d = sr.dupLandmarks[role];
    add({ category: "Screen reader", rule: "duplicate-landmark", severity: "medium", level: "A/AA", wcag: "1.3.1", title: d.total + " \"" + role + "\" landmarks without unique names", selector: d.bad[0].selector, selectors: d.all.map(function (x) { return x.selector; }), problem: "Multiple " + role + " landmarks are missing distinct aria-label or aria-labelledby names.", why: "Screen readers announce duplicate unnamed landmarks identically, making landmark navigation confusing.", fix: "Give each <" + (role === "navigation" ? "nav" : role) + "> a short unique aria-label (e.g. \"Primary\", \"Footer\")." });
  }
  if (!sr.hasH1) add({ category: "Screen reader", rule: "missing-h1", severity: "low", heuristic: true, title: "Page has no level-1 heading (<h1>)", problem: "Found " + sr.headingCount + " headings, none at level 1.", why: "Screen reader users often jump to the <h1> to orient themselves on a new page.", fix: "Use one <h1> for the main page title." });
  for (const s of sr.skipped) add({ category: "Screen reader", rule: "skipped-heading-level", severity: "low", heuristic: true, title: "Heading level jumps from h" + s.from + " to h" + s.to, selector: s.selector, snippet: s.html, problem: "Heading \"" + s.text + "\" skips level h" + (s.from + 1) + ".", why: "Skipped heading levels make the screen-reader document outline harder to follow.", fix: "Use sequential heading levels (h1 -> h2 -> h3) and style sizes with CSS." });
  for (const g of sr.genericLinks) add({ category: "Screen reader", rule: "generic-link-name", severity: "medium", heuristic: true, wcag: "2.4.4", level: "A/AA", title: "Generic link text \"" + g.name + "\"", selector: g.selector, snippet: g.html, problem: "Link's accessible name is only \"" + g.name + "\" with no destination context.", why: "In a screen reader's link list, generic links are indistinguishable (WCAG 2.4.4 Link Purpose).", fix: "Use descriptive link text (e.g. \"Read full accessibility guide\") or add context with aria-label." });
  for (const a of sr.ambiguousLinks) add({ category: "Screen reader", rule: "ambiguous-link-name", severity: "medium", heuristic: true, wcag: "2.4.4", level: "A/AA", title: "Links named \"" + a.name + "\" point to different URLs", selector: a.selectors[0], selectors: a.selectors, snippet: a.html, problem: a.urls.length + " links share the name \"" + a.name + "\" but go to different destinations: " + a.urls.slice(0, 3).join(", "), why: "Screen reader users navigating by link name cannot tell which destination each link opens (WCAG 2.4.4).", fix: "Give each link a distinct accessible name that identifies its destination." });
}

async function checkKeyboard(page, add) {
  const total = await page.evaluate(function () {
    const sel = "a[href], button, input, select, textarea, summary, iframe, [tabindex], [contenteditable='true']";
    const props = ["outlineStyle", "outlineWidth", "outlineColor", "boxShadow", "backgroundColor", "borderColor", "color", "textDecorationLine"];
    window.__saBase = new Map();
    window.__saProps = props;
    let count = 0;
    document.querySelectorAll(sel).forEach(function (el) {
      const r = el.getBoundingClientRect();
      if (el.disabled || el.tabIndex < 0 || !r.width || !r.height) return;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden") return;
      window.__saBase.set(el, props.map(function (p) { return cs[p]; }).join("|"));
      count++;
    });
    return count;
  });
  await page.evaluate(function () { if (document.activeElement) document.activeElement.blur(); window.scrollTo(0, 0); });
  const visited = [];
  const reported = new Set();
  for (let i = 0; i < Math.min(total + 5, 80); i++) {
    await page.keyboard.press("Tab");
    const info = await page.evaluate(function () {
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const now = window.__saProps.map(function (p) { return cs[p]; }).join("|");
      const base = window.__saBase.get(el);
      const ring = cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0;
      return {
        selector: window.__saPath(el),
        html: el.outerHTML.slice(0, 200),
        tabindex: el.tabIndex,
        hidden: !r.width || !r.height || r.right < 0 || r.bottom < 0 || cs.opacity === "0",
        noIndicator: base !== undefined ? now === base && !ring : !ring && cs.boxShadow === "none"
      };
    });
    if (!info) break;
    const last = visited[visited.length - 1];
    if (visited.length && info.selector === visited[0] && visited.length > 1) break;
    if (last === info.selector) {
      add({ category: "Keyboard", rule: "focus-stuck", severity: "high", title: "Keyboard focus gets stuck", selector: info.selector, snippet: info.html, problem: "Pressing Tab does not move focus away from this element.", why: "Keyboard users cannot reach the rest of the page (WCAG 2.1.2 No Keyboard Trap).", fix: "Remove key handlers that cancel Tab, or move focus on intentionally." });
      break;
    }
    if (visited.includes(info.selector)) {
      add({ category: "Keyboard", rule: "focus-loop", severity: "high", title: "Keyboard focus loops before reaching the whole page", selector: info.selector, snippet: info.html, problem: "Tab cycles back to an earlier element after " + visited.length + " stops, out of about " + total + " focusable elements.", why: "Part of the page may be unreachable by keyboard (WCAG 2.1.2).", fix: "Only trap focus inside an open modal, and release it when the modal closes." });
      break;
    }
    visited.push(info.selector);
    if (reported.has(info.selector)) continue;
    reported.add(info.selector);
    if (info.hidden) add({ category: "Keyboard", rule: "focus-hidden", severity: "medium", title: "Focus lands on an invisible element", selector: info.selector, snippet: info.html, problem: "A Tab stop has no visible size or sits off screen.", why: "Keyboard users lose track of where they are (WCAG 2.4.7, 2.4.11).", fix: "Hide it with display:none / hidden / inert, or make it visible when focused (skip links)." });
    else if (info.noIndicator) add({ category: "Keyboard", rule: "focus-invisible", severity: "high", title: "No visible focus indicator", selector: info.selector, snippet: info.html, problem: "Nothing about this element changes visually when it receives keyboard focus.", why: "Keyboard users cannot see where they are (WCAG 2.4.7 Focus Visible).", fix: "Add a :focus-visible style, e.g. outline: 2px solid currentColor; outline-offset: 2px." });
    if (info.tabindex > 0) add({ category: "Keyboard", rule: "positive-tabindex", severity: "medium", title: "Positive tabindex changes the Tab order", selector: info.selector, snippet: info.html, problem: "tabindex=\"" + info.tabindex + "\" forces this element ahead of the natural order.", why: "Focus order no longer matches the visual order (WCAG 2.4.3).", fix: "Use tabindex=\"0\" or none and reorder the DOM instead." });
  }
  const clickables = await page.evaluate(function () {
    const native = /^(A|BUTTON|INPUT|SELECT|TEXTAREA|LABEL|SUMMARY|OPTION|VIDEO|AUDIO)$/;
    const out = [];
    document.querySelectorAll("body *").forEach(function (el) {
      if (out.length >= 8 || native.test(el.tagName) || el.hasAttribute("tabindex")) return;
      if (getComputedStyle(el).cursor !== "pointer") return;
      if (el.parentElement && getComputedStyle(el.parentElement).cursor === "pointer") return;
      if (el.closest("a, button, label, summary, [tabindex]") || el.querySelector("a, button, input, select, textarea, [tabindex]")) return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      out.push({ selector: window.__saPath(el), html: el.outerHTML.slice(0, 200) });
    });
    return out;
  });
  for (const c of clickables) add({ category: "Keyboard", rule: "pointer-only", severity: "medium", heuristic: true, title: "Looks clickable but is not keyboard reachable", selector: c.selector, snippet: c.html, problem: "This element shows a pointer cursor but is not a link, button, or focusable element.", why: "If it has a click handler, keyboard and screen reader users cannot use it (WCAG 2.1.1).", fix: "Use a <button> or <a href>, or remove cursor:pointer if it is not interactive." });
}

async function checkDomLayoutAndRuntime(page, vpRuntime, add) {
  const dom = await runDomChecks(page);
  if (dom.overflow) {
    for (const o of dom.overflow.offenders) {
      add({ category: "Responsive", rule: "horizontal-overflow", severity: "high", title: "Content overflows the screen width", selector: o.selector, snippet: o.html, problem: "Page is " + dom.overflow.sw + "px wide in a " + dom.overflow.vw + "px viewport; this element ends at " + o.right + "px.", why: "Users must scroll sideways to read content (WCAG 1.4.10 Reflow).", fix: "Remove fixed widths, use max-width: 100%, allow wrapping, or make wide tables scroll in their own container." });
    }
  }
  for (const t of dom.textClipped) {
    add({ category: "Responsive", rule: "text-clipped", severity: "medium", title: "Visible text is clipped inside its container", selector: t.selector, snippet: t.html, problem: "Element clips " + t.axis + " (" + t.scrollW + "x" + t.scrollH + " inside " + t.clientW + "x" + t.clientH + "): \"" + t.text + "\".", why: "Users cannot read truncated text when overflow is hidden without intentional ellipsis or wrapping.", fix: "Allow text wrapping, relax fixed width/height, or apply intentional text-overflow: ellipsis with a full tooltip/disclosure." });
  }
  for (const v of dom.valueClipped) {
    add({ category: "Responsive", rule: "value-clipped", severity: "medium", title: "Form control value is clipped", selector: v.selector, snippet: v.html, problem: "Rendered " + v.kind + " value \"" + v.value + "\" needs about " + v.scrollW + "px in " + v.clientW + "px of available space.", why: "Users cannot read the full entered or selected value.", fix: "Widen the control, allow fluid flex/grid growth, or shorten/wrap the label or option text." });
  }
  for (const l of dom.leakedValues) {
    add({ category: "Runtime", rule: "leaked-value", severity: "high", title: "Leaked runtime value \"" + l.token + "\" rendered in UI", selector: l.selector, snippet: l.html, problem: "Visible text contains \"" + l.token + "\": \"" + l.text + "\".", why: "Raw JavaScript errors or undefined/NaN values break trust and indicate a broken data binding or error handler.", fix: "Guard missing data before rendering and display a proper fallback state." });
  }
  const brokenImages = await page.evaluate(function () {
    const out = [];
    document.querySelectorAll("img[src]").forEach(function (img) {
      if (out.length >= 8) return;
      if (img.closest("[hidden], [aria-hidden='true']")) return;
      const cs = getComputedStyle(img);
      if (cs.display === "none" || cs.visibility === "hidden") return;
      if (!img.complete || img.naturalWidth > 0) return;
      out.push({ selector: window.__saPath(img), html: img.outerHTML.slice(0, 200), src: img.getAttribute("src") || img.currentSrc || "" });
    });
    return out;
  });
  for (const b of brokenImages) {
    add({ category: "Runtime", rule: "broken-image", severity: "high", title: "Broken image failed to load", selector: b.selector, snippet: b.html, problem: "Image src=\"" + b.src.slice(0, 140) + "\" completed with naturalWidth 0.", why: "Missing images leave broken icons or collapsed layouts and remove visual information.", fix: "Verify the asset path, deployment copy, or server response for this image." });
  }
  const failedReqs = vpRuntime.filter(function (e) { return e.kind === "failed-request"; });
  const seenReq = new Set();
  for (const req of failedReqs) {
    const key = req.status + "|" + req.url;
    if (seenReq.has(key) || seenReq.size >= 8) continue;
    seenReq.add(key);
    add({ category: "Runtime", rule: "failed-request", severity: req.status >= 500 ? "high" : "medium", title: "Failed " + req.type + " request (HTTP " + req.status + ")", problem: "HTTP " + req.status + " for " + req.type + ": " + req.url.slice(0, 200), why: "Failed stylesheets, scripts, fonts, or API requests cause missing styles, broken features, or blank sections.", fix: "Restore the missing asset, fix the URL/route, or handle the failing endpoint." });
  }
  const seenErr = new Set();
  for (const err of vpRuntime) {
    if (err.kind === "failed-request") continue;
    if (err.kind === "console-error" && failedReqs.length && /^Failed to load resource: the server responded with a status of \d+/.test(err.msg)) continue;
    const key = err.kind + "|" + err.msg;
    if (seenErr.has(key) || seenErr.size >= 5) continue;
    seenErr.add(key);
    add({ category: "Runtime", rule: err.kind, severity: err.kind === "pageerror" ? "high" : "medium", title: err.kind === "pageerror" ? "Uncaught JavaScript exception" : "Console error logged on page load", problem: err.msg.slice(0, 240), why: "Runtime errors frequently break interactive controls or leave views half-rendered.", fix: "Inspect the stack trace in DevTools and fix the throwing script or failed resource." });
  }
}

function checkDuplicateTitles() {
  if (pages.length < 2) return;
  const byTitle = new Map();
  for (const p of pages) {
    if (!Object.keys(p.shots).length) continue;
    const t = (p.title || "").trim();
    if (!t) continue;
    if (!byTitle.has(t)) byTitle.set(t, []);
    byTitle.get(t).push(p.url);
  }
  for (const [title, urls] of byTitle.entries()) {
    if (urls.length < 2) continue;
    findings.push({
      page: "(site)",
      viewport: "-",
      category: "Accessibility",
      rule: "duplicate-title",
      severity: "medium",
      heuristic: true,
      level: "A/AA",
      wcag: "2.4.2",
      title: urls.length + " pages share the same <title>: \"" + title.slice(0, 80) + "\"",
      problem: "Pages with identical <title>: " + urls.slice(0, 6).join(", ") + (urls.length > 6 ? " (+" + (urls.length - 6) + " more)" : "") + ".",
      why: "Screen reader users, browser tabs, and bookmarks rely on unique page titles to distinguish routes (WCAG 2.4.2 Page Titled).",
      fix: "Give each route a distinct, descriptive <title> that puts the page topic first (e.g. \"Pricing - Brand\")."
    });
  }
}

async function checkDesign(page, add) {
  const d = await page.evaluate(function () {
    const fonts = {}, spaces = {}, radii = {};
    function tally(map, v, el) {
      if (!map[v]) map[v] = { count: 0, el: el };
      map[v].count++;
    }
    const controls = [];
    document.querySelectorAll("body *").forEach(function (el) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden") return;
      const hasText = Array.from(el.childNodes).some(function (n) { return n.nodeType === 3 && n.textContent.trim(); });
      if (hasText) tally(fonts, Math.round(parseFloat(cs.fontSize)), el);
      ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "marginTop", "marginBottom", "rowGap", "columnGap"].forEach(function (p) {
        const v = Math.round(parseFloat(cs[p]));
        if (v > 0) tally(spaces, v, el);
      });
      const rad = Math.round(parseFloat(cs.borderTopLeftRadius));
      if (rad > 0 && rad < 999) tally(radii, rad, el);
      if (el.matches("button, input[type=submit], input[type=button], a[class*=btn], a[class*=button], [role=button]")) {
        const label = (el.innerText || el.value || el.getAttribute("aria-label") || "").trim().toLowerCase();
        if (label && label.length < 40) controls.push({ label, el, sig: [Math.round(r.height), cs.borderTopLeftRadius, cs.fontSize, cs.fontWeight, cs.backgroundColor, cs.color].join(" | ") });
      }
    });
    function pack(map) {
      return Object.keys(map).map(function (v) { return { value: Number(v), count: map[v].count, selector: window.__saPath(map[v].el) }; }).sort(function (a, b) { return a.value - b.value; });
    }
    const groups = {};
    controls.forEach(function (c) { (groups[c.label] = groups[c.label] || []).push(c); });
    const mismatched = Object.keys(groups).map(function (label) {
      const sigs = {};
      groups[label].forEach(function (c) { if (!sigs[c.sig]) sigs[c.sig] = window.__saPath(c.el); });
      return { label, variants: Object.keys(sigs).map(function (s) { return { sig: s, selector: sigs[s] }; }) };
    }).filter(function (g) { return g.variants.length > 1; });
    return { fonts: pack(fonts), spaces: pack(spaces), radii: pack(radii), mismatched };
  });
  const why = "Values off a consistent scale make a UI look unpolished and are a common sign of ad-hoc or copy-pasted styles.";
  if (d.fonts.length > 8) {
    const rare = d.fonts.filter(function (f) { return f.count <= 2; });
    add({ category: "Design consistency", rule: "type-scale", severity: "low", heuristic: true, title: d.fonts.length + " different font sizes on one page", selector: rare[0] && rare[0].selector, problem: "Sizes in use: " + d.fonts.map(function (f) { return f.value + "px (" + f.count + ")"; }).join(", ") + ".", why: why, fix: "Pick a type scale of 5-7 sizes as tokens and map the rarely used sizes (" + rare.map(function (f) { return f.value + "px"; }).join(", ") + ") onto it." });
  }
  const offGrid = d.spaces.filter(function (s) { return s.value % 4 !== 0 && s.value > 2; });
  if (offGrid.length > 2) add({ category: "Design consistency", rule: "spacing-scale", severity: "low", heuristic: true, title: offGrid.length + " spacing values off the 4px grid", selector: offGrid[0].selector, problem: "Off-grid padding/margin/gap values: " + offGrid.slice(0, 12).map(function (s) { return s.value + "px (" + s.count + ")"; }).join(", ") + ".", why: why, fix: "Snap spacing to a scale such as 4, 8, 12, 16, 24, 32, 48 and use spacing tokens." });
  if (d.radii.length > 4) add({ category: "Design consistency", rule: "radius-scale", severity: "low", heuristic: true, title: d.radii.length + " different corner radii", selector: d.radii[0].selector, problem: "Radii in use: " + d.radii.map(function (r) { return r.value + "px (" + r.count + ")"; }).join(", ") + ".", why: why, fix: "Limit radii to 2-3 tokens (e.g. small, medium, pill)." });
  for (const g of d.mismatched.slice(0, 6)) add({ category: "Design consistency", rule: "control-variants", severity: "medium", heuristic: true, title: "\"" + g.label + "\" controls look different", selector: g.variants[1].selector, selectors: g.variants.map(function (v) { return v.selector; }), problem: g.variants.length + " versions (height | radius | font size | weight | background | colour): " + g.variants.map(function (v) { return v.sig; }).join(" ; "), why: "Controls with the same job should look the same, or users wonder whether they do different things.", fix: "Use one shared button component/class for this action." });
}

async function annotate(page, pageInfo, vp, local) {
  let n = 0;
  const marks = [];
  for (const f of local) {
    const sels = f.selectors || (f.selector ? [f.selector] : []);
    if (!sels.length || n >= 30) continue;
    f.marker = ++n;
    for (const s of sels) marks.push({ s, n: f.marker, sev: f.severity });
  }
  await page.evaluate(function (marks) {
    window.scrollTo(0, 0);
    const colors = { high: "#d10000", medium: "#c25e00", low: "#0055cc" };
    const bySel = {};
    marks.forEach(function (m) {
      if (!bySel[m.s]) bySel[m.s] = { s: m.s, nums: [], sev: m.sev };
      bySel[m.s].nums.push(m.n);
      if (m.sev === "high" || (m.sev === "medium" && bySel[m.s].sev === "low")) bySel[m.s].sev = m.sev;
    });
    Object.values(bySel).forEach(function (m) {
      let el;
      try { el = document.querySelector(m.s); } catch (e) { return; }
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) return;
      const top = r.top + scrollY;
      const box = document.createElement("div");
      box.style.cssText = "position:absolute;z-index:2147483647;pointer-events:none;border:3px solid " + colors[m.sev] + ";left:" + (r.left + scrollX - 3) + "px;top:" + (top - 3) + "px;width:" + r.width + "px;height:" + r.height + "px;";
      const tag = document.createElement("span");
      tag.textContent = m.nums.join(",");
      tag.style.cssText = "position:absolute;left:-3px;top:" + (top < 24 ? "100%" : "-24px") + ";background:" + colors[m.sev] + ";color:#fff;font:bold 14px/20px Arial,sans-serif;padding:0 6px;border-radius:3px;white-space:nowrap;";
      box.appendChild(tag);
      document.body.appendChild(box);
    });
  }, marks);
  const height = await page.evaluate(function () { return document.documentElement.scrollHeight; });
  const file = "p" + pages.length + "-" + vp.name + ".jpg";
  await page.screenshot({ path: path.join(outDir, file), type: "jpeg", quality: 70, fullPage: true, clip: { x: 0, y: 0, width: vp.width, height: Math.min(height, 6000) } });
  pageInfo.shots[vp.name] = file;
  for (const f of local) if (f.marker) f.marks = [{ shot: file, n: f.marker }];
}

function scanSource(dir) {
  const files = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (/^(node_modules|\.git|\.backups|\.screenshots|dist|build|vendor)$/.test(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(css|scss|less|jsx?|tsx?|vue|svelte|html?)$/i.test(e.name) && !/\.min\./.test(e.name)) files.push(p);
    }
  })(dir);
  const colorRe = /#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/gi;
  const pxRe = /\b(?:margin|padding|gap|font-size|border-radius|top|left|right|bottom|width|height)[\w-]*\s*:\s*[^;{}]*?\b(\d+(?:\.\d+)?)px/gi;
  for (const file of files) {
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    const colors = [], pxs = [];
    lines.forEach(function (line, i) {
      if (/^\s*--[\w-]+\s*:/.test(line) || /^\s*(\/\/|\/\*|\*)/.test(line)) return;
      if (/\.(jsx?|tsx?)$/i.test(file) && !/(style|color|background|border|fill|stroke)/i.test(line)) return;
      (line.match(colorRe) || []).forEach(function (c) { colors.push({ line: i + 1, value: c }); });
      if (/\.(css|scss|less|vue|svelte)$/i.test(file)) {
        pxRe.lastIndex = 0;
        if (pxRe.test(line) && !/var\(/.test(line)) pxs.push({ line: i + 1, value: line.trim().slice(0, 80) });
      }
    });
    const rel = path.relative(dir, file);
    if (colors.length >= 3) add({ category: "Source tokens", rule: "hardcoded-color", severity: "low", heuristic: true, title: colors.length + " hard-coded colours in " + rel, problem: "Unique values: " + Array.from(new Set(colors.map(function (c) { return c.value.toLowerCase(); }))).slice(0, 12).join(", ") + ". First lines: " + colors.slice(0, 8).map(function (c) { return c.line; }).join(", ") + ".", why: "Colours outside design tokens drift apart over time and break theming or dark mode.", fix: "Define colours once as CSS custom properties (or theme tokens) and reference them with var(--token)." });
    if (pxs.length >= 5) add({ category: "Source tokens", rule: "hardcoded-px", severity: "low", heuristic: true, title: pxs.length + " hard-coded px sizes in " + rel, problem: "Example lines: " + pxs.slice(0, 5).map(function (p) { return p.line + ": " + p.value; }).join(" / "), why: "Raw pixel values bypass the spacing/type scale and are the main source of inconsistency.", fix: "Replace with spacing and type tokens, e.g. var(--space-4)." });
  }
  function add(f) { findings.push(Object.assign({ page: "(source)", viewport: "-" }, f)); }
}

function writeReports() {
  const jsonPath = path.join(outDir, "findings.json");
  const key = function (f) { return [f.page, f.viewport, f.rule, f.selector || f.title.replace(/^\d+ /, "")].join(" | "); };
  let recheck = null;
  if (fs.existsSync(jsonPath)) {
    const prev = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    const prevKeys = new Set(prev.findings.map(key));
    const nowKeys = new Set(findings.map(key));
    findings.forEach(function (f) { f.status = prevKeys.has(key(f)) ? "still open" : "new"; });
    recheck = { previousDate: prev.date, fixed: prev.findings.filter(function (f) { return !nowKeys.has(key(f)); }) };
  }
  const order = { high: 0, medium: 1, low: 2 };
  findings.sort(function (a, b) { return order[a.severity] - order[b.severity]; });
  findings.forEach(function (f, i) { f.id = i + 1; });
  const date = new Date().toISOString();
  fs.writeFileSync(jsonPath, JSON.stringify({ url: startUrl, date, pages, findings }, null, 2));

  const cats = ["Accessibility", "Screen reader", "Keyboard", "Responsive", "Runtime", "Design consistency", "Source tokens"];
  const count = function (list, k, v) { return list.filter(function (f) { return f[k] === v; }).length; };
  const disclaimer = "Automated audit. axe and Playwright's ARIA tree test only some WCAG 2.2 criteria and do not run a real screen reader (NVDA/VoiceOver); heuristic findings need human judgment. This is not a conformance certification; manual testing (real screen reader, zoom, content meaning) is still required.";

  let md = "# Site audit: " + startUrl + "\n\n" + date + " | " + pages.length + " pages | desktop 1440 + mobile 375\n\n> " + disclaimer + "\n\n## Summary\n\n| Category | High | Medium | Low |\n| --- | --- | --- | --- |\n";
  for (const c of cats) {
    const list = findings.filter(function (f) { return f.category === c; });
    md += "| " + c + " | " + count(list, "severity", "high") + " | " + count(list, "severity", "medium") + " | " + count(list, "severity", "low") + " |\n";
  }
  if (recheck) md += "\n## Recheck vs " + recheck.previousDate + "\n\n- Fixed: " + recheck.fixed.length + "\n- Still open: " + count(findings, "status", "still open") + "\n- New: " + count(findings, "status", "new") + "\n" + recheck.fixed.slice(0, 50).map(function (f) { return "  - Fixed: " + f.title + " (" + f.page + ", " + f.viewport + ")"; }).join("\n") + "\n";
  md += "\n## Pages\n\n" + pages.map(function (p, i) { return "- p" + (i + 1) + " " + p.url + (p.a11yFile ? " (ARIA tree: " + p.a11yFile + ")" : "") + (p.errors.length ? " (errors: " + p.errors.slice(0, 3).join("; ") + ")" : ""); }).join("\n") + "\n\n## Findings\n";
  for (const f of findings) {
    md += "\n### " + f.id + ". [" + f.severity + "] " + f.title + (f.heuristic ? " (heuristic)" : "") + (f.status ? " (" + f.status + ")" : "") + "\n\n";
    md += "- Where: " + f.page + " | " + f.viewport + (f.marks ? " | " + f.marks.map(function (m) { return "marker " + m.n + " in " + m.shot; }).join(", ") : "") + "\n";
    if (f.selector) md += "- Element: `" + f.selector + "`\n";
    if (f.wcag) md += "- WCAG: " + f.wcag + " (" + f.level + ")" + (f.count > 8 ? " | " + f.count + " elements, first 8 listed" : "") + "\n";
    if (f.snippet) md += "- HTML: `" + f.snippet.replace(/`/g, "'").replace(/\s+/g, " ") + "`\n";
    md += "- Problem: " + f.problem + "\n- Why it matters: " + f.why + "\n- Suggested fix: " + f.fix + "\n";
  }
  fs.writeFileSync(path.join(outDir, "report.md"), md);

  const esc = function (s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); };
  const img = function (file) { return "data:image/jpeg;base64," + fs.readFileSync(path.join(outDir, file)).toString("base64"); };
  let html = "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>Site audit: " + esc(startUrl) + "</title><style>"
    + "body{font:16px/1.5 system-ui,sans-serif;color:#1a1a1a;max-width:1100px;margin:0 auto;padding:24px}h1{font-size:28px;margin:0 0 4px}h2{font-size:22px;margin:40px 0 12px;border-bottom:1px solid #ccc;padding-bottom:4px}h3{font-size:18px;margin:0 0 8px}"
    + ".note{background:#f4f4f4;border-left:4px solid #555;padding:12px 16px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:8px;text-align:left}"
    + ".f{border:1px solid #ccc;border-radius:8px;padding:16px;margin:16px 0}.f dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 16px;margin:0}.f dt{font-weight:600}.f dd{margin:0;overflow-wrap:anywhere}"
    + ".sev{display:inline-block;padding:0 8px;border-radius:4px;color:#fff;font-size:14px;margin-right:8px}.high{background:#b30000}.medium{background:#8a4500}.low{background:#0049b0}"
    + "code{background:#f4f4f4;padding:1px 4px;border-radius:3px;overflow-wrap:anywhere}pre.a11y{background:#f4f4f4;padding:12px;border-radius:6px;overflow-x:auto;font-size:13px;line-height:1.4;max-height:360px}details{margin:8px 0}summary{cursor:pointer;font-weight:600}.shots{display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start}"
    + ".shots figure{margin:0;flex:1 1 300px;max-width:100%}.shots figure.m{flex:0 1 240px}.shots img{width:100%;border:1px solid #ccc}figcaption{font-size:14px;color:#444}"
    + "@media (max-width:600px){.f dl{grid-template-columns:1fr}table{font-size:14px}}</style></head><body>"
    + "<h1>Site audit</h1><p>" + esc(startUrl) + " | " + esc(date) + " | " + pages.length + " pages | desktop 1440 + mobile 375</p><p class=\"note\">" + esc(disclaimer) + "</p>"
    + "<h2>Summary</h2><table><thead><tr><th scope=\"col\">Category</th><th scope=\"col\">High</th><th scope=\"col\">Medium</th><th scope=\"col\">Low</th></tr></thead><tbody>";
  for (const c of cats) {
    const list = findings.filter(function (f) { return f.category === c; });
    html += "<tr><th scope=\"row\">" + c + "</th><td>" + count(list, "severity", "high") + "</td><td>" + count(list, "severity", "medium") + "</td><td>" + count(list, "severity", "low") + "</td></tr>";
  }
  html += "</tbody></table>";
  if (recheck) html += "<h2>Recheck</h2><p>Compared with the audit from " + esc(recheck.previousDate) + ": <strong>" + recheck.fixed.length + " fixed</strong>, " + count(findings, "status", "still open") + " still open, " + count(findings, "status", "new") + " new.</p>" + (recheck.fixed.length ? "<details><summary>Fixed findings</summary><ul>" + recheck.fixed.map(function (f) { return "<li>" + esc(f.title) + " (" + esc(f.page) + ", " + esc(f.viewport) + ")</li>"; }).join("") + "</ul></details>" : "");
  html += "<h2>Pages</h2>";
  pages.forEach(function (p, i) {
    html += "<details><summary>p" + (i + 1) + ": " + esc(p.title || p.url) + " (" + findings.filter(function (f) { return f.page === p.url; }).length + " findings)</summary><p><a href=\"" + esc(p.url) + "\">" + esc(p.url) + "</a></p>" + (p.errors.length ? "<p>Errors: " + esc(p.errors.slice(0, 5).join("; ")) + "</p>" : "") + "<div class=\"shots\">";
    for (const vp of viewports) if (p.shots[vp.name]) html += "<figure" + (vp.name === "mobile" ? " class=\"m\"" : "") + "><img loading=\"lazy\" src=\"" + img(p.shots[vp.name]) + "\" alt=\"" + vp.name + " screenshot of " + esc(p.url) + " with numbered finding outlines\"><figcaption>" + vp.name + " (" + vp.width + "px)</figcaption></figure>";
    html += "</div>";
    const tree = ariaTrees.get(p.url);
    if (tree) {
      const lines = tree.split("\n");
      const preview = lines.slice(0, 200).join("\n") + (lines.length > 200 ? "\n... (" + (lines.length - 200) + " more lines in " + p.a11yFile + ")" : "");
      html += "<details><summary>Screen-reader tree (" + lines.length + " lines, " + esc(p.a11yFile) + ")</summary><pre class=\"a11y\">" + esc(preview) + "</pre></details>";
    }
    html += "</details>";
  });
  html += "<h2>Findings</h2>";
  for (const f of findings) {
    html += "<section class=\"f\"><h3><span class=\"sev " + f.severity + "\">" + f.severity + "</span>" + f.id + ". " + esc(f.title) + (f.heuristic ? " (heuristic)" : "") + (f.status ? " (" + f.status + ")" : "") + "</h3><dl>"
      + "<dt>Where</dt><dd>" + esc(f.page) + " | " + f.viewport + (f.marks ? " | " + f.marks.map(function (m) { return "marker " + m.n + " (" + (/mobile/.test(m.shot) ? "mobile" : "desktop") + ")"; }).join(", ") : "") + "</dd>"
      + (f.selector ? "<dt>Element</dt><dd><code>" + esc(f.selector) + "</code></dd>" : "")
      + (f.wcag ? "<dt>WCAG</dt><dd>" + esc(f.wcag) + " (" + f.level + ")</dd>" : "")
      + (f.snippet ? "<dt>HTML</dt><dd><code>" + esc(f.snippet) + "</code></dd>" : "")
      + "<dt>Problem</dt><dd>" + esc(f.problem) + "</dd><dt>Why it matters</dt><dd>" + esc(f.why) + "</dd><dt>Suggested fix</dt><dd>" + esc(f.fix) + "</dd></dl></section>";
  }
  html += "</body></html>";
  fs.writeFileSync(path.join(outDir, "report.html"), html);
  console.log("Findings: " + findings.length + " (high " + count(findings, "severity", "high") + ", medium " + count(findings, "severity", "medium") + ", low " + count(findings, "severity", "low") + ")" + (recheck ? " | fixed since last run: " + recheck.fixed.length : ""));
  console.log("Report: " + path.join(outDir, "report.md"));
  console.log("HTML: " + path.join(outDir, "report.html"));
}
