import { streamGroq } from "./groq.js";
import { explanationSchema, validate, parseModelJson } from "./schema.js";
import { EXPLAIN_SYSTEM } from "./prompts.js";

export function buildUserMessage({ question = "", options = [], pageText = "" }) {
  const opts = (Array.isArray(options) ? options : [])
    .slice(0, 10)
    .map((o, i) => `${i + 1}. ${String(o).slice(0, 500)}`)
    .join("\n");
  return (
    `Question / selected text:\n${String(question || pageText).slice(0, 3000)}\n\n` +
    `Options:\n${opts || "(none)"}`
  );
}

/**
 * Streams an explanation, validates it against the schema, and retries ONCE
 * (passing the validation error back to the model) if it fails.
 * Events: delta | retry | result | error
 */
export async function* explainStream({ question, options, pageText, model, signal, llm = streamGroq }) {
  const messages = [
    { role: "system", content: EXPLAIN_SYSTEM },
    { role: "user", content: buildUserMessage({ question, options, pageText }) },
  ];
  const meta = {
    model, attempts: 0, validFirstTry: false, firstTokenMs: null, totalMs: 0,
    promptTokens: 0, completionTokens: 0, estimated: false,
  };
  let throttled = 0;
  const t0 = Date.now();
  let lastError = "";

  for (let attempt = 1; attempt <= 2; attempt++) {
    meta.attempts = attempt;
    let text = "";
    let gotUsage = false;
    for await (const ev of llm({ model, messages, json: true, signal })) {
      if (ev.type === "delta") {
        if (meta.firstTokenMs === null) meta.firstTokenMs = Date.now() - t0 - throttled;
        text += ev.text;
        yield { type: "delta", text: ev.text };
      } else if (ev.type === "throttled") {
        throttled += ev.ms;
      } else if (ev.type === "usage") {
        gotUsage = true;
        meta.promptTokens += ev.prompt_tokens;
        meta.completionTokens += ev.completion_tokens;
      }
    }
    if (!gotUsage) {
      meta.estimated = true;
      meta.promptTokens += Math.ceil(JSON.stringify(messages).length / 4);
      meta.completionTokens += Math.ceil(text.length / 4);
    }

    let problem = null;
    let data = null;
    try {
      data = parseModelJson(text);
      const errs = validate(data, explanationSchema);
      if (errs.length) problem = errs.slice(0, 6).join("; ");
    } catch (e) {
      problem = `Invalid JSON: ${e.message}`;
    }

    if (!problem) {
      meta.validFirstTry = attempt === 1;
      meta.totalMs = Date.now() - t0 - throttled;
      yield { type: "result", data, meta };
      return;
    }
    lastError = problem;
    if (attempt === 1) {
      yield { type: "retry", error: problem };
      messages.push(
        { role: "assistant", content: text },
        {
          role: "user",
          content:
            `Your previous reply failed validation: ${problem}\n` +
            `Return the complete corrected JSON object only, matching the schema exactly.`,
        }
      );
    }
  }
  meta.totalMs = Date.now() - t0 - throttled;
  yield { type: "error", error: `Reply failed schema validation after one retry: ${lastError}`, meta };
}
