import React from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";

export function Md({ children }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>
      {children}
    </ReactMarkdown>
  );
}

const str = (v) => (typeof v === "string" ? v : "");
const list = (v) => (Array.isArray(v) ? v : []);
const bare = (f) => str(f).replace(/^\s*\${1,2}|\${1,2}\s*$/g, "").trim();

// Renders a (possibly still-streaming) explanation object, section by section.
export default function Explanation({ data }) {
  const d = data || {};
  const steps = list(d.how_it_works).filter((s) => typeof s === "string" && s);
  const formulas = list(d.formulas).map(bare).filter(Boolean);
  const ex = d.example && typeof d.example === "object" ? d.example : {};
  const opts = list(d.option_explanations).filter((o) => o && typeof o === "object" && o.option);

  return (
    <article className="md">
      {str(d.concept_name) && (<><h2>Concept Name</h2><Md>{`**${d.concept_name}**`}</Md></>)}
      {str(d.what_is_it) && (<><h2>What is it?</h2><Md>{d.what_is_it}</Md></>)}
      {str(d.why_needed) && (<><h2>Why do we need it?</h2><Md>{d.why_needed}</Md></>)}
      {(steps.length > 0 || formulas.length > 0) && (
        <>
          <h2>How does it work?</h2>
          {steps.length > 0 && <ol>{steps.map((s, i) => <li key={i}><Md>{s}</Md></li>)}</ol>}
          {formulas.map((f, i) => <Md key={i}>{`$$\n${f}\n$$`}</Md>)}
        </>
      )}
      {str(ex.description) && (
        <>
          <h2>Example</h2>
          <Md>{ex.description}</Md>
          {str(ex.code).trim() && <pre><code>{ex.code}</code></pre>}
        </>
      )}
      {opts.length > 0 && (
        <>
          <h2>Option Explanation</h2>
          <ul>{opts.map((o, i) => <li key={i}><Md>{`**${str(o.option)}** — ${str(o.explanation)}`}</Md></li>)}</ul>
        </>
      )}
      {str(d.key_takeaway) && (<><h2>Key Takeaway</h2><Md>{d.key_takeaway}</Md></>)}
    </article>
  );
}
