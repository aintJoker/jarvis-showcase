---
name: jarvis-draft
description: Make a clickable stand-alone mock-up in drafts/ for a Jarvis Dashboard visual or feature change, with 2-4 option tabs in the Instrument style, and get the user's pick before touching public/. Use for any new card, layout, look or feature idea in this project; not for small bug fixes.
---

# Jarvis draft

The user wants to see and click an idea before it's built. Every visual or feature change goes through a
draft in `drafts/`, and nothing in `public/` changes until they say "build it".

## 1. Create the page

```bash
node .claude/skills/jarvis-draft/new-draft.js <kebab-name> "<Title>"
```

This writes `drafts/<kebab-name>-draft.html` from `template.html`, with the app's current
`public/styles/base.css` copied in, so the draft stands alone and matches the app as it looks today.
It refuses to overwrite an existing draft; to change one, edit it in place instead.

The template already has: the intro line, the option tabs (★ marks your pick), three option sections with a
stand-in card each, a "My pick" box, live card-height readouts, and the mouse-following sheen. Replace every
`TODO`, and delete the third option if there are only two real ideas.

## 2. Fill it in

- **Options that really differ**, 2-4 of them: different places or interactions, not three shades of one idea.
  Give each tab a short name (`A · BANNER`, `B · CHIP`).
- **Each option's `.how` line** says what it is and, in bold, what to click or try.
- **Real-looking sample data** from the user's life (tasks, calendar events, Spotify tracks), never lorem ipsum.
  Show the awkward cases too: a long title, an empty list, æøå.
- **Make it work**: buttons respond, timers count, things open and fold. Fake the helper's data in the page;
  don't call `/api/*` from a draft.
- **Reuse the app's look**: `.card` with `<h2><span>Title</span>…</h2>`, `.well`, `.btn` / `.btn.ghost`,
  `.h-actions`, `.note`, `kbd`, the LED accents in the CSS variables. For a change to an existing card, copy
  that card's markup and CSS from `public/widgets/<name>.*` so it looks exactly like the real thing.
- **Respect the window**: 440 px wide, full height. Keep an eye on the `CARD … PX` readout; a taller card
  pushes everything under it down.
- **Jarvis's voice**: any text Jarvis says to the user is in English and calls them Meatbag / Sir / Dude / Bro /
  Coolguy, never by name.
- **The verdict box** says which option you'd pick, why, and what it costs. Put the ★ (`pick` class) on that tab.

## 3. Show it

Open the file in the browser pane at 440×1000 (`resize_window` with width 440, height 1000), click through
every tab, and check the readouts. Then tell the user in a few lines: the options, the heights, your pick.
Reset the pane with the `desktop` preset when you're done.

## 4. Iterate

The user tweaks drafts ("make it white again", "move it into an info button", "A but with B's colours").
Edit the same draft file, keep the tabs and the verdict in sync with what was decided, and show it again.
Don't start building on "nice" or "looks good"; wait for "build it" (or a clear equivalent).

## 5. Hand over to the build

When they say "build it":

- Build from the draft, not from memory: lift its markup, CSS and sample behaviour into
  `public/widgets/<name>.js|.css` (export `mount(card)`, every rule scoped under `.<name>`), then add the
  widget to `PERMANENT` or `DOCK` in `public/app.js` (see docs/TECHNICAL.md "Adding a widget").
- Leave the draft in `drafts/`; it records what was chosen. Note the draft file and the picked option in the
  project memory.
- Then follow CLAUDE.md: test on port 47399, update `docs/TECHNICAL.md`, say what was verified and what wasn't.
