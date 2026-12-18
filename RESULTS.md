# Benchmark results

Run on 2026-12-18 against Groq, 10 fixed tasks per model (`server/benchmark-tasks.json`).

| Model | Tasks | Success | Valid JSON (1st try) | Valid JSON (after 1 retry) | Avg time to 1st token | Avg total latency | Tokens in / out | Cost (list price) |
|---|---|---|---|---|---|---|---|---|
| openai/gpt-oss-120b | 10 | 100% (10/10) | 90% (9/10) | 100% (10/10) | 1.70 s | 1.86 s | 6009 / 6450 | $0.0048 |
| openai/gpt-oss-20b | 10 | 100% (10/10) | 100% (10/10) | 100% (10/10) | 1.10 s | 1.10 s | 4877 / 4921 | $0.0018 |

**How to read it**
- **Success**: reply is schema-valid (after the one allowed retry), names the expected concept, and has one explanation per option.
- **Valid JSON (1st try / after retry)**: share of replies that passed schema validation without / with the single retry.
- **Latency**: wall-clock time excluding rate-limit waits; time to first token is when the first streamed chunk arrived.
- **Cost**: tokens used × Groq list price (gpt-oss-120b $0.15 in / $0.60 out per 1M; gpt-oss-20b $0.075 / $0.30). The free tier actually bills $0; this is the equivalent paid cost.

No failures.
