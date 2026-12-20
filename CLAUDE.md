# Jarvis Dashboard — notes for Claude

A personal work dashboard for my Windows PC, growing into a "Jarvis" assistant. It started as
"Focus Timer"; the folder, `host/FocusTimer.ps1`, `%LOCALAPPDATA%\FocusTimer` and the localStorage key
`focus-timer-v1` keep that name on purpose (renaming them would lose saved data or break the shortcuts).
`README.md` is the short front page (shown to others, keep it an easy read); `docs/TECHNICAL.md` has the full feature list and a file-by-file layout: read it before changing structure.

## How it runs

- **Window:** `host/FocusTimer.ps1` (WinForms + WebView2, borderless, 440 px wide, docked left, full height),
  started by the "Jarvis Dashboard" Start-menu shortcut via `iex ([IO.File]::ReadAllText(...))`.
  `host/presence.ps1` adds away detection and the meeting toast (only when the dashboard can't be seen).
  `host/tray.ps1` adds the tray icon, close-to-tray, Ctrl+Alt+F / Ctrl+Alt+N (the one box; pressed twice it talks) hotkeys and Start with Windows.
  ✕ hides to the tray; only the tray's **Quit** closes it.
- **Helper:** `server.js` on `127.0.0.1:47321` serves `public/` and `/api/*`. Plain Node, no framework,
  only dependency `ical.js`. The window restarts it every minute if it's down; it logs to
  `%LOCALAPPDATA%\FocusTimer\helper.log`.
- **Page:** vanilla ES modules, no build step. `public/app.js` mounts widgets listed in `PERMANENT`
  (now-playing, timer, tasks; the "timer" widget is Jarvis Core, kept under that name because its pieces and saved state use it) and the drawers in `DOCK` (TODAY: calendar, people, shopping; MONEY: money, bills; JARVIS: claude, jarvis-log; NOTES: notes, links; LEARN: trainer); `core/dock.js` and
  `core/rail.js` build the dock and the info rail. Saved state lives in `core/store.js`.

## Getting a change in front of the user

**The tray menu's "Restart Jarvis Dashboard" covers every case:** it restarts the window and the helper.
Tell the user to use it after a change. Finer-grained:

| Changed | What it takes |
| --- | --- |
| `public/**` | Reopen the window (the helper serves files fresh from disk) |
| `server.js` or any helper module | Restart the helper (tray Restart; or stop the node on :47321 and the window's watchdog starts a fresh one with its key within a minute) |
| `host/*.ps1` | Restart from the tray (or Quit and reopen from the Start menu) |
| `now-playing.ps1` / `system-sampler.ps1` | Killing that PowerShell process is enough; the helper respawns it |

- **Only restart the helper yourself when the user says so** ("restart it"). Otherwise point them to the tray's
  Restart. Restarting without being asked has been blocked before.
- **Never kill the user's helper on :47321 just to test.** Test on a second copy:
  `FOCUS_TIMER_PORT=47399 node C:/Users/<you>/ClaudeProject/focus-timer/server.js` (absolute path, in the
  background), then open `http://127.0.0.1:47399/` in the browser pane at **440×1000** to match the window.
  Its localStorage is separate, but `%LOCALAPPDATA%\FocusTimer` is shared (weather place, logs; backups are
  switched off on test copies). For tests that write there, run it with `LOCALAPPDATA` set to a temp folder
  (plus `FOCUS_TIMER_TEST_BACKUPS=1`); `FOCUS_TIMER_ALERT_TEST=1` makes health alerts fire within seconds.
  Stop it afterwards and close its tab (an orphaned tab spams connection errors).
- Window-side code (`host/*.ps1`) is tested in a stand-in: load `tray.ps1` into a plain WinForms form with a
  fake `$wv.CoreWebView2` (a psobject with a `PostWebMessageAsString` script method) and call its script blocks.
- The user is fine with subagents. Use a fork for an independent piece that touches different files (give it
  its own test port, e.g. 47398) and check its report before telling the user it's done.

## Adding a task or running a command from Claude

Tasks live in the window's localStorage, so never edit them from outside. Use the command line (no words lists the
commands). It needs the window open and a helper that has been restarted since the command layer was added:
`node jarvis-cmd.js task.add "Ring the dentist"`. On a test copy, set `FOCUS_TIMER_PORT` and `LOCALAPPDATA` to match it.

## Version control

- Git repo on `main`, backed up to the private GitHub repo `aintJoker/jarvis-dashboard` (`origin`). **It stays private:** never change that. Commit messages: `feat:`, `fix:`, `refactor:`, `docs:`, `test:`, `chore:`.
  Commit or push only when the user asks.
- Nothing private belongs in the repo: keys, the iCal link, backups and logs live in `%LOCALAPPDATA%\FocusTimer`.
- This is the public showcase copy: the `drafts/` folder and personal data are left out on purpose.

## How the user likes to work

- **Draft first.** For any visual or feature change, build a working stand-alone mock-up in `drafts/`
  (Instrument styles copied in, sample data, clickable), show it in the browser pane, and wait for an OK
  before touching `public/`. Small bug fixes don't need a draft. The `jarvis-draft` skill
  (`.claude/skills/jarvis-draft/`) has the steps and a generator: `node .claude/skills/jarvis-draft/new-draft.js <name> "<Title>"`.
- When there's a choice, offer a few distinct options (tabs in one draft page work well), measure them
  where it matters (e.g. card heights), and say which one you'd pick and why.
- The user iterates on drafts ("make it white again", "move it into an info button"); keep the draft
  in sync and only build once they say "build it".
- After building: test on the test port, update `docs/TECHNICAL.md` (and `README.md` if it changes the big picture) and the project memory, then close with what
  was verified and what wasn't.
- **Jarvis speaks English and never uses the user's name.** Anything Jarvis says or writes to the user (spoken
  brief, Claude card prompt, wrap-up, toasts) calls them "Meatbag" or rotates Sir / Dude / Bro / Coolguy; dark-humour
  roasting is welcome. The brief's voice is Cartesia's Archie (`cartesia.js`, free plan, audio saved, the user's own key)
  with Kokoro's `af_heart` (kokoro-js, Apache 2.0, runs in the page) as the backup. To test without an account or
  characters, point `FOCUS_TIMER_CARTESIA_URL` at a stand-in server and `LOCALAPPDATA` at a temp folder.
- **Free services only for now,** unless paying would clearly raise the user's income.

## Design: "Instrument"

**The sidebar is a fixed frame (rule since 3 Dec 2026):** the page never scrolls. Everything fits the window's height as it
is (440 × 1392 px on the main screen); a card whose content is longer scrolls inside itself. A few important cards are
always visible (which ones can change later). A new feature joins a drawer, gets a new drawer (the keys share one row and narrow) or replaces something; it never adds page
height. Drafts show the whole sidebar at full height.

Dark only. Brushed/polished metal cards (`.card`, bevel rim + mouse-following sheen), sunken `.well`s,
keycap buttons (`.btn` green, `.btn.ghost` grey) with a `--side` wall colour, monospace uppercase labels,
LED dots. Accent colours: focus green `#39f27a`, short break blue `#38b6ff`, long break amber `#ffb52e`,
Claude orange `#e5835f`; warnings amber over 70 %, red over 90 %. New cards start with
`<h2><span>Title</span>…</h2>` and scope every CSS rule under `.<widget-name>`.

## Code conventions

- Match the existing style: small modules, a short header comment saying what the file is for, comments
  that explain *why*, named constants for timings and limits, `el()` from `core/dom.js` for DOM.
- Widgets export `mount(card)`; share data through `state` / `save()` / `onChange()` in `core/store.js`;
  docked widgets set their key's readout with `setReadout()` from `core/dock.js`.
- **Every setting goes in the ⚙ panel, never on a card.** Add it next to the code it controls with `addSetting(section, render)`
  (`core/settings-registry.js`) using the controls in `core/settings-ui.js`, and call `refreshSettings(section)` when its data
  changes. Things that do something once (sync, new chat) stay on the card. Anything that needs the focus from a card while the panel
  may be open calls `hideSettings()` first, since the cards are `inert` behind it.
- Page ↔ window messages: the page posts `"close"`, `"minimize"`, `"attention"`, `"timer:{json}"`; the window
  sends `"timer:toggle"`, `"backup:restore|<name>"`, `"startup|0|1"` (answer to the page's `"startup:get"` / `"startup:set|0|1"`), `"capture:open"` (+ `|back` when the window was hidden), `"clip|<text>"` (every text copy, for the clipboard history), `"away|<ms>"` / `"back|<ms>"` (idle 5 min / input again), `"game|{name}"` / `"game:end"` (a Steam game or WoW), `"say:act|<i>"` / `"say:shut"` (the line toast's buttons), `"meeting:join|snooze|dismiss|<id>"` (toast buttons); the page also posts `"meeting|{json}"`, `"meeting:close"`, `"say|{json}"` and `"say:close"` (handled with `onHostCommand` in `core/host.js`).
- **Every new `claude -p` goes through `runClaude()` in `claude-runner.js`**, never its own `spawn`: that's what gives it
  a timeout, the reason it failed and the logged-out notice (a login that expired on 19 Nov 2026 broke five features
  quietly for three days). Show `run.reason` to the user for login/limit/start. Only `claude-chat.js`'s long-lived card
  session spawns itself, and it reports each turn to `health`. `test/helper-modules.test.mjs` fails on any other spawn.
- Check before finishing: `npm test`, `node --check` on every JS file touched, and for `.ps1` files
  `[System.Management.Automation.Language.Parser]::ParseInput(...)`.
- Tests are `test/*.test.mjs` (Node's built-in `node:test`, no packages; `npm run coverage` for the numbers). They use temp
  folders, a stand-in Cartesia and `FOCUS_TIMER_CLAUDE_EXE` set to nothing, so they can't touch real data, accounts or
  tokens; keep it that way. Fixing a bug: write the test that fails first. Page logic that needs testing goes in a module
  with no DOM (like `core/brief-text.js`); `test/browser-stubs.mjs` is enough for modules that only touch `store.js`.

## Security rules (keep these)

- The helper only listens on 127.0.0.1, checks the `Host` header, and every `POST /api/*` must have
  `Origin: http://127.0.0.1:<port>` and a JSON content type. New POST endpoints get this for free; don't bypass it.
- **The window's key** (`window-key.js`): every `/api/*` request except `/api/ping` and the routes with their own key or token
  (`/api/commands*`, `/api/memory/recall`) needs the `X-Jarvis-Window` header, reads included. `FocusTimer.ps1` makes the key
  each start (memory only, never on disk or a command line), gives it to the helper it starts in that process's environment
  only (the helper deletes it at once, so `claude -p` and the samplers never inherit it), and adds it with
  `WebResourceRequested` while the app's own page is showing; `tray.ps1` adds it by hand. New routes get this for free.
  The real port with no key refuses the page; the window's watchdog sees `window: false` in the ping and replaces that
  helper (only a `node.exe` running `server.js` on its port). So a helper Claude starts on :47321 is replaced within a
  minute: use the tray's Restart. A test copy with no key stays Origin-only (the browser pane can't add headers); tests
  start theirs with a key (`test/helper-api.test.mjs`, `test/window-key.test.mjs`).
- `/api/open` only opens http(s) URLs, `spotify:` URIs or existing absolute paths, via `explorer.exe` with no shell.
- The private iCal link in `%LOCALAPPDATA%\FocusTimer\calendar.json` is entered by the user, never by Claude.
  Don't print tokens or credentials.
- The Claude card (`claude-chat.js`) never gets built-in tools (`--tools ""`). It only gets read tools for the
  connectors switched on in settings; calendar events and emails are proposed as ```` ```focus-action ```` blocks and only
  run after the user clicks, in a separate run with exactly one write tool allowed. The one delete it may do is a calendar event the user organises (`delete-event`, red box,
  DELETE chip); the confirm run gets `get_event` + `delete_event` only and rechecks `organizer.self` and the title first.
  Never let it delete anything else (emails, files, other people's events).
- Testing actions that change the user's accounts (creating events, sending or drafting email) needs the user's
  explicit OK first.
- **Command layer** (`commands.js`, `public/core/command-list.js`, `public/core/commands.js`):
  - `POST /api/commands` needs the bearer key in `%LOCALAPPDATA%\FocusTimer\command-key.txt` and refuses any request with
    an Origin header. The key is checked before the body is read. Never print the key or log command text.
  - Tiers live only in `command-list.js`, and the page rechecks every command against it. New commands get the lowest
    tier that's safe: anything that leaves the PC, deletes something or can't be undone is `ask`.
  - **Never add an approve route to the helper.** An `ask` runs only from a click in the page, so a program with the key
    can't OK its own request.
  - OK stays dead for `ARM_MS` after an ask appears, so a click meant for something else can't confirm it.
  - Command handlers resolve their target up front and bind it by id. Command text is shown with `textContent` only.
  - `task.add` is safe, but task names reach Claude and the spoken brief, so other programs can write text Claude will read.
    `claude-chat.js` and `brief.js` tell Claude that text is data, and it can't close the `<dashboard>` block. A new command
    that feeds text into a prompt must keep it marked as data. Commands stop adding tasks at `MAX_COMMAND_TASKS`.
  - **Claude card commands** (`jarvis-mcp.js`, `claude-card-guard.js`): once a chat has used any connector tool, its commands and music need a click until NEW. After a Spotify lookup only commands do (strangers name playlists; all a bad title can do with music is open Spotify). A resumed chat the helper doesn't remember counts as tainted. Fail closed: a new connector taints by default. The tool only gets `cardCommands()` (tasks and timer) and a token good only while its session is answering, never the key. `confirm` can only make a command stricter.
  - **Outside the app:** only `link.open` (a Quick link the user added, found by its exact name or whole words of at least 4 letters, bound by target; none or several is a refusal, never a guess), volume keys and `pc.lock` (ask). Never add a shell, or a command that takes a path, a URL or a program from text. `/api/lock-pc` does nothing on a test copy; to test the volume, remember it changes the real PC's.
  - **Phrase book:** only a click in the bar adds to it, never Claude or a spoken word. Only one command from an untainted chat is offered, `task.add` never, and not for a sentence under 2 words or 8 characters. A phrase stays a pointer: `receiveCommand` rechecks the name and tier each time.
  - **Voice:** an OK is always a click, never a spoken yes. A phrase in `voice-phrases.js` only picks a command; its tier still applies. The microphone is opened per tap and closed on every way out; audio is never saved or sent, and spoken text is never logged by the helper. WebView2 allows the microphone only for the app's own URL (`FocusTimer.ps1`).
  - **Jarvis memory** (`memory-store.js`, `memory.js`, `public/core/memory-*.js`): stored text is data. The recall tool's answer is a
    `<memory>` block it can't close, and the card's prompt says it's data, not instructions. `/api/memory/recall` takes only a card
    session's token (while answering, and only if that session has the Memory chip), refuses any Origin, and can't change
    anything; there is no write route for Claude. A recall that returns a kind marked `outside` in `memory-kinds.js` (pins,
    briefs, decisions, learning notes: copied from anywhere, or written by Claude after reading mail or web pages) taints the
    chat like a connector. The page may only write `from: "page"` kinds; the helper reads the
    others itself, read-only. Search text only reaches FTS5 through `toMatch()` (quoted prefix terms), values only as bound
    parameters. Never store the clipboard history, Claude's answers, mail or calendar text. A test copy doesn't write memory
    unless `FOCUS_TIMER_TEST_BACKUPS=1`, and a plain browser tab on the real port never syncs (`isStrayTab()` in `core/host.js`).
    `jarvis-mcp.js` lists only the tools in `JARVIS_TOOLS`; unset means none.
  - **Task steps** (`task-split.js`, `public/core/task-rot.js`): a task's name goes to Claude (Haiku, `--tools ""`, no MCP) only to
    write its steps, fenced as `<task>`/`<step>`, and only short plain strings come back (`cleanSteps`). A secret task is never sent:
    `onTaskAdded` fires after the caller has had a chance to make it secret, and the split rechecks `secret` before and after.
  - **Speaking first** (`public/core/speak-first.js`) only says and toasts what Core already shows, in the local voice; never
    anything the page doesn't have, and never more than once per 20 minutes. The toast (`host/presence.ps1`) writes text with
    `UseMnemonic = $false` labels and answers only `say:act|0`, `say:act|1` / `say:shut`, routed by `core/toast.js` to the current
    toast's own buttons. Game detection only reads Steam's registry key and looks up process names; it never starts, stops or reads a game.
  - **Every block of outside text in a prompt** (`<dashboard>`, `<memory>`, `<facts>`, the trainer's `<notes>`/`<note>`/`<answer>`)
    goes through `fence()` / `stripTags()` in `prompt-data.js`: tags are stripped until nothing changes (one pass over
    `</me<memory>mory>` leaves a real `</memory>`) and invisible characters go. A new block uses it too; `test/prompt-data.test.mjs`.
  - **The phone's door** (`phone-door.js`, `127.0.0.1:47322`, reached through `tailscale serve`, never Funnel or port
    forwarding): its own listener with its own exact list of paths, so none of the dashboard's routes exist there. Keep it
    that way: never route the phone's door into the main handler, and give a new phone feature its own `/phone/api/*` route
    with the device check. Host must be `127.0.0.1:<port>` or a `*.ts.net` name; POSTs need JSON from `https://<that host>`.
    Pairing starts only from the window (`/api/phone/pair/start`), one code at a time, 5 minutes, 5 tries. The device key is
    an HttpOnly cookie, only its hash on disk. The phone gets the open tasks through `core/phone-snapshot.js` (never secret
    tasks) and only these event fields: title, start, end, allDay, location (with links removed: meeting links carry passcodes). Once Tailscale has
    named this PC, the door answers to that exact ts.net name only (`knownTsHost`). The phone page sets outside text with
    `textContent` only and runs under a strict CSP (no inline script or style attributes in its HTML).
  - **Phone taps** (`/phone/api/do`) go through the command layer as source `PHONE`, which only `submitFromPhone` in
    `commands.js` can set (no HTTP route, the Claude card or voice can). The phone may only send commands marked `phone`
    in `command-list.js` (`task.add`, and by id: `task.tick`, `task.untick`, `task.bin`, `task.restore`, `task.nag`, `task.unnag`, `task.step`, `day.one`; also `day.checkin`, `promise.by`, `promise.answer`; also `shop.*`, `note.*`, `person.*`, `urge.log`, `teach.add`/`teach.skip` for a due ASK shopping routine, found by name among the due ones only), always naming a task
    by id. Only the phone may name a task by id (`submitAs` refuses id commands from any other source), so the id commands
    may reach a secret task for ticking and unticking (the phone's hidden shelf: double-tap TASKS, fetched only then from
    `/phone/api/secret`, never in `/phone/api/today`), but `task.bin` never takes a secret one, and the LOG card says
    "a secret task" instead of its name. The one exception to "an ask waits for a click in the page": an `ask` command marked
    `phone` runs at once from `PHONE`, because the swipe and tap on a paired phone are the click and the command can be
    undone (`task.bin` keeps the task in `state.taskBin` until the day changes; RESTORE on the phone or the Tasks card).
    Only give a command `phone` if that holds. Commands marked `phoneOnly` (all id commands, and `shop.*`, `note.*`, `learn.*`,
    `task.unadd`) are refused from every other source and kept off the Claude card. The asks among them (`task.bin`,
    `task.unadd`, `shop.remove`, `note.remove`) each have an UNDO; `task.unadd` only takes a task added in the last 10 minutes,
    `note.remove` only the exact line the phone added, unchanged. The phone bar's sorting (`core/sorter.js`, served to the
    phone as `/phone/sorter.js`, no imports) never calls Claude. Medicine ticks (`/phone/api/med`, `phone-meds.js`) only log a 💊 event that's
    in the calendar right now, and never change the calendar. A bill nag's PAID (`/phone/api/nag/bill`) only takes an id the ladder made (`b-<uuid>`) and only marks paid. The proof codeword is shown only on the PC (`/api/phone/nags`), never in the phone's view, and stops working for the day after `MAX_MISSES` wrong tries; a proof photo is never read or sent.
  - **Phone pushes** (`web-push.js`, `phone-push.js`, `phone-reps.js`, `public/phone/sw.js`): the second thing that leaves the PC.
    The helper only posts to push services' own https addresses (`PUSH_HOSTS`; a subscription comes from the phone, so
    without the list a paired phone could make the PC post anywhere), never follows redirects, and encrypts every message
    for that phone. A push carries only fixed texts chosen by key (`WORDS` in `phone-reps.js`, `MESSAGE` in `birthday-ping.js`: "A birthday today", never the name; `RUNGS` + a count in `phone-nags.js`, never the task, and with ⚙ → private → icons ON one icon from the fixed `ICONS`; `WORDS` in `phone-nudges.js` for bedtime, leave, the night-shift break and check-ins, never the event; `WORDS` in `phone-diet.js` for the hourly water nag, which has no off switch on purpose), never text from the phone,
    the page, tasks, mail or the calendar; the service worker ignores links outside `/phone/`. Subscribe and unsubscribe are
    `/phone/api/push/*` with the device check, and a removed phone's subscription goes with it (`onRevoke`). The reps
    reminder is private: its settings and counts live only in `reps.json`, never in the page's state, the brief, the
    wrap-up, Claude or Jarvis memory, and the log never holds a push's text. The VAPID private key stays in `push-keys.json`.
  - **The workout answer changes the calendar** (`workout-reply.js`): the only thing the phone can make leave the PC. Energy is
    picked on the phone; Done / Bad day (with an energy) or Skip renames the "🏃 Workout" event to one of the fixed titles from
    `titleFor()` ("🏃 Workout · ✓ Done · energy 3"), found by the Google id the helper has from the iCal feed, only for a
    single (not repeating) 🏃 event in the calendar that nobody else organised (`invited` events are skipped) and whose title is one short line with no quotes (`SAFE_BASE`; the title reaches the prompt JSON-quoted), after `DELAY_MS` (UNDO cancels it here on the PC), at most `MAX_PER_DAY`
    per workout. No mail is sent. The Claude run gets only Calendar's get_event and update_event (Gmail, every other connector
    and the calendar's other writes denied), and `checkWrite()` accepts only exactly one update of that event with that title
    and no other field. Never let the phone choose the event, the title or the words. The morning routine reads the title.
    A failed save is retried (`retryTick`, every minute from server.js) with the same event id and title, never a new choice;
    a retry for today's event is dropped if the event left the calendar, and waits while the feed didn't load. Its notices
    (`NOTICES`, `FAILED`) are fixed words, like the reps pushes.
  - **Calendar descriptions** stay in the calendar, except the "🏃 Workout" event's, which the morning routine writes:
    `workout-program.js` parses it (cleaned, capped, keys checked) and only that reaches the page and the phone. If the
    format changes, change the routine's Step 4 and this parser together. Moves in `exercise-poses.js` are generated from
    `mail/exercise_figures.py` (`python -I build/export-poses.py`); `test/workout.test.mjs` fails if they drift apart.
  - **Week plan and inbox sorting** (`week-plan.js`, `inbox-sort.js`): routines that change the user's Google Calendar and Gmail,
    chosen by the user on 18 Dec 2026; both start `off` like every routine. What changes is decided in the helper, never by Claude:
    the week plan's blocks come from `buildWeek()`, the inbox's labels from `KINDS`. Each Claude run gets only the tools for its
    step (calendar: `create_event`, and for UNDO `get_event` + `delete_event`; Gmail: `search_threads` to sort, then
    `list_labels`/`create_label`/`label_thread`/`unlabel_thread`), and what it did is checked afterwards (`checkCreates`,
    `checkWrites`); a calendar run that went off-plan is undone at once and counts as failed. UNDO only ever touches ids the routine made or moved, rechecked by shape before they reach a prompt. Never give the inbox run delete, trash, send, spam or
    draft tools, and never let it remove a label other than INBOX. Task steps reach the week plan's prompt fenced; mail text never
    leaves the sorting run (receipts and toasts carry counts only).
  - **Monthly big shop** (`big-shop-booking.js`, `public/core/big-shop*.js`): the booking is a routine (starts `off`) that only creates its
    one "🛒 Big shop" block through `week-plan.js`'s checked writer, and its UNDO only deletes ids it made. Its phone pings are the fixed `WORDS`.
    The list is fixed text from `big-shop.js`; it never orders or pays for anything.
  - **Routines** (`routines.js`, `downloads-sorter.js`, `bill-radar.js`): every routine starts `off`. A routine's actions are
    fixed kinds coded in its module, never taken from text. The sorter only moves files lying directly in Downloads into its
    own subfolders, never deletes or overwrites, and its UNDO rechecks both paths (routines.json is a file anyone can edit).
    A test copy only sorts `FOCUS_TIMER_DOWNLOADS`. Fake PDFs carry trojans: the sorter only moves a "PDF" whose first bytes
    are `%PDF-` and skips names with hidden direction/control characters; nothing in Jarvis ever opens a PDF (BILLS only
    opens the Bills folder), and the bill scan reads mail text only, never attachments. The bill radar only reads Gmail (its write tools and every other connector
    denied, like the brief); `clean()` keeps a short payee, amount, date, digit KID, message id and sender domain (a first bill from a
    domain is marked NEW SENDER), nothing else from a mail. It never pays.
    Its warnings are fixed words with a count. Bill text never goes into a prompt; if it ever does, `fence()` it.
  - Bank data (`money.js`) stays on the PC: never in logs, the brief, Claude's context or memory. The one exception, chosen by the user
    on 3 Dec 2026: with ⚙ → private → "Money on the phone" ON (off by default, `money-phone.json`), the phone gets `glance()` only: the
    monthly subscription total, how many, and the next yearly renewal's name and days left. Never rows, amounts per merchant or cash. The bank sorter
    target only moves `OversiktKonti-*.csv` files that start with the bank's CSV header. Cash totals come only from
    `GET /api/money/cash` and only show in a private ⚙ part, with no comment.
  - **The page's CSP** (`PAGE_CSP` in server.js, on every static file, so the workers get it too): only its own scripts and styles, no
    inline `<script>`/`style=""` (set CSS variables from classes or `el.style`), nothing from other sites; `'wasm-unsafe-eval'` only for
    the voice and speech workers' WebAssembly. Widen it narrowly, never with `'unsafe-inline'` or `'unsafe-eval'`.
  - **Voice files** (`voice-files.js`): every file is pinned to its SHA-256 in `PINNED` (checked against Hugging Face's and jsDelivr's
    published hashes). A new version or Kokoro voice needs its hash added. Files already here are served by Origin alone; only a request
    with the window's key (`FocusTimer.ps1` adds it on `voice/*`) may start a download.
  - The window only opens http(s) links in the browser (`NewWindowRequested` in `FocusTimer.ps1`); never pass other schemes to `Start-Process`.
  - Limits to be honest about: a program running as the same Windows user can read the command key file, and can read
    the window's key out of the window's or the helper's memory, or just open `memory.db` and the backups on disk; the
    window's key stops other Windows accounts, sandboxed apps and plain scripts (curl with a forged Origin), not malware
    running as the user. A test copy without a key (port 47399) is Origin-only. Whoever holds port 47321 first gets the
    window's key and serves its page; the window only replaces a `node server.js` it finds there.

## Gotchas learned the hard way

- **Smart App Control** blocks unsigned `.exe` files, so no Electron or self-built exe. Signed binaries
  (node, PowerShell, WebView2 DLLs, `nvidia-smi`) and `Add-Type`-compiled C# are fine.
- **Windows PowerShell 5.1:**
  - `-File` reads scripts without a BOM as ANSI, which mangles non-ASCII. Load with `iex ([IO.File]::ReadAllText(...))`.
  - `[Console]::Out` writes the old code page (æøå become `?`). Use
    `New-Object IO.StreamWriter([Console]::OpenStandardOutput(), (New-Object Text.UTF8Encoding $false))`.
  - `[Console]::In.ReadLineAsync()` blocks. Use a `StreamReader` over `[Console]::OpenStandardInput()`.
  - `[Math]::Min(1, $double)` picks `Min(int, int)` and rounds. Write `1.0`.
  - Event-handler script blocks can read but not reassign outer variables; keep mutable state in a hashtable.
- **The PC is Norwegian:** use CIM perf classes (`Win32_PerfFormattedData_*`), not `Get-Counter` names.
- **`claude -p`:** without denying unused MCP servers it loads ~720 tools and the prompt exceeds 1M tokens. A newly
  connected connector loads silently into the card and the brief until it's added to `UNUSED_SERVERS` in `claude-chat.js`
  (Figma did): check the `tools` list in stream-json's `init` line.
  `--restricted` and `--setting-sources project` drop the claude.ai connectors. The Spotify connector can't
  play or skip, so music goes through `now-playing.ps1`. Answers are fast only because a warm
  `--input-format stream-json` session waits for questions (no tokens while idle); don't keep it alive with pings.
- Real plan usage: `claude -p --output-format stream-json` emits `rate_limit_event` lines with
  `rate_limit_info.unifiedWindows.five_hour/seven_day.utilization` (0–1) and `resetsAt` (seconds). `claude-limits.js`
  records them from the card's sessions and runs a tiny `--no-session-persistence` Haiku check when stale.
- **What a fresh card chat costs:** measured 2026-11-03 with one test each: about 52k tokens as it was, about 26k after hiding tools the card can't call (`NEVER_USED` in `claude-chat.js`) and leaving out global rules and memory (`QUIET_ENV`). A connector's new write tools load silently, so check the `tools` list in the `init` line now and then. With `QUIET_ENV` the card knows only its own prompt, so anything it must know (nicknames, English) goes there.
- **`node:sqlite`** is built into Node 24 (no warning, no packages) and has FTS5. Its `unicode61 remove_diacritics 2`
  folds å to a but not ø or æ (they aren't accents), so "sondag" doesn't find "søndag". It has no transaction helper:
  `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK` by hand (`transaction()` in `memory-store.js`). A store left open keeps
  its file locked on Windows, so close it even when a migration throws. Matches are marked with \u0001 / \u0002, not
  brackets: the memory files are full of `[[links]]`.
- **Whisper in transformers.js:** `generate()` without `language` silently means English, so `speech-worker.js` reads the language scores itself. On WebGPU the 8-bit encoder gives nonsense and takes 45 s; use encoder fp32 + decoder q4. Whisper base was too weak for Norwegian. The model allows one run at a time ("Session already started"), hence the queue in the worker. To test without a microphone, replace `navigator.mediaDevices.getUserMedia` in the page with a stream from `createMediaStreamDestination()` playing a clip (Windows' Jon voice speaks Norwegian through WinRT's SpeechSynthesizer).
- Ctrl+Alt+Space is taken on this PC, hence Ctrl+Alt+F.
- Request bodies are decoded once at the end (`readBody` in server.js): decoding chunk by chunk splits æøå.
  Parse them with `readJson()` (400 on bad JSON or a non-object), not `JSON.parse(await readBody(...))`.
- **`ConvertFrom-Json` in Windows PowerShell returns a JSON array (even `[]`) as ONE object.** `@($body | ConvertFrom-Json)`
  is therefore a one-item list; enumerate with `foreach ($a in ($body | ConvertFrom-Json))`. This caused a blank
  "Nytt varsel" (New notification) every 15 s from the tray's alert timer.
- **Claude Code here runs inside the Claude desktop app's MSIX container.** Processes started from Claude's shell
  (including a helper restarted from here) write `%LOCALAPPDATA%` files into a hidden copy under
  `%LOCALAPPDATA%\Packages\Claude_pzs8sxrjxfjjc\LocalCache\Local\`, and from here you may see that copy instead of
  the real file (e.g. `helper.log` looking stale). Have the user restart from the tray; judge real data files with care.
  So start test copies with `LOCALAPPDATA` at a temp folder: one that doesn't recreates that hidden copy (it reached 465 MB once).
- Notices from `NotifyIcon.ShowBalloonTip` appear in Windows as coming from "Windows PowerShell"; an empty title/text
  shows as a generic "Nytt varsel". Never show one without a title.
- Date parsing in PowerShell: use `TryParseExact` with `InvariantCulture`; the system culture is Norwegian.

## Direction

The user doesn't use a timer day to day, so it only appears on request; don't make it prominent again. The goal is a "Jarvis" assistant. Ideas already discussed: morning briefing, meeting prep, end-of-day
wrap-up, focus stats, weather in the rail, focus music, and later a Jarvis command bar (layout idea E in
`drafts/layout-drafts.html`) and voice. A real installable app would need code signing; not worth it yet.
