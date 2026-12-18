// Streaming client for Groq's OpenAI-compatible chat API.
// Yields: {type:"delta",text} | {type:"throttled",ms} | {type:"usage",prompt_tokens,completion_tokens}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function* streamGroq({
  model,
  messages,
  json = false,
  maxTokens = 3000,
  temperature = 0.3,
  signal,
}) {
  const apiKey = process.env.GROQ_API_KEY;
  const baseUrl = process.env.LLM_BASE_URL || "https://api.groq.com/openai/v1";
  const body = {
    model,
    messages,
    stream: true,
    temperature,
    max_completion_tokens: maxTokens,
  };
  if (json && process.env.JSON_MODE !== "off") body.response_format = { type: "json_object" };
  if (model.includes("gpt-oss")) body.reasoning_effort = process.env.REASONING_EFFORT || "low";

  let res;
  for (let attempt = 0; attempt < 4; attempt++) {
    res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal,
    });
    if (res.status !== 429) break;
    // Free tier is rate limited: wait as instructed, then retry.
    const wait = Math.min(Math.max(Number(res.headers.get("retry-after")) || 8, 1) * 1000, 45000);
    yield { type: "throttled", ms: wait };
    await sleep(wait);
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Groq request failed (${res.status})`);
  }

  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let usage = null;
  outer: for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") break outer;
      let j;
      try { j = JSON.parse(payload); } catch { continue; }
      if (j.error) throw new Error(j.error.message || "Groq stream error");
      const d = j.choices?.[0]?.delta?.content;
      if (d) yield { type: "delta", text: d };
      usage = j.x_groq?.usage || j.usage || usage;
    }
  }
  if (usage) {
    yield {
      type: "usage",
      prompt_tokens: usage.prompt_tokens || 0,
      completion_tokens: usage.completion_tokens || 0,
    };
  }
}
