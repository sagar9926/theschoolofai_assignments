import io
import json
import urllib.error
import unittest
from unittest.mock import patch

import agent


def course(course_id, title, durations):
    videos = [
        {
            "video_id": f"{course_id}-video-{index}",
            "title": f"{title} lesson {index}",
            "duration_seconds": duration,
            "youtube_url": f"https://www.youtube.com/watch?v={course_id}-video-{index}",
        }
        for index, duration in enumerate(durations, start=1)
    ]
    return {
        "course_id": course_id,
        "title": title,
        "source_url": f"https://www.youtube.com/playlist?list={course_id}",
        "videos": videos,
        "video_count": len(videos),
        "total_seconds": sum(durations),
    }


def tool_call(tool_name, arguments):
    return json.dumps({"tool_name": tool_name, "tool_arguments": arguments})


class AgentToolTests(unittest.TestCase):
    def setUp(self):
        self.courses = [
            course("playlist_aaa1", "Python course", [250, 150]),
            course("playlist_bbb2", "SQL course", [300]),
        ]
        self.context = {
            "courses": self.courses,
            "study_mode": "one_at_a_time",
            "minutes_per_day": 5,
        }

    def test_duration_analysis_uses_actual_video_data(self):
        result = agent.analyze_youtube_content(self.courses)
        self.assertEqual(result["source_count"], 2)
        self.assertEqual(result["total_video_count"], 3)
        self.assertEqual(result["total_seconds"], 700)
        self.assertEqual(result["courses"][0]["average_video_seconds"], 200)
        self.assertEqual(result["courses"][0]["shortest_video_seconds"], 150)
        self.assertEqual(result["courses"][0]["longest_video_seconds"], 250)

    def test_duration_analysis_rejects_missing_content(self):
        with self.assertRaisesRegex(agent.ToolInputError, "Fetch at least one"):
            agent.analyze_youtube_content([])

    def test_groq_request_identifies_the_app_with_a_descriptive_user_agent(self):
        response = io.BytesIO(json.dumps({
            "choices": [{"message": {"content": '{"answer":"ok"}'}}]
        }).encode())
        with patch.object(agent, "GROQ_API_KEY", "test-key"), patch(
            "agent.urllib.request.urlopen", return_value=response
        ) as open_url:
            content = agent.call_llm([{"role": "user", "content": "test"}])
        request = open_url.call_args.args[0]
        self.assertEqual(content, '{"answer":"ok"}')
        self.assertEqual(request.get_header("User-agent"), "SkillGapCoach/1.0")

    def test_groq_403_surfaces_access_guidance_without_exposing_the_key(self):
        error = urllib.error.HTTPError(
            "https://api.groq.com/openai/v1/chat/completions",
            403,
            "Forbidden",
            {},
            io.BytesIO(b'{"error":"error code: 1010"}'),
        )
        with patch.object(agent, "GROQ_API_KEY", "private-test-key"), patch(
            "agent.urllib.request.urlopen", side_effect=error
        ):
            with self.assertRaises(RuntimeError) as caught:
                agent.call_llm([{"role": "user", "content": "test"}])
        message = str(caught.exception)
        self.assertIn("error code: 1010", message)
        self.assertIn("Groq denied access", message)
        self.assertNotIn("private-test-key", message)

    def test_sequential_plan_uses_actual_durations_and_courses(self):
        result = agent.create_learning_plan(
            ["playlist_aaa1", "playlist_bbb2"],
            "one_at_a_time",
            5,
            self.context,
        )
        self.assertEqual(result["total_video_count"], 3)
        self.assertEqual(result["total_seconds"], 700)
        self.assertEqual(result["planned_days"], 3)
        self.assertEqual(result["days_at_1_5x"], 2)
        self.assertEqual(
            [(course["title"], course["first_day"], course["last_day"]) for course in result["courses"]],
            [("Python course", 1, 2), ("SQL course", 3, 3)],
        )
        self.assertTrue(all(day["total_seconds"] <= 300 for day in result["days"]))
        self.assertEqual(sum(day["total_seconds"] for day in result["days"]), 700)

    def test_mix_daily_schedules_each_active_course_and_all_video_time(self):
        result = agent.create_learning_plan(
            ["playlist_aaa1", "playlist_bbb2"],
            "mix_daily",
            5,
            {**self.context, "study_mode": "mix_daily"},
        )
        first_day_courses = {session["course_id"] for session in result["days"][0]["sessions"]}
        self.assertEqual(first_day_courses, {"playlist_aaa1", "playlist_bbb2"})
        self.assertEqual(result["total_seconds"], 700)
        self.assertEqual(sum(day["total_seconds"] for day in result["days"]), 700)
        self.assertTrue(all(day["total_seconds"] <= 300 for day in result["days"]))

    def test_plan_rejects_an_order_that_omits_a_youtube_source(self):
        with self.assertRaisesRegex(agent.ToolInputError, "each course_id"):
            agent.create_learning_plan(
                ["playlist_aaa1"],
                "one_at_a_time",
                5,
                self.context,
            )

    def test_full_history_contains_each_youtube_tool_result(self):
        replies = [
            tool_call("fetch_youtube_content", {}),
            tool_call("analyze_youtube_content", {}),
            tool_call("create_learning_plan", {
                "course_order": ["playlist_aaa1", "playlist_bbb2"],
                "study_mode": "one_at_a_time",
                "minutes_per_day": 5,
            }),
            '{"answer":"I scheduled the videos using the returned durations."}',
        ]
        conversations = []

        def fake_llm(messages):
            conversations.append([dict(message) for message in messages])
            return replies.pop(0)

        with patch.object(agent, "YOUTUBE_API_KEY", "test-key"), patch(
            "agent.fetch_youtube_resource", side_effect=self.courses
        ):
            result = agent.run_agent(
                "Create a study plan from these YouTube links.",
                youtube_urls=[
                    "https://youtube.com/playlist?list=playlist_aaa1",
                    "https://youtube.com/playlist?list=playlist_bbb2",
                ],
                study_mode="one_at_a_time",
                minutes_per_day=5,
                llm=fake_llm,
            )

        self.assertEqual(result["llm_calls"], 4)
        names = [event["name"] for event in result["events"] if event["type"] == "tool_call"]
        self.assertEqual(names, ["fetch_youtube_content", "analyze_youtube_content", "create_learning_plan"])
        self.assertIn("Tool result from fetch_youtube_content", conversations[1][-1]["content"])
        self.assertIn("Tool result from analyze_youtube_content", conversations[2][-1]["content"])
        self.assertIn("lesson 1", conversations[3][-1]["content"])

    def test_individual_video_link_runs_through_learning_plan(self):
        video_course = course("video:114i2Kz-LZA", "Actual single video", [552])
        replies = iter([
            tool_call("fetch_youtube_content", {}),
            tool_call("analyze_youtube_content", {}),
            tool_call("create_learning_plan", {
                "course_order": ["video:114i2Kz-LZA"],
                "study_mode": "one_at_a_time",
                "minutes_per_day": 30,
            }),
            '{"answer":"The single video is scheduled."}',
        ])
        with patch.object(agent, "YOUTUBE_API_KEY", "test-key"), patch(
            "agent.fetch_youtube_resource", return_value=video_course
        ):
            result = agent.run_agent(
                "Plan this video.",
                ["https://www.youtube.com/watch?v=114i2Kz-LZA&t=451s"],
                "one_at_a_time",
                30,
                llm=lambda messages: next(replies),
            )
        self.assertEqual(result["answer"], "The single video is scheduled.")
        self.assertEqual(result["llm_calls"], 4)

    def test_final_answer_is_not_accepted_before_all_tools_succeed(self):
        replies = iter([
            '{"answer":"Premature answer."}',
            tool_call("fetch_youtube_content", {}),
            tool_call("analyze_youtube_content", {}),
            tool_call("create_learning_plan", {
                "course_order": ["playlist_aaa1", "playlist_bbb2"],
                "study_mode": "one_at_a_time",
                "minutes_per_day": 5,
            }),
            '{"answer":"The plan is ready."}',
        ])

        with patch.object(agent, "YOUTUBE_API_KEY", "test-key"), patch(
            "agent.fetch_youtube_resource", side_effect=self.courses
        ):
            result = agent.run_agent(
                "Create a plan.",
                ["https://youtube.com/playlist?list=playlist_aaa1", "https://youtube.com/playlist?list=playlist_bbb2"],
                "one_at_a_time",
                5,
                llm=lambda messages: next(replies),
            )
        self.assertEqual(result["llm_calls"], 5)
        self.assertEqual(result["answer"], "The plan is ready.")
        self.assertTrue(any(event["type"] == "protocol_error" for event in result["events"]))

    def test_failed_tool_result_is_reported_to_the_next_model_call(self):
        replies = iter([
            tool_call("fetch_youtube_content", {}),
            tool_call("analyze_youtube_content", {}),
            tool_call("create_learning_plan", {
                "course_order": ["not-a-real-course"],
                "study_mode": "one_at_a_time",
                "minutes_per_day": 5,
            }),
            tool_call("create_learning_plan", {
                "course_order": ["playlist_aaa1", "playlist_bbb2"],
                "study_mode": "one_at_a_time",
                "minutes_per_day": 5,
            }),
            '{"answer":"The plan is ready."}',
        ])
        conversations = []

        def fake_llm(messages):
            conversations.append([dict(message) for message in messages])
            return next(replies)

        with patch.object(agent, "YOUTUBE_API_KEY", "test-key"), patch(
            "agent.fetch_youtube_resource", side_effect=self.courses
        ):
            result = agent.run_agent(
                "Create a plan.",
                ["https://youtube.com/playlist?list=playlist_aaa1", "https://youtube.com/playlist?list=playlist_bbb2"],
                "one_at_a_time",
                5,
                llm=fake_llm,
            )
        self.assertIn("each course_id", conversations[3][-1]["content"])
        self.assertEqual(result["answer"], "The plan is ready.")


if __name__ == "__main__":
    unittest.main()
