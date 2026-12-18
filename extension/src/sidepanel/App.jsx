import React, { useState, useRef, useEffect } from "react";
import { BACKEND_URL } from "../config.js";
import { streamPost } from "../lib/stream.js";
import { parsePartial } from "../lib/partial.js";
import { toMarkdown } from "../lib/format.js";
import Explanation, { Md } from "./Explanation.jsx";

const SITE = "axiom.theschoolofai.in";

async function activeTabId() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url?.includes(SITE)) {
    throw new Error(`Open a page on ${SITE}, then try again.`);
  }
  return tab.id;
}

async function sendToTab(type, extra = {}) {
  const tabId = await activeTabId();
  const ask = () => chrome.tabs.sendMessage(tabId, { type, ...extra });
  try {
    return await ask();
  } catch {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    return await ask();
  }
}

const preview = (q, i) => {
  const t = (q.question || q.options[0] || "").trim();
  return t ? (t.length > 150 ? t.slice(0, 150) + "…" : t) : `Question ${i + 1}`;
};

export default function App() {
  const [view, setView] = useState("idle"); // idle | scanning | list | loading | done | error
  const [scan, setScan] = useState(null);
  const [ctx, setCtx] = useState(null);
  const [data, setData] = useState(null); // structured explanation (partial while streaming)
  const [meta, setMeta] = useState(null);
  const [streaming, setStreaming] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [chat, setChat] = useState([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState("");
  const endRef = useRef(null);
  const abortRef = useRef(null);

  useEffect(() => {
    if (chat.length || sending) endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [chat, sending]);

  function newAbort() {
    abortRef.current?.abort();
    abortRef.current = new AbortController();
    return abortRef.current.signal;
  }

  async function scanPage() {
    setView("scanning");
    setError("");
    try {
      const res = await sendToTab("ACE_SCAN");
      if (!res?.ok) throw new Error("Could not read the page. Reload the tab and try again.");
      setScan(res);
      if (res.questions.length === 1 && !res.selection) await explain(res.questions[0]);
      else setView("list");
    } catch (e) {
      setError(e.message || String(e));
      setView("error");
    }
  }

  async function explain(item) {
    const signal = newAbort();
    setView("loading");
    setError("");
    setNotice("");
    setCtx(item);
    setChat([]);
    setChatError("");
    setData(null);
    setMeta(null);
    setStreaming(true);
    if (item.id) sendToTab("ACE_FOCUS", { id: item.id }).catch(() => {});

    let raw = "";
    try {
      await streamPost(
        `${BACKEND_URL}/explain`,
        { question: item.question || "", options: item.options || [], pageText: item.pageText || "" },
        (ev) => {
          if (ev.type === "delta") {
            raw += ev.text;
            const partial = parsePartial(raw);
            if (partial) { setData(partial); setView("done"); }
          } else if (ev.type === "retry") {
            raw = "";
            setData(null);
            setNotice(`The reply failed schema validation (${ev.error}). Retrying once…`);
          } else if (ev.type === "result") {
            setData(ev.data);
            setMeta(ev.meta);
            setView("done");
          } else if (ev.type === "error") {
            throw new Error(ev.error);
          }
        },
        signal
      );
    } catch (e) {
      if (e.name === "AbortError") return;
      setError(e.message || String(e));
      setView("error");
    } finally {
      if (!signal.aborted) setStreaming(false);
    }
  }

  async function ask(text) {
    const message = (text ?? input).trim();
    if (!message || sending || streaming) return;
    const signal = newAbort();
    setInput("");
    setChatError("");
    const history = [{ role: "assistant", content: toMarkdown(data) }, ...chat];
    setChat((c) => [...c, { role: "user", content: message }, { role: "assistant", content: "" }]);
    setSending(true);
    try {
      await streamPost(
        `${BACKEND_URL}/followup`,
        { question: ctx?.question || "", options: ctx?.options || [], pageText: ctx?.pageText || "", history, message },
        (ev) => {
          if (ev.type === "delta") {
            setChat((c) => {
              const n = c.slice();
              const last = n[n.length - 1];
              n[n.length - 1] = { ...last, content: last.content + ev.text };
              return n;
            });
          } else if (ev.type === "error") throw new Error(ev.error);
        },
        signal
      );
    } catch (e) {
      if (e.name === "AbortError") return;
      setChatError(e.message || String(e));
      setChat((c) => (c.length && c[c.length - 1].content === "" ? c.slice(0, -1) : c));
    } finally {
      if (!signal.aborted) setSending(false);
    }
  }

  const busy = view === "scanning" || view === "loading" || streaming;
  const canGoBack =
    scan && (view === "done" || view === "error") && (scan.questions.length > 1 || scan.selection);

  return (
    <div className="app">
      <header className="bar">
        <h1>Concept Explainer</h1>
        <button className="explain" onClick={scanPage} disabled={view === "scanning"}>
          {view === "scanning" ? "Scanning…" : "Explain Concept"}
        </button>
      </header>

      <main className="body">
        {view === "idle" && (
          <p className="hint">
            Press <strong>Explain Concept</strong> to scan the page. Every question found is listed —
            pick one to jump to it and understand the concept behind it. You can also highlight any
            word or passage on the page first and explain just that.
          </p>
        )}
        {view === "scanning" && <Status text="Scanning the page…" />}
        {view === "loading" && <Status text="Waiting for the first words…" />}
        {view === "error" && <p className="error">{error}</p>}

        {canGoBack && <button className="link" onClick={() => setView("list")}>← All questions</button>}

        {view === "list" && scan && (
          <div className="list">
            {scan.selection && (
              <div className="card selected">
                <div className="label">Selected text</div>
                <p className="snippet">{scan.selection.length > 200 ? scan.selection.slice(0, 200) + "…" : scan.selection}</p>
                <button className="small" onClick={() => explain({ question: scan.selection })}>Explain selection</button>
              </div>
            )}
            {scan.questions.length > 0 ? (
              <>
                <div className="label">{scan.questions.length} question{scan.questions.length > 1 ? "s" : ""} found</div>
                {scan.questions.map((q, i) => (
                  <div className="card" key={q.id}>
                    <div className="row">
                      <span className="num">{i + 1}</span>
                      <p className="snippet">{preview(q, i)}</p>
                    </div>
                    <div className="actions">
                      <button className="small ghost" onClick={() => sendToTab("ACE_FOCUS", { id: q.id })}>Show on page</button>
                      <button className="small" onClick={() => explain(q)}>Explain</button>
                    </div>
                  </div>
                ))}
              </>
            ) : (
              !scan.selection && (
                <div className="card">
                  <p className="snippet">
                    No multiple-choice question was detected. Highlight text on the page and press
                    Explain Concept again, or explain the visible page text.
                  </p>
                  <button className="small" onClick={() => explain({ pageText: scan.pageText })}>Explain visible page</button>
                </div>
              )
            )}
          </div>
        )}

        {view === "done" && (
          <>
            {notice && <p className="notice" role="status">{notice}</p>}
            {meta && (
              <p className="badge" title="Validated against the explanation schema">
                ✓ Schema-valid · {meta.attempts === 1 ? "first try" : "after 1 retry"} · {meta.model.replace("openai/", "")} · {(meta.totalMs / 1000).toFixed(1)}s
              </p>
            )}
            <Explanation data={data} />
            {streaming && <Status text="Writing…" />}

            <section className="thread" aria-label="Follow-up conversation">
              {chat.length === 0 && !streaming && (
                <div className="chips">
                  {["Explain it more simply", "Give another example", "Show the math in detail"].map((c) => (
                    <button key={c} className="chip" onClick={() => ask(c)} disabled={sending}>{c}</button>
                  ))}
                </div>
              )}
              {chat.map((m, i) =>
                m.role === "user" ? (
                  <div className="msg user" key={i}>{m.content}</div>
                ) : (
                  <div className="msg bot md" key={i}>{m.content ? <Md>{m.content}</Md> : <Status text="Thinking…" />}</div>
                )
              )}
              {chatError && <p className="error">{chatError}</p>}
              <div ref={endRef} />
            </section>
          </>
        )}
      </main>

      {view === "done" && (
        <form className="composer" onSubmit={(e) => { e.preventDefault(); ask(); }}>
          <textarea
            rows={1}
            value={input}
            placeholder="Ask a follow-up question…"
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(); } }}
          />
          <button type="submit" className="small" disabled={sending || busy || !input.trim()}>Send</button>
        </form>
      )}
    </div>
  );
}

function Status({ text }) {
  return (
    <div className="loading" role="status">
      <span className="dot" /> {text}
    </div>
  );
}
