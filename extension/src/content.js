// Content script: scans the whole page for ALL questions + options on demand,
// can scroll to / highlight a chosen question, and reports selected text.
(() => {
  if (window.__aceLoaded) return;
  window.__aceLoaded = true;

  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  const textOf = (el) => clean(el.innerText || el.textContent);
  const anchors = new Map(); // question id -> element on the page

  const isVisible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none";
  };

  // Every option-like element on the page, tagged with a group key
  // (radios share a name; other options share a parent).
  function findOptionHolders() {
    const items = [];
    document.querySelectorAll('input[type="radio"], input[type="checkbox"]').forEach((input) => {
      const holder = (input.labels && input.labels[0]) || input.closest("label") || input.parentElement;
      if (!holder || !isVisible(holder)) return;
      const key = input.name ? `n:${input.type}:${input.name}` : holder.parentElement;
      items.push({ el: holder, key });
    });
    document.querySelectorAll('[role="radio"], [role="checkbox"], [role="option"]').forEach((el) => {
      if (isVisible(el)) items.push({ el, key: el.parentElement });
    });
    // Drop duplicates and elements nested inside another option element.
    const els = [...new Set(items.map((i) => i.el))];
    const kept = items.filter(
      (i, idx) =>
        items.findIndex((o) => o.el === i.el) === idx &&
        !els.some((o) => o !== i.el && o.contains(i.el))
    );
    kept.sort((a, b) =>
      a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
    );
    return kept;
  }

  function commonAncestor(els) {
    let node = els[0];
    while (node && !els.every((e) => node.contains(e))) node = node.parentElement;
    return node || document.body;
  }

  // Text that sits just before the first option, stopping at any other option's text.
  function questionFor(anchor, firstText, allOptionTexts) {
    let node = anchor;
    for (let i = 0; i < 7 && node; i++, node = node.parentElement) {
      const txt = node.innerText || "";
      const idx = txt.indexOf(firstText);
      if (idx <= 25) continue;
      const lines = txt.slice(0, idx).split("\n").map(clean).filter(Boolean);
      const out = [];
      let len = 0;
      for (let j = lines.length - 1; j >= 0; j--) {
        if (allOptionTexts.has(lines[j])) break;
        out.unshift(lines[j]);
        len += lines[j].length;
        if (len > 600) break;
      }
      const q = out.join(" ").slice(-900);
      if (q.length > 10) return q;
    }
    return "";
  }

  function scanQuestions() {
    anchors.clear();
    const holders = findOptionHolders();
    const groups = new Map();
    holders.forEach((h) => {
      if (!groups.has(h.key)) groups.set(h.key, []);
      groups.get(h.key).push(h.el);
    });
    const allOptionTexts = new Set(holders.map((h) => textOf(h.el)));
    const questions = [];
    for (const els of groups.values()) {
      if (els.length < 2) continue;
      const options = els.map(textOf).filter(Boolean);
      if (options.length < 2) continue;
      const anchor = commonAncestor(els);
      const id = `q${questions.length + 1}`;
      anchors.set(id, anchor);
      questions.push({
        id,
        question: questionFor(anchor, options[0], allOptionTexts),
        options,
      });
    }
    return questions;
  }

  function pageText() {
    const root = document.querySelector("main") || document.body;
    return (root.innerText || "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 6000);
  }

  function focusQuestion(id) {
    const el = anchors.get(id);
    if (!el || !document.contains(el)) return false;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    const prev = { outline: el.style.outline, offset: el.style.outlineOffset };
    el.style.outline = "3px solid #1f4e79";
    el.style.outlineOffset = "6px";
    setTimeout(() => {
      el.style.outline = prev.outline;
      el.style.outlineOffset = prev.offset;
    }, 1800);
    return true;
  }

  chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
    try {
      if (msg?.type === "ACE_SCAN") {
        sendResponse({
          ok: true,
          questions: scanQuestions(),
          selection: (window.getSelection()?.toString() || "").trim().slice(0, 3000),
          pageText: pageText(),
        });
      } else if (msg?.type === "ACE_FOCUS") {
        sendResponse({ ok: focusQuestion(msg.id) });
      }
    } catch (e) {
      sendResponse({ ok: false, error: String(e) });
    }
    return true;
  });
})();
