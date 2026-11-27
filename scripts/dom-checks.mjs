"use strict";
// Shared browser-side DOM bug checks:
// horizontal overflow, clipped text, clipped input/select/textarea values, and leaked runtime strings.

export const selectorInitScript = function () {
  if (window.__saPath) return;
  window.__saPath = function (el) {
    const parts = [];
    while (el && el.nodeType === 1 && parts.length < 5) {
      if (el.id && document.querySelectorAll("#" + CSS.escape(el.id)).length === 1) {
        parts.unshift("#" + CSS.escape(el.id));
        break;
      }
      let part = el.tagName.toLowerCase();
      const parent = el.parentElement;
      if (parent) {
        const same = Array.from(parent.children).filter(function (c) { return c.tagName === el.tagName; });
        if (same.length > 1) part += ":nth-of-type(" + (same.indexOf(el) + 1) + ")";
      }
      parts.unshift(part);
      el = parent;
    }
    return parts.join(" > ");
  };
};

export async function runDomChecks(page) {
  return page.evaluate(function () {
    const pathOf = window.__saPath || function (el) { return el.tagName.toLowerCase(); };
    const vw = document.documentElement.clientWidth;
    const sw = document.documentElement.scrollWidth;

    function isVis(el) {
      if (!el || el.nodeType !== 1) return false;
      if (el.closest("[hidden], [aria-hidden='true']")) return false;
      const r = el.getBoundingClientRect();
      if (r.width <= 2 || r.height <= 2) return false;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) return false;
      if (cs.clip === "rect(0px, 0px, 0px, 0px)" || cs.clipPath === "inset(50%)") return false;
      return true;
    }

    // 1. Horizontal document overflow
    let overflow = null;
    if (sw > vw + 1) {
      const offenders = [];
      document.querySelectorAll("body *").forEach(function (el) {
        if (offenders.length >= 5) return;
        const r = el.getBoundingClientRect();
        if (r.right <= vw + 1 || !r.width) return;
        const parent = el.parentElement;
        if (parent && parent !== document.body && parent.getBoundingClientRect().right > vw + 1) return;
        for (let a = parent; a && a !== document.body; a = a.parentElement) {
          if (getComputedStyle(a).overflowX !== "visible") return;
        }
        offenders.push({ selector: pathOf(el), html: el.outerHTML.slice(0, 200), right: Math.round(r.right) });
      });
      if (!offenders.length) offenders.push({ selector: "html", html: "", right: sw });
      overflow = { vw, sw, offenders };
    }

    // 2. Clipped text (overflow hidden/clip cutting off visible text without ellipsis/line-clamp)
    const textClipped = [];
    const clippedEls = new Set();
    document.querySelectorAll("body *").forEach(function (el) {
      if (textClipped.length >= 8) return;
      if (/^(INPUT|TEXTAREA|SELECT|SVG|CANVAS|IMG|VIDEO|IFRAME|SCRIPT|STYLE|NOSCRIPT|BR|HR)$/.test(el.tagName)) return;
      if (!isVis(el)) return;
      const cs = getComputedStyle(el);
      const ox = cs.overflowX;
      const oy = cs.overflowY;
      const hidesX = ox === "hidden" || ox === "clip";
      const hidesY = oy === "hidden" || oy === "clip";
      if (!hidesX && !hidesY) return;
      const hasDirectText = Array.from(el.childNodes).some(function (n) { return n.nodeType === 3 && n.textContent.trim(); });
      const text = (el.innerText || "").trim();
      if (!text) return;
      if (!hasDirectText && !/^(BUTTON|A|LABEL|H[1-6]|TH|TD|LI|P|SPAN|DT|DD)$/.test(el.tagName)) return;
      for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
        if (clippedEls.has(a)) return;
      }
      const ellipsisX = cs.textOverflow === "ellipsis" && cs.whiteSpace === "nowrap";
      const lineClamped = cs.webkitLineClamp && cs.webkitLineClamp !== "none" && cs.webkitLineClamp !== "0";
      const clipX = hidesX && !ellipsisX && el.scrollWidth > el.clientWidth + 3;
      const clipY = hidesY && !lineClamped && el.scrollHeight > el.clientHeight + 3;
      if (!clipX && !clipY) return;
      clippedEls.add(el);
      textClipped.push({
        selector: pathOf(el),
        html: el.outerHTML.slice(0, 200),
        text: text.replace(/\s+/g, " ").slice(0, 80),
        axis: clipX && clipY ? "horizontal & vertical" : (clipX ? "horizontal" : "vertical"),
        scrollW: el.scrollWidth,
        clientW: el.clientWidth,
        scrollH: el.scrollHeight,
        clientH: el.clientHeight
      });
    });

    // 3. Clipped input / select / textarea values
    const valueClipped = [];
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    document.querySelectorAll("input, select, textarea").forEach(function (el) {
      if (valueClipped.length >= 8 || !isVis(el)) return;
      const tag = el.tagName;
      if (tag === "INPUT" && /^(hidden|checkbox|radio|range|color|file|submit|button|reset|image)$/i.test(el.type || "text")) return;
      const cs = getComputedStyle(el);
      if (tag === "TEXTAREA") {
        if ((cs.overflowY === "hidden" || cs.overflowY === "clip") && el.scrollHeight > el.clientHeight + 3) {
          valueClipped.push({ selector: pathOf(el), html: el.outerHTML.slice(0, 200), value: el.value.slice(0, 60), scrollW: el.scrollHeight, clientW: el.clientHeight, kind: "textarea" });
        }
        return;
      }
      const val = tag === "SELECT"
        ? (el.selectedOptions && el.selectedOptions[0] ? el.selectedOptions[0].text.trim() : "")
        : (el.value || "");
      if (!val) return;
      const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const arrowSpace = tag === "SELECT" ? 22 : 0;
      const avail = el.clientWidth - padX - arrowSpace;
      let textW = 0;
      if (ctx) {
        ctx.font = [cs.fontStyle, cs.fontWeight, cs.fontSize, cs.fontFamily].join(" ");
        textW = Math.ceil(ctx.measureText(val).width);
      }
      const swDiff = tag === "INPUT" && el.scrollWidth > el.clientWidth + 3;
      const measDiff = avail > 0 && textW > avail + 4;
      if (!swDiff && !measDiff) return;
      valueClipped.push({
        selector: pathOf(el),
        html: el.outerHTML.slice(0, 200),
        value: val.slice(0, 60),
        scrollW: Math.max(el.scrollWidth, textW),
        clientW: Math.max(0, Math.round(avail)),
        kind: tag.toLowerCase()
      });
    });

    // 4. Leaked runtime values in visible UI text
    const leakedValues = [];
    const leakRe = /(?:\bundefined\b|\bNaN\b|\[object (?:Object|Array|HTML\w+Element|Event|Promise|MouseEvent|KeyboardEvent)\]|\bInvalid Date\b|\b(?:TypeError|ReferenceError|SyntaxError|RangeError):\s|\bat\s+[\w.$]+\s+\((?:https?:|file:|\/|[A-Z]:\\))/;
    const seenLeak = new Set();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode()) && leakedValues.length < 8) {
      const txt = (node.textContent || "").trim();
      if (!txt) continue;
      const m = txt.match(leakRe);
      if (!m) continue;
      const el = node.parentElement;
      if (!el || el.closest("pre, code, script, style, noscript, template")) continue;
      if (!isVis(el)) continue;
      const sel = pathOf(el);
      if (seenLeak.has(sel)) continue;
      seenLeak.add(sel);
      leakedValues.push({
        selector: sel,
        html: el.outerHTML.slice(0, 200),
        token: m[0],
        text: txt.replace(/\s+/g, " ").slice(0, 100)
      });
    }

    return { overflow, textClipped, valueClipped, leakedValues };
  });
}
