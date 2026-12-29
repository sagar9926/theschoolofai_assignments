import json
import re
import urllib.error
import urllib.parse
import urllib.request


API_BASE = "https://www.googleapis.com/youtube/v3"
MAX_PLAYLIST_VIDEOS = 200


class YouTubeAPIError(RuntimeError):
    pass


def parse_playlist_id(value):
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Enter a YouTube playlist link.")
    parsed = urllib.parse.urlparse(value.strip())
    host = (parsed.hostname or "").lower()
    if parsed.scheme not in {"http", "https"} or host not in {
        "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be",
    }:
        raise ValueError("Use a playlist link from youtube.com.")
    playlist_id = urllib.parse.parse_qs(parsed.query).get("list", [""])[0]
    if not re.fullmatch(r"[A-Za-z0-9_-]{10,100}", playlist_id):
        raise ValueError("This YouTube link does not contain a valid playlist ID.")
    return playlist_id


def parse_youtube_resource(value):
    """Recognize a YouTube playlist, standard video, Shorts, or live video URL."""
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Enter a YouTube video or playlist link.")
    parsed = urllib.parse.urlparse(value.strip())
    host = (parsed.hostname or "").lower()
    if parsed.scheme not in {"http", "https"} or host not in {
        "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be",
    }:
        raise ValueError("Use a video or playlist link from youtube.com.")

    playlist_id = urllib.parse.parse_qs(parsed.query).get("list", [""])[0]
    if playlist_id:
        if not re.fullmatch(r"[A-Za-z0-9_-]{10,100}", playlist_id):
            raise ValueError("This YouTube link does not contain a valid playlist ID.")
        return "playlist", playlist_id

    video_id = urllib.parse.parse_qs(parsed.query).get("v", [""])[0]
    if host == "youtu.be":
        video_id = parsed.path.strip("/").split("/", 1)[0]
    elif not video_id:
        path_parts = parsed.path.strip("/").split("/")
        if len(path_parts) == 2 and path_parts[0] in {"shorts", "live", "embed", "v"}:
            video_id = path_parts[1]
    if re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
        return "video", video_id
    raise ValueError("This link must point to a YouTube video or playlist.")


def parse_iso8601_duration(value):
    if not isinstance(value, str):
        raise ValueError("Video duration is missing from the YouTube response.")
    match = re.fullmatch(
        r"P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?",
        value,
    )
    if not match:
        raise ValueError(f"Unsupported YouTube video duration: {value}.")
    days, hours, minutes, seconds = (int(part or 0) for part in match.groups())
    return days * 86400 + hours * 3600 + minutes * 60 + seconds


def _get(resource, params, api_key):
    query = urllib.parse.urlencode({**params, "key": api_key})
    request = urllib.request.Request(f"{API_BASE}/{resource}?{query}")
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")
        try:
            detail = json.loads(detail).get("error", {}).get("message", detail)
        except json.JSONDecodeError:
            detail = detail[:300]
        raise YouTubeAPIError(
            f"YouTube Data API returned HTTP {error.code}. Check YOUTUBE_API_KEY, API access, and quota. {detail}"
        ) from error
    except urllib.error.URLError as error:
        raise YouTubeAPIError("Could not connect to the YouTube Data API. Check your internet connection.") from error
    except json.JSONDecodeError as error:
        raise YouTubeAPIError("YouTube returned a response that was not valid JSON.") from error


def fetch_playlist(url, api_key):
    """Fetch a public playlist's title, video titles, IDs, and actual durations."""
    if not api_key:
        raise YouTubeAPIError("YOUTUBE_API_KEY is missing. Add a YouTube Data API key to .env and restart.")
    resource_kind, playlist_id = parse_youtube_resource(url)
    if resource_kind != "playlist":
        raise ValueError("This URL is a video, not a playlist.")
    details = _get("playlists", {"part": "snippet,contentDetails", "id": playlist_id}, api_key)
    playlist_items = details.get("items")
    if not isinstance(playlist_items, list) or not playlist_items:
        raise YouTubeAPIError("That playlist was not found or is not public.")
    playlist = playlist_items[0]
    title = playlist.get("snippet", {}).get("title")
    if not isinstance(title, str) or not title.strip():
        raise YouTubeAPIError("YouTube did not return a title for this playlist.")

    entries = []
    page_token = ""
    while True:
        params = {"part": "snippet,contentDetails", "playlistId": playlist_id, "maxResults": "50"}
        if page_token:
            params["pageToken"] = page_token
        page = _get("playlistItems", params, api_key)
        items = page.get("items", [])
        if not isinstance(items, list):
            raise YouTubeAPIError("YouTube returned an invalid playlist-items list.")
        for item in items:
            video_id = item.get("contentDetails", {}).get("videoId")
            if isinstance(video_id, str) and video_id:
                entries.append(video_id)
                if len(entries) > MAX_PLAYLIST_VIDEOS:
                    raise YouTubeAPIError(
                        f"This planner supports playlists up to {MAX_PLAYLIST_VIDEOS} videos. Use a shorter playlist."
                    )
        page_token = page.get("nextPageToken") or ""
        if not page_token:
            break

    videos_by_id = {}
    for start in range(0, len(entries), 50):
        batch = entries[start:start + 50]
        response = _get(
            "videos",
            {"part": "snippet,contentDetails", "id": ",".join(batch)},
            api_key,
        )
        items = response.get("items", [])
        if not isinstance(items, list):
            raise YouTubeAPIError("YouTube returned an invalid video-details list.")
        for item in items:
            video_id = item.get("id")
            snippet = item.get("snippet", {})
            content = item.get("contentDetails", {})
            if not isinstance(video_id, str) or not isinstance(snippet, dict):
                continue
            duration = parse_iso8601_duration(content.get("duration"))
            if duration > 0:
                videos_by_id[video_id] = {
                    "video_id": video_id,
                    "title": snippet.get("title") or "Untitled video",
                    "duration_seconds": duration,
                    "youtube_url": f"https://www.youtube.com/watch?v={video_id}",
                }

    videos = [videos_by_id[video_id] for video_id in entries if video_id in videos_by_id]
    if not videos:
        raise YouTubeAPIError("No public videos with readable durations were found in that playlist.")
    return {
        "course_id": playlist_id,
        "title": title.strip(),
        "source_url": f"https://www.youtube.com/playlist?list={playlist_id}",
        "videos": videos,
        "video_count": len(videos),
        "total_seconds": sum(video["duration_seconds"] for video in videos),
    }


def fetch_video(url, api_key):
    """Fetch real metadata and duration for one public YouTube video."""
    if not api_key:
        raise YouTubeAPIError("YOUTUBE_API_KEY is missing. Add a YouTube Data API key to .env and restart.")
    resource_kind, video_id = parse_youtube_resource(url)
    if resource_kind != "video":
        raise ValueError("This URL is a playlist, not a video.")
    response = _get(
        "videos",
        {"part": "snippet,contentDetails", "id": video_id},
        api_key,
    )
    items = response.get("items")
    if not isinstance(items, list) or not items:
        raise YouTubeAPIError("That video was not found or is not publicly available.")
    item = items[0]
    snippet = item.get("snippet", {})
    content = item.get("contentDetails", {})
    if not isinstance(snippet, dict) or not isinstance(content, dict):
        raise YouTubeAPIError("YouTube returned incomplete details for this video.")
    duration = parse_iso8601_duration(content.get("duration"))
    if duration <= 0:
        raise YouTubeAPIError("YouTube did not return a watchable duration for this video.")
    return {
        "course_id": f"video:{video_id}",
        "title": snippet.get("title") or "Untitled video",
        "source_url": f"https://www.youtube.com/watch?v={video_id}",
        "videos": [{
            "video_id": video_id,
            "title": snippet.get("title") or "Untitled video",
            "duration_seconds": duration,
            "youtube_url": f"https://www.youtube.com/watch?v={video_id}",
        }],
        "video_count": 1,
        "total_seconds": duration,
    }


def fetch_youtube_resource(url, api_key):
    resource_kind, _ = parse_youtube_resource(url)
    if resource_kind == "playlist":
        return fetch_playlist(url, api_key)
    return fetch_video(url, api_key)
