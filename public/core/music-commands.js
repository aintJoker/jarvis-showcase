// The music commands: skip, go back, play, pause through the now-playing helper. They take no text and go nowhere
// near /api/open, so a command can't be used to open a file or a website.
import { registerCommand, CommandFailure } from "./commands.js";
import { postJson } from "./api.js";

const MUSIC = [
  ["music.next", "next", "Skipped. Your taste stays, sadly."],
  ["music.prev", "prev", "Went back a song, Sir."],
  ["music.toggle", "toggle", "Play/pause pressed, Dude."],
  ["music.play", "play", "Playing, Dude."],
  ["music.pause", "pause", "Paused, Sir."],
];

export function registerMusicCommands() {
  for (const [name, command, note] of MUSIC) {
    registerCommand(name, () => ({
      text: note,
      async run() {
        const answer = await postJson("/api/now-playing", { command }).catch(() => null);
        if (!answer?.ok) throw new CommandFailure("Spotify didn't respond, Meatbag.");
        return { note };
      },
    }));
  }
}
