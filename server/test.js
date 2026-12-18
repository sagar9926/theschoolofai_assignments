// Offline tests (no network, no API key): validator, retry-with-error, partial-JSON parser.
import assert from "node:assert/strict";
import { explanationSchema, validate, parseModelJson } from "./schema.js";
import { explainStream } from "./explain.js";
import { parsePartial } from "../extension/src/lib/partial.js";

const good = {
  concept_name: "Softmax",
  what_is_it: "Softmax turns a list of raw scores into probabilities that add up to one.",
  why_needed: "Models output unbounded scores; we need a probability distribution to choose a class.",
  how_it_works: ["Exponentiate each score.", "Divide by the sum of all exponentials."],
  formulas: ["\\sigma(z)_i = \\frac{e^{z_i}}{\\sum_j e^{z_j}}"],
  example: { description: "Scores for cat, dog and bird become 70%, 20% and 10%.", code: "import numpy as np\nprint(np.exp([2,1])/np.exp([2,1]).sum())" },
  option_explanations: [{ option: "Softmax", explanation: "Correct: produces a distribution summing to 1." }],
  key_takeaway: "Softmax maps scores to probabilities.",
};
let passed = 0;
const ok = (name) => { passed++; console.log("  ✓", name); };

// 1. validator
assert.deepEqual(validate(good, explanationSchema), []); ok("valid object passes");
const bad = { ...good }; delete bad.key_takeaway;
assert.match(validate(bad, explanationSchema)[0], /key_takeaway: required/); ok("missing field is reported");
assert.match(validate({ ...good, how_it_works: "x" }, explanationSchema)[0], /expected array/); ok("wrong type is reported");
assert.deepEqual(parseModelJson("```json\n" + JSON.stringify(good) + "\n```"), good); ok("code fences are stripped");

// 2. retry once, with the error message included
const fake = (replies, seen) => async function* ({ messages }) {
  seen.push(messages);
  const text = replies.shift();
  for (let i = 0; i < text.length; i += 25) yield { type: "delta", text: text.slice(i, i + 25) };
  yield { type: "usage", prompt_tokens: 100, completion_tokens: 50 };
};
async function collect(replies) {
  const seen = [], events = [];
  for await (const ev of explainStream({ question: "q", options: ["a"], model: "m", llm: fake(replies, seen) })) events.push(ev);
  return { seen, events };
}
{
  const { seen, events } = await collect([JSON.stringify(bad), JSON.stringify(good)]);
  const types = events.map((e) => e.type);
  assert.ok(types.includes("retry")); assert.equal(types.at(-1), "result");
  const r = events.at(-1);
  assert.equal(r.meta.attempts, 2); assert.equal(r.meta.validFirstTry, false);
  assert.equal(r.meta.promptTokens, 200);
  const retryMsg = seen[1].at(-1).content;
  assert.match(retryMsg, /failed validation/); assert.match(retryMsg, /key_takeaway/);
  assert.equal(seen[1].at(-2).role, "assistant");
  ok("invalid reply -> retried once, error message sent back, then valid");
}
{
  const { events } = await collect([JSON.stringify(good)]);
  assert.equal(events.at(-1).meta.attempts, 1); assert.equal(events.at(-1).meta.validFirstTry, true);
  assert.ok(!events.some((e) => e.type === "retry")); ok("valid first reply -> no retry");
}
{
  const { events } = await collect(["not json at all", "{still broken"]);
  assert.equal(events.at(-1).type, "error"); assert.match(events.at(-1).error, /after one retry/);
  ok("two bad replies -> error (only one retry)");
}

// 3. partial JSON parser: every prefix parses without throwing, final matches
const full = JSON.stringify(good);
let last = null;
for (let i = 1; i <= full.length; i++) { const p = parsePartial(full.slice(0, i)); if (p) last = p; }
assert.deepEqual(last, good);
assert.equal(parsePartial(full.slice(0, 40)).concept_name, "Softmax");
ok("partial parser handles every prefix of a streaming reply");

console.log(`\n${passed} checks passed`);
