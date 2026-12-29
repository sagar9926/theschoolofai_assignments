import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from agent import (
    GROQ_API_KEY,
    GROQ_MODEL,
    TOOL_DEFINITIONS,
    YOUTUBE_API_KEY,
    run_agent,
)
from youtube import parse_youtube_resource


BASE_DIR = Path(__file__).resolve().parent
LOG_DIR = BASE_DIR / "logs"
LOG_FILE = LOG_DIR / "agent_runs.jsonl"
MAX_REQUEST_BYTES = 8_000_000
MAX_YOUTUBE_LINKS = 5


class AppHandler(BaseHTTPRequestHandler):
    def _json(self, status, payload):
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/":
            content = (BASE_DIR / "index.html").read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)
            return
        if self.path == "/api/tools":
            self._json(200, {"tools": TOOL_DEFINITIONS})
            return
        if self.path == "/api/status":
            missing = []
            if not GROQ_API_KEY:
                missing.append("GROQ_API_KEY")
            if not YOUTUBE_API_KEY:
                missing.append("YOUTUBE_API_KEY")
            ready = not missing
            self._json(200, {
                "groq": "ready" if GROQ_API_KEY else "missing_key",
                "youtube": "ready" if YOUTUBE_API_KEY else "missing_key",
                "model": GROQ_MODEL,
                "message": (
                    "Groq and YouTube Data API are configured."
                    if ready
                    else f"Add {', '.join(missing)} to .env, then restart the app."
                ),
            })
            return
        self._json(404, {"error": "Not found."})

    def do_POST(self):
        if self.path != "/api/agent":
            self._json(404, {"error": "Not found."})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._json(400, {"error": "Invalid Content-Length header."})
            return
        if length <= 0 or length > MAX_REQUEST_BYTES:
            self._json(413, {"error": "Request must be under 8 MB."})
            return
        content_type = self.headers.get("Content-Type", "")
        if not content_type.lower().startswith("application/json"):
            self._json(415, {"error": "Submit YouTube links and study settings as JSON."})
            return
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(payload, dict):
                raise ValueError("Request body must be a JSON object.")
            youtube_urls = payload.get("youtube_urls")
            if (
                not isinstance(youtube_urls, list)
                or not 1 <= len(youtube_urls) <= MAX_YOUTUBE_LINKS
                or any(not isinstance(url, str) for url in youtube_urls)
            ):
                raise ValueError(f"Add between 1 and {MAX_YOUTUBE_LINKS} YouTube video or playlist links.")
            for url in youtube_urls:
                parse_youtube_resource(url)
            if payload.get("groq_consent") is not True:
                raise ValueError("Confirm that YouTube content and study settings may be sent to Groq.")
            if payload.get("youtube_consent") is not True:
                raise ValueError("Confirm that YouTube links may be sent to the YouTube Data API.")
            study_mode = payload.get("study_mode", "")
            if not isinstance(study_mode, str) or study_mode not in {"one_at_a_time", "mix_daily"}:
                raise ValueError("Choose one-at-a-time or mix-daily study mode.")
            minutes_per_day = payload.get("minutes_per_day")
            if isinstance(minutes_per_day, bool) or not isinstance(minutes_per_day, int):
                raise ValueError("Study time must be a whole number from 5 to 480 minutes per day.")
            if not 5 <= minutes_per_day <= 480:
                raise ValueError("Study time must be between 5 and 480 minutes per day.")
        except UnicodeDecodeError:
            self._json(400, {"error": "Request body must be UTF-8 JSON."})
            return
        except json.JSONDecodeError:
            self._json(400, {"error": "Request body must be valid JSON."})
            return
        except ValueError as error:
            self._json(400, {"error": str(error)})
            return

        missing_keys = []
        if not GROQ_API_KEY:
            missing_keys.append("GROQ_API_KEY")
        if not YOUTUBE_API_KEY:
            missing_keys.append("YOUTUBE_API_KEY")
        if missing_keys:
            self._json(503, {
                "error": f"Add {', '.join(missing_keys)} to .env and restart the app before creating a plan."
            })
            return

        query = (
            "Create a learning plan from the user's actual YouTube videos and playlists. "
            "Use the selected study mode and daily study time. Do not add links or videos."
        )
        try:
            result = run_agent(
                query,
                youtube_urls=youtube_urls,
                study_mode=study_mode,
                minutes_per_day=minutes_per_day,
            )
        except ValueError as error:
            self._json(400, {"error": str(error)})
            return
        except RuntimeError as error:
            self._json(502, {"error": str(error)})
            return

        log_saved = payload.get("save_log") is True
        if log_saved:
            try:
                LOG_DIR.mkdir(exist_ok=True)
                with LOG_FILE.open("a", encoding="utf-8") as log:
                    log.write(json.dumps({"query": query, **result}, ensure_ascii=False) + "\n")
            except OSError as error:
                self._json(500, {"error": f"Could not save the opted-in run log: {error}"})
                return
        result["log_saved"] = log_saved
        self._json(200, result)

    def log_message(self, fmt, *args):
        print(f"{self.address_string()} - {fmt % args}")


if __name__ == "__main__":
    print("Skill Gap Coach app: http://127.0.0.1:8000")
    print(f"Groq model: {GROQ_MODEL}")
    print(f"YouTube Data API key configured: {bool(YOUTUBE_API_KEY)}")
    HTTPServer(("127.0.0.1", 8000), AppHandler).serve_forever()
