# Assignment 3 — Skill Gap Coach Learning Planner

A small learning-planner app: add public YouTube video or playlist links, choose a study mode and daily time, and get a schedule built from actual video titles and durations. Standard watch links, Shorts, live-video links, and playlist links are supported. There is no resume upload, job search, Apply action, invented course, or sample video data.

## Configure API keys

1. Create a Groq API key at <https://console.groq.com/keys>.
2. Create a YouTube Data API key in Google Cloud Console and enable **YouTube Data API v3** for that project.
3. Create `assignment3/.env` from `.env.example` and add your keys:

   ```text
   GROQ_API_KEY=your-groq-key
   GROQ_MODEL=openai/gpt-oss-20b
   YOUTUBE_API_KEY=your-youtube-data-api-key
   ```

   `.env` is excluded by `.gitignore`. Never commit API keys. Restart the app after changing `.env`.

## Run

```bash
python3 app.py
```

Open <http://127.0.0.1:8000>, add up to five public YouTube video or playlist links, select a study mode and daily minutes, and create a plan. Each playlist can have at most 200 videos.

## What the agent does

Each Groq call receives the complete conversation so far, including prior model responses, tool calls, and tool results. The loop requires these three successful custom tools before accepting a final answer:

1. **`fetch_youtube_content`** — fetches actual public video or playlist titles and durations from YouTube Data API v3.
2. **`analyze_youtube_content`** — calculates source/video counts, total watch time, and actual shortest/longest video durations.
3. **`create_learning_plan`** — schedules those returned videos using the selected mode (`one_at_a_time` or `mix_daily`) and daily study minutes.

The app displays model decisions, every tool call/result, and the final answer as an action log; it does not expose private chain-of-thought. Tool schemas and helpful error messages are available in the UI and `/api/tools`.

The schedule includes source day ranges, total video time, a finish date, an estimate at 1.5× playback, and a daily session. **Mark today as done** saves progress in this browser's local storage; it does not track whether a video was actually watched. Video links open at the scheduled start point when a video spans more than one study day.

## Privacy and real data

- YouTube links and IDs are sent to YouTube Data API only after the user checks the consent box. Video metadata and lengths come from the API.
- Video titles, fetched durations, and study settings are sent to Groq only after the user checks the separate consent box.
- A run is not written to disk by default. Opting in saves the conversation and tool results to `logs/agent_runs.jsonl`; review it before sharing.
- Groq and YouTube API keys are never included in the run trace.

## Troubleshooting

Groq documents HTTP 403 as a permission restriction. The configured `openai/gpt-oss-20b` model is listed in its supported-model catalog. Verify that the current API key is valid and has access, replace any key that was previously exposed, update `GROQ_API_KEY` in `.env`, and restart the app. Never paste API keys into chat or commit them.

## Tests

```bash
python3 -m unittest discover -s . -p 'test_*.py' -v
```

Tests use local fixtures and mocked network/model calls. Live YouTube fetching requires a configured YouTube Data API key.

## LMS submission

- Record a YouTube video showing the app and its visible tool trace.
- Add a real, reviewed, redacted run log to the GitHub repository, and describe which tools were used for each example. Do not publish `.env` or API keys.
