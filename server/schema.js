// JSON Schema for the explanation + a tiny validator (type, required, properties,
// items, minItems, minLength) so the server needs no extra dependency.
export const explanationSchema = {
  type: "object",
  required: [
    "concept_name", "what_is_it", "why_needed", "how_it_works",
    "formulas", "example", "option_explanations", "key_takeaway",
  ],
  properties: {
    concept_name: { type: "string", minLength: 2 },
    what_is_it: { type: "string", minLength: 30 },
    why_needed: { type: "string", minLength: 30 },
    how_it_works: { type: "array", minItems: 2, items: { type: "string", minLength: 5 } },
    formulas: { type: "array", items: { type: "string", minLength: 1 } },
    example: {
      type: "object",
      required: ["description", "code"],
      properties: {
        description: { type: "string", minLength: 20 },
        code: { type: "string" },
      },
    },
    option_explanations: {
      type: "array",
      items: {
        type: "object",
        required: ["option", "explanation"],
        properties: {
          option: { type: "string", minLength: 1 },
          explanation: { type: "string", minLength: 5 },
        },
      },
    },
    key_takeaway: { type: "string", minLength: 10 },
  },
};

const typeOf = (v) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v);

export function validate(value, schema, path = "$") {
  const errs = [];
  const t = schema.type;
  if (t && typeOf(value) !== t) {
    return [`${path}: expected ${t}, got ${typeOf(value)}`];
  }
  if (t === "string" && schema.minLength && value.trim().length < schema.minLength) {
    errs.push(`${path}: must be at least ${schema.minLength} characters`);
  }
  if (t === "array") {
    if (schema.minItems && value.length < schema.minItems) {
      errs.push(`${path}: must have at least ${schema.minItems} items`);
    }
    if (schema.items) value.forEach((v, i) => errs.push(...validate(v, schema.items, `${path}[${i}]`)));
  }
  if (t === "object") {
    for (const k of schema.required || []) {
      if (!(k in value)) errs.push(`${path}.${k}: required property is missing`);
    }
    for (const [k, s] of Object.entries(schema.properties || {})) {
      if (k in value) errs.push(...validate(value[k], s, `${path}.${k}`));
    }
  }
  return errs;
}

// Strip ```json fences / stray prose, then parse. Throws on bad JSON.
export function parseModelJson(text) {
  let s = String(text).trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("no JSON object found in the reply");
  return JSON.parse(s.slice(a, b + 1));
}
