// Turn the structured explanation back into Markdown (used as chat history for follow-ups).
export function toMarkdown(d) {
  if (!d) return "";
  const out = [];
  out.push(`## Concept Name\n${d.concept_name || ""}`);
  out.push(`## What is it?\n${d.what_is_it || ""}`);
  out.push(`## Why do we need it?\n${d.why_needed || ""}`);
  const steps = (d.how_it_works || []).map((s, i) => `${i + 1}. ${s}`).join("\n");
  const f = (d.formulas || []).map((x) => `$$${x}$$`).join("\n");
  out.push(`## How does it work?\n${steps}${f ? "\n" + f : ""}`);
  if (d.example) out.push(`## Example\n${d.example.description || ""}${d.example.code ? "\n```python\n" + d.example.code + "\n```" : ""}`);
  const opts = (d.option_explanations || []).map((o) => `- **${o.option}** — ${o.explanation}`).join("\n");
  if (opts) out.push(`## Option Explanation\n${opts}`);
  out.push(`## Key Takeaway\n${d.key_takeaway || ""}`);
  return out.join("\n\n");
}
