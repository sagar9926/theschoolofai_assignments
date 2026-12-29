# Job Application Agent (Chrome extension)
Reads a job posting, scores it against your resume, tracks it and reminds you before the deadline.

## Setup
1. chrome://extensions > Developer mode > Load unpacked > this folder.
2. Click the icon, open Settings, add a Gemini API key and save. Upload your resume (PDF, DOCX or TXT).

## Examples and tools (check against your logs)
| Prompt | Tools expected |
|---|---|
| Check this job against my resume | read_job_page, match_resume_skills, save_application |
| Remind me 3 days before the apply-by date | save_application, set_deadline_reminder |
| Which application is due first? | list_applications |

Logs: put the downloaded llm_log.md in logs/.
