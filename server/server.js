import "dotenv/config";
import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import { explainStream } from "./explain.js";
import { streamGroq } from "./groq.js";
import { FOLLOWUP_SYSTEM } from "./prompts.js";

const { GROQ_API_KEY, MODEL = "openai/gpt-oss-120b", PORT = 8787 } = process.env;
if (!GROQ_API_KEY) {
  console.error("Missing GROQ_API_KEY in server/.env");
  process.exit(1);
}

const app = express();
app.use(express.json({ limit: "100kb" }));
app.use(cors());
app.use(rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false }));

app.get("/health", (_req, res) => res.json({ ok: true, model: MODEL }));

// Server-Sent Events helpers
function openSSE(req, res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });
  const ctrl = new AbortController();
  res.on("close", () => { if (!res.writableEnded) ctrl.abort(); });
  return ctrl;
}
const send = (res, ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`);

app.post("/explain", async (req, res) => {
  const { question = "", options = [], pageText = "" } = req.body || {};
  if (!question && !pageText) return res.status(400).json({ error: "No question or text provided." });
  const ctrl = openSSE(req, res);
  try {
    for await (const ev of explainStream({ question, options, pageText, model: MODEL, signal: ctrl.signal })) {
      send(res, ev);
    }
  } catch (e) {
    if (!ctrl.signal.aborted) {
      console.error(e);
      send(res, { type: "error", error: e.message || "Backend failed to reach the LLM." });
    }
  }
  res.end();
});

app.post("/followup", async (req, res) => {
  const { question = "", options = [], pageText = "", history = [], message = "" } = req.body || {};
  if (!String(message).trim()) return res.status(400).json({ error: "Empty message." });

  const ctx =
    `Context\nQuestion / text: ${String(question || pageText).slice(0, 3000)}\n` +
    `Options:\n${(Array.isArray(options) ? options : []).slice(0, 10).map((o, i) => `${i + 1}. ${String(o).slice(0, 500)}`).join("\n") || "(none)"}`;
  const past = (Array.isArray(history) ? history : [])
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-12)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 5000) }));

  const ctrl = openSSE(req, res);
  try {
    for await (const ev of streamGroq({
      model: MODEL,
      maxTokens: 2000,
      temperature: 0.4,
      signal: ctrl.signal,
      messages: [
        { role: "system", content: `${FOLLOWUP_SYSTEM}\n\n${ctx}` },
        ...past,
        { role: "user", content: String(message).slice(0, 2000) },
      ],
    })) {
      if (ev.type === "delta") send(res, ev);
    }
    send(res, { type: "done" });
  } catch (e) {
    if (!ctrl.signal.aborted) {
      console.error(e);
      send(res, { type: "error", error: e.message || "Backend failed to reach the LLM." });
    }
  }
  res.end();
});

app.listen(PORT, () => console.log(`Explainer backend on http://localhost:${PORT} (model: ${MODEL})`));
