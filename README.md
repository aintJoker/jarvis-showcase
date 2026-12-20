# Jarvis Dashboard

A personal assistant for my Windows PC and my phone, which I've built since late October 2026.

> This is a public copy of my private working repository. Personal data (my calendar, notes, money and health details) and the design drafts folder are left out; everything else is the real code.

## About this project

**What it is:** Jarvis keeps my day in one place: tasks, calendar, notes, shopping list, bills, workouts and reminders. It sits as a slim panel on the left edge of my screen, and it has a phone app that reaches the PC securely from anywhere. I can type to it or talk to it in Norwegian or English, and it gives me a short spoken briefing in the morning.

**What I have done:** I started as a complete beginner with no coding background. I build Jarvis together with Claude Code, an AI coding assistant. My part:

- I decide what Jarvis should do and why, based on my own daily life (I work night shifts, so Jarvis knows my shift pattern).
- Before anything is built, I review clickable design drafts and choose between options.
- I use every feature day to day, find the bugs and ask for fixes.
- I review the changes and commit them with Git.

**What I have learned so far:**

- how a web app is put together: a small Node.js server and a front-end in plain HTML, CSS and JavaScript, with no framework
- how to build a phone web app (PWA) with pairing, push notifications and a secure connection (Tailscale)
- how to connect to outside services (Google Calendar, Gmail, Spotify, the Claude API) and set clear limits on what an AI may do
- speech recognition and text-to-speech running locally on the PC
- a searchable SQLite database used as Jarvis's memory
- automated testing: 45 test files and about 600 tests run on every change
- Git and GitHub: about 40 commits, roughly 42,000 lines of code in 280 files

To make sure I understand the code and don't just use it, I built an **interview trainer** into Jarvis. It turns the explanations Claude Code gives me into questions, and quizzes me on them with spaced repetition.

---

## What Jarvis does

### On the PC

- **Jarvis Core:** one next step, big, with DONE / NOT NOW and today's wins, so there's little to read. The ring for my day comes back while a timer runs or Jarvis talks.
- **Tasks** with subtasks, a "one thing" for the day, and secret tasks that never leave the PC.
- **Drawers** for the calendar, people and birthdays, shopping, money, notes and a learning trainer. The panel never scrolls: one drawer opens at a time.
- **An info rail** with CPU, RAM, GPU, weather, my Claude usage and a "git lamp" that turns red when I've forgotten to commit.
- **A command box** (Ctrl+Alt+N) that works out where a line belongs: a task, the shopping list, a note, a command or a question for Claude.

### On the phone

- **Your minute:** the first thing I see. It shows the next small step of my main task, a **STEP DONE** button, and my streak of days using Jarvis.
- **Check-ins:** three taps in the morning and evening to pick the day's one thing.
- **Reminders that come to me:** bedtime, time to leave, a break nudge on night shifts, and a nag that gets ruder until a task is done.
- **Daily page, diet tracker, shopping list and tasks.** Anything added on the phone shows up on the PC.

### Voice and AI

- A **spoken morning brief** (about 35 seconds: weather, calendar, main task, important mail).
- A **Claude chat card** that can read my calendar and mail, and suggest events or emails. Nothing is sent or changed until I click.
- **Voice commands** in Norwegian and English, recognised on the PC itself.

---

## How it's built

```
 ┌──────────── Windows PC ─────────────┐        ┌──── Phone ────┐
 │  Window (PowerShell + WebView2)     │        │  Web app      │
 │        │                            │        │  (PWA)        │
 │  Page (HTML, CSS, JavaScript)       │        └──────┬────────┘
 │        │                            │               │ Tailscale
 │  Local server (Node.js) ────────────┼───────────────┘ (private network)
 │        │                            │
 │  Calendar · Gmail · Spotify · Claude · SQLite memory
 └─────────────────────────────────────┘
```

- **No build step and almost no packages.** Plain JavaScript modules, so the code is easy to read and change by hand.
- **Small files with one job each,** and a short comment at the top of every file that says what it's for.
- **Tests** use Node's built-in test runner (`npm test`). When I fix a bug, a test that fails comes first, then the fix.

## How I work

1. **Idea:** something in my day that Jarvis could do better.
2. **Draft:** a clickable mock-up in `drafts/`, often with two or three options side by side.
3. **Build:** once I pick an option, it's built into the app, with tests.
4. **Test:** first on a separate test copy, so my real data is never touched, then in daily use.
5. **Commit:** a short message in the [Conventional Commits](https://www.conventionalcommits.org/) style (`feat:`, `fix:`, `docs:`).

## Security and privacy

Jarvis holds personal data, so these were design rules from the start:

- The server only listens on the PC itself, and every request must prove it comes from Jarvis's own window.
- The phone connects through a private network (Tailscale), never the open internet, and has to be paired with a one-time code.
- Push notifications only contain fixed phrases, never a task name or calendar text, because anyone can see a lock screen.
- The AI never gets file, shell or web access. Anything that sends, deletes or changes something outside the PC waits for my click.
- Text from emails and web pages is treated as data, never as instructions (protection against "prompt injection").
- Keys, logs and backups are stored outside this repository.

## Running it

Jarvis is made for my own PC (Windows 11, Node.js 24), so it isn't a one-click install. To run the tests and a test copy of the page:

```powershell
npm test
$env:FOCUS_TIMER_PORT = "47399"; node server.js
```

Then open http://127.0.0.1:47399 in a browser. (The real app runs on port 47321 and only answers its own window.)

## Where it's going

I want Jarvis to become a real everyday assistant across PC and phone: more of it usable by voice, a phone app that can do everything the PC can, and routines that learn my habits and take small chores off my hands. It should stay private, run on my own machine and ask before doing anything important. Just as much, it's my learning project: as I study, I want to write more and more of it myself.

## More detail

- [docs/TECHNICAL.md](docs/TECHNICAL.md): the full feature list and a file-by-file map
- [CLAUDE.md](CLAUDE.md): the rules and notes the AI assistant follows when working on this project
