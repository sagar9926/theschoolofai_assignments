// Runs the baseline task set on each model and writes ../RESULTS.md + results.json.
//   npm run benchmark
import "dotenv/config";
import fs from "node:fs";
import { explainStream } from "./explain.js";

const MODELS = (process.env.BENCH_MODELS || "openai/gpt-oss-120b,openai/gpt-oss-20b")
  .split(",").map((s) => s.trim()).filter(Boolean);
// List prices, USD per 1M tokens (verify on groq.com/pricing; edit if they change).
const PRICES = {
  "openai/gpt-oss-120b": { in: 0.15, out: 0.6 },
  "openai/gpt-oss-20b": { in: 0.075, out: 0.3 },
};
// Free tier allows ~8,000 tokens/min, so pace requests.
const DELAY = Number(process.env.BENCH_DELAY_MS || 20000);
const tasks = JSON.parse(fs.readFileSync(new URL("./benchmark-tasks.json", import.meta.url), "utf8"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Success = schema-valid (after the allowed retry) AND the concept matches the task's
// expected keyword AND there is one option explanation per option.
function qualityOk(task, d) {
  const hay = `${d.concept_name} ${d.what_is_it}`.toLowerCase();
  const kw = task.expect.some((k) => hay.includes(k.toLowerCase()));
  const opts = task.options.length ? d.option_explanations.length === task.options.length : true;
  return kw && opts;
}

const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const pct = (n, d) => `${Math.round((100 * n) / d)}% (${n}/${d})`;

async function runTask(model, task) {
  const row = { id: task.id, valid: false, validFirstTry: false, success: false, firstTokenMs: null, totalMs: 0, promptTokens: 0, completionTokens: 0, error: "" };
  try {
    for await (const ev of explainStream({ question: task.question, options: task.options, model })) {
      if (ev.type === "result") {
        Object.assign(row, { valid: true, validFirstTry: ev.meta.validFirstTry, success: qualityOk(task, ev.data) });
        Object.assign(row, { firstTokenMs: ev.meta.firstTokenMs, totalMs: ev.meta.totalMs, promptTokens: ev.meta.promptTokens, completionTokens: ev.meta.completionTokens });
      } else if (ev.type === "error") {
        row.error = ev.error;
        Object.assign(row, { firstTokenMs: ev.meta.firstTokenMs, totalMs: ev.meta.totalMs, promptTokens: ev.meta.promptTokens, completionTokens: ev.meta.completionTokens });
      }
    }
  } catch (e) {
    row.error = e.message;
  }
  return row;
}

const all = {};
for (const model of MODELS) {
  console.log(`\n== ${model} ==`);
  all[model] = [];
  for (const [i, task] of tasks.entries()) {
    const row = await runTask(model, task);
    all[model].push(row);
    console.log(`${task.id.padEnd(24)} valid=${row.valid} first=${row.validFirstTry} ok=${row.success} ${Math.round(row.totalMs)}ms ${row.error ? "ERR " + row.error.slice(0, 80) : ""}`);
    if (i < tasks.length - 1) await sleep(DELAY);
  }
}

const lines = [];
lines.push("| Model | Tasks | Success | Valid JSON (1st try) | Valid JSON (after 1 retry) | Avg time to 1st token | Avg total latency | Tokens in / out | Cost (list price) |");
lines.push("|---|---|---|---|---|---|---|---|---|");
for (const model of MODELS) {
  const r = all[model];
  const n = r.length;
  const ran = r.filter((x) => x.totalMs > 0);
  const tin = r.reduce((s, x) => s + x.promptTokens, 0);
  const tout = r.reduce((s, x) => s + x.completionTokens, 0);
  const p = PRICES[model];
  const cost = p ? `$${((tin * p.in + tout * p.out) / 1e6).toFixed(4)}` : "n/a";
  lines.push(
    `| ${model} | ${n} | ${pct(r.filter((x) => x.success).length, n)} | ${pct(r.filter((x) => x.validFirstTry).length, n)} | ${pct(r.filter((x) => x.valid).length, n)} | ` +
    `${(avg(ran.map((x) => x.firstTokenMs ?? 0)) / 1000).toFixed(2)} s | ${(avg(ran.map((x) => x.totalMs)) / 1000).toFixed(2)} s | ${tin} / ${tout} | ${cost} |`
  );
}

const failures = [];
for (const model of MODELS) {
  for (const x of all[model]) if (!x.success) failures.push(`- \`${model}\` / ${x.id}: ${x.error || (x.valid ? "valid JSON but wrong or incomplete concept" : "invalid")}`);
}

const md = `# Benchmark results

Run on ${new Date().toISOString().slice(0, 10)} against Groq, ${tasks.length} fixed tasks per model (\`server/benchmark-tasks.json\`).

${lines.join("\n")}

**How to read it**
- **Success**: reply is schema-valid (after the one allowed retry), names the expected concept, and has one explanation per option.
- **Valid JSON (1st try / after retry)**: share of replies that passed schema validation without / with the single retry.
- **Latency**: wall-clock time excluding rate-limit waits; time to first token is when the first streamed chunk arrived.
- **Cost**: tokens used × Groq list price (gpt-oss-120b $0.15 in / $0.60 out per 1M; gpt-oss-20b $0.075 / $0.30). The free tier actually bills $0; this is the equivalent paid cost.

${failures.length ? "**Failures**\n" + failures.join("\n") : "No failures."}
`;
fs.writeFileSync(new URL("../RESULTS.md", import.meta.url), md);
fs.writeFileSync(new URL("./results.json", import.meta.url), JSON.stringify(all, null, 2));
console.log("\n" + lines.join("\n") + "\n\nWrote ../RESULTS.md and results.json");
