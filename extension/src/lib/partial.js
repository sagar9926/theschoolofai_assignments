// Best-effort parser for a JSON object that is still streaming in.
// Closes open strings/brackets and drops dangling tokens so the UI can
// render each field as soon as it appears. Returns null until "{" arrives.
export function parsePartial(text) {
  const start = text.indexOf("{");
  if (start < 0) return null;
  const s = text.slice(start);

  const stack = [];
  let inStr = false;
  let esc = false;
  for (const ch of s) {
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === "{" || ch === "[") stack.push(ch);
    else if (ch === "}" || ch === "]") stack.pop();
  }
  let out = s;
  if (inStr) {
    if (esc) out = out.slice(0, -1);
    out += '"';
  }
  const closers = stack.slice().reverse().map((c) => (c === "{" ? "}" : "]")).join("");

  for (let i = 0; i < 10; i++) {
    try {
      return JSON.parse(out + closers);
    } catch {
      let t = out.replace(/\s+$/, "");
      if (/[,:]$/.test(t)) t = t.slice(0, -1);
      else if (/"(?:[^"\\]|\\.)*"$/.test(t)) t = t.replace(/"(?:[^"\\]|\\.)*"$/, "");
      else t = t.replace(/[\w.+-]+$/, "");
      if (t === out) break;
      out = t;
    }
  }
  return null;
}
