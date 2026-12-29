import unittest
from unittest.mock import patch

from youtube import (
    YouTubeAPIError,
    fetch_playlist,
    fetch_video,
    parse_iso8601_duration,
    parse_playlist_id,
    parse_youtube_resource,
)


class YouTubeTests(unittest.TestCase):
    def test_parses_playlist_ids_from_youtube_links(self):
        self.assertEqual(
            parse_playlist_id("https://www.youtube.com/playlist?list=PL0123456789"),
            "PL0123456789",
        )
        self.assertEqual(
            parse_playlist_id("https://youtu.be/video-id?list=PL0123456789"),
            "PL0123456789",
        )

    def test_rejects_non_youtube_or_non_playlist_links(self):
        with self.assertRaisesRegex(ValueError, "youtube.com"):
            parse_playlist_id("https://example.com/playlist?list=PL0123456789")
        with self.assertRaisesRegex(ValueError, "playlist ID"):
            parse_playlist_id("https://youtube.com/watch?v=video-id")

    def test_recognizes_playlist_and_common_video_link_formats(self):
        self.assertEqual(
            parse_youtube_resource("https://youtube.com/playlist?list=PL0123456789"),
            ("playlist", "PL0123456789"),
        )
        self.assertEqual(
            parse_youtube_resource("https://www.youtube.com/watch?v=114i2Kz-LZA&t=451s"),
            ("video", "114i2Kz-LZA"),
        )
        self.assertEqual(
            parse_youtube_resource("https://youtu.be/VgL5ux2bs9Q"),
            ("video", "VgL5ux2bs9Q"),
        )
        self.assertEqual(
            parse_youtube_resource("https://youtube.com/shorts/VgL5ux2bs9Q"),
            ("video", "VgL5ux2bs9Q"),
        )
        self.assertEqual(
            parse_youtube_resource("https://youtube.com/live/VgL5ux2bs9Q"),
            ("video", "VgL5ux2bs9Q"),
        )

    def test_rejects_youtube_pages_without_a_finite_video_or_playlist(self):
        with self.assertRaisesRegex(ValueError, "video or playlist"):
            parse_youtube_resource("https://www.youtube.com/@somechannel")

    def test_parses_iso8601_video_durations(self):
        self.assertEqual(parse_iso8601_duration("PT1H2M3S"), 3723)
        self.assertEqual(parse_iso8601_duration("PT5M"), 300)
        self.assertEqual(parse_iso8601_duration("PT45S"), 45)
        self.assertEqual(parse_iso8601_duration("P1DT2H"), 93600)

    def test_invalid_duration_is_an_explicit_error(self):
        with self.assertRaisesRegex(ValueError, "Unsupported YouTube video duration"):
            parse_iso8601_duration("not-a-duration")

    def test_fetches_real_playlist_metadata_and_video_durations(self):
        responses = iter([
            {"items": [{"snippet": {"title": "Actual Python playlist"}}]},
            {"items": [
                {"contentDetails": {"videoId": "video_1"}},
                {"contentDetails": {"videoId": "video_2"}},
            ]},
            {"items": [
                {
                    "id": "video_1",
                    "snippet": {"title": "Real lesson one"},
                    "contentDetails": {"duration": "PT12M"},
                },
                {
                    "id": "video_2",
                    "snippet": {"title": "Real lesson two"},
                    "contentDetails": {"duration": "PT30S"},
                },
            ]},
        ])
        with patch("youtube._get", side_effect=lambda *args: next(responses)):
            result = fetch_playlist(
                "https://youtube.com/playlist?list=PL0123456789",
                "test-key",
            )

        self.assertEqual(result["title"], "Actual Python playlist")
        self.assertEqual(result["video_count"], 2)
        self.assertEqual(result["total_seconds"], 750)
        self.assertEqual(result["videos"][0]["title"], "Real lesson one")
        self.assertEqual(result["videos"][1]["duration_seconds"], 30)
        self.assertEqual(
            result["videos"][0]["youtube_url"],
            "https://www.youtube.com/watch?v=video_1",
        )

    def test_missing_api_key_is_an_explicit_error(self):
        with self.assertRaisesRegex(YouTubeAPIError, "YOUTUBE_API_KEY is missing"):
            fetch_playlist("https://youtube.com/playlist?list=PL0123456789", "")

    def test_fetches_actual_metadata_for_a_single_video(self):
        response = {
            "items": [{
                "id": "114i2Kz-LZA",
                "snippet": {"title": "Actual video title"},
                "contentDetails": {"duration": "PT9M12S"},
            }]
        }
        with patch("youtube._get", return_value=response) as get:
            result = fetch_video(
                "https://www.youtube.com/watch?v=114i2Kz-LZA&t=451s",
                "test-key",
            )

        self.assertEqual(get.call_args.args[0], "videos")
        self.assertEqual(result["course_id"], "video:114i2Kz-LZA")
        self.assertEqual(result["title"], "Actual video title")
        self.assertEqual(result["video_count"], 1)
        self.assertEqual(result["total_seconds"], 552)
        self.assertEqual(result["videos"][0]["youtube_url"], "https://www.youtube.com/watch?v=114i2Kz-LZA")


if __name__ == "__main__":
    unittest.main()
