const get = async (k, d) => (await chrome.storage.local.get(k))[k] ?? d;
const set = (k, v) => chrome.storage.local.set({ [k]: v });
function parseDate(s) {
  const d = new Date(s + "T23:59:00");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(d)) throw new Error(`Bad date "${s}". Use YYYY-MM-DD. If the posting has no deadline, ask the user for one.`);
  return d;
}
const daysLeft = (d) => Math.floor((d - Date.now()) / 864e5);
const S = { type: "STRING" }, N = { type: "NUMBER" };
const schema = (properties, required) => ({ type: "OBJECT", properties, required });

const TOOLS = {
  read_job_page: {
    description: "Read the visible text of the job posting in the active browser tab.",
    async run() {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      try {
        const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => document.body.innerText.slice(0, 12000) });
        return { url: tab.url, title: tab.title, text: r.result };
      } catch (e) { throw new Error("Cannot read this tab. Open a normal web page with a job posting (not a chrome:// page or PDF) and try again. " + e.message); }
    }
  },
  match_resume_skills: {
    description: "Check which required skills appear in the user's saved resume and compute a match percentage.",
    parameters: schema({ required_skills: { type: "ARRAY", items: S, description: "Short skill names from the posting, e.g. Python, SQL" } }, ["required_skills"]),
    async run({ required_skills }) {
      const resume = (await get("resume", "")).toLowerCase();
      if (!resume) throw new Error("No resume saved. Ask the user to upload it under Settings.");
      if (!required_skills?.length) throw new Error("required_skills is empty. Extract skills from the job page first.");
      const alias = { llm: "large language model", rag: "retrieval[ -]augmented generation", "generative ai": "gen ?ai" };
      const has = (s) => {
        const base = s.toLowerCase().trim().replace(/(?<=\w{2}[^s])s$/, "");
        let pat = base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[ -]+/g, "[\\s-]*") + "s?";
        if (alias[base]) pat += "|" + alias[base];
        return new RegExp(`(?<![a-z0-9])(?:${pat})(?![a-z0-9+#])`).test(resume);
      };
      const matched = required_skills.filter(has), missing = required_skills.filter((s) => !has(s));
      return { matched, missing, match_percent: Math.round(100 * matched.length / required_skills.length), note: "Keyword match only; a skill described in other words may show as missing" };
    }
  },
  save_application: {
    description: "Save a job to the tracker. Computes the posted date and an apply-by date (the real deadline if given, else the user's own target of 15 days after posting; 15 days from today if the posted date is unknown).",
    parameters: schema({ company: S, role: S, posted_days_ago: { ...N, description: "Age of the posting in days, e.g. 1 week ago = 7. Omit if not shown" }, deadline: { ...S, description: "YYYY-MM-DD, only if the page or user states one" }, match_percent: N }, ["company", "role"]),
    async run(a) {
      const day = (t) => new Date(t).toLocaleDateString("en-CA");
      if (a.posted_days_ago != null) {
        a.posted_date = day(Date.now() - a.posted_days_ago * 864e5);
      }
      a.apply_by = a.deadline || day(Date.now() + (15 - (a.posted_days_ago ?? 0)) * 864e5);
      const days_left = a.apply_by ? daysLeft(parseDate(a.apply_by)) : "unknown";
      const list = (await get("applications", [])).filter((x) => x.company !== a.company || x.role !== a.role);
      await set("applications", [...list, a]);
      return { saved: true, posted_date: a.posted_date, apply_by: a.apply_by, apply_by_source: a.deadline ? "stated deadline" : a.posted_days_ago != null ? "user's own target, 15 days after posting" : "posted date unknown, 15 days from today", days_left, total_saved: list.length + 1 };
    }
  },
  set_deadline_reminder: {
    description: "Schedule a Chrome notification some days before the apply-by date (pass it as deadline).",
    parameters: schema({ company: S, deadline: { ...S, description: "YYYY-MM-DD" }, days_before: N }, ["company", "deadline", "days_before"]),
    async run({ company, deadline, days_before }) {
      const end = parseDate(deadline);
      if (end < Date.now()) throw new Error(`Deadline ${deadline} has already passed, so no reminder was set. Tell the user.`);
      let when = end.getTime() - days_before * 864e5;
      const moved = when < Date.now();
      if (moved) when = Date.now() + 60000;
      const name = `${company}-${deadline}`;
      await set("reminders", { ...(await get("reminders", {})), [name]: `${company}: apply by ${deadline}` });
      await chrome.alarms.create(name, { when });
      return { reminder_at: new Date(when).toString(), note: moved ? "Requested time was already past; reminding in 1 minute" : "Scheduled" };
    }
  },
  list_applications: {
    description: "List saved job applications with days left, soonest first.",
    async run() {
      const list = await get("applications", []);
      return { applications: list.map((a) => ({ ...a, days_left: a.apply_by ? daysLeft(parseDate(a.apply_by)) : null })).sort((a, b) => (a.days_left ?? Infinity) - (b.days_left ?? Infinity)) };
    }
  }
};
