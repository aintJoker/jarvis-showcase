// Builds the page from widgets. Each widget is widgets/<name>.js (exports mount(card))
// plus widgets/<name>.css; it gets its own <section class="card <name>">.
// Layout: a fixed frame that never scrolls (CLAUDE.md, "Design"). The permanent cards stay on screen; the dock's drawer keys
// (core/dock.js) go after the timer, and the open drawer fills the space before "tasks"; the info rail (core/rail.js) runs
// down the right edge. To add a tool: create those two files and put its name in PERMANENT or in a drawer in DOCK.
import { host } from "./core/host.js";
import { setupSheen } from "./core/sheen.js";
import { makeCollapsible } from "./core/collapse.js";
import { buildDock } from "./core/dock.js";
import { setupRail } from "./core/rail.js";
import { setupBackup } from "./core/backup.js";
import { setupMemory } from "./core/memory-ui.js";
import { setupPhone } from "./core/phone-ui.js";
import { setupNags } from "./core/nags.js";
import { setupAnchors } from "./core/anchors.js";
import { setupRot } from "./core/task-rot.js";
import { setupSpeakFirst } from "./core/speak-first.js";
import { setupGameDeal } from "./core/game-deal.js";
import { setupPromise } from "./core/promise.js";
import { setupCapture } from "./core/capture.js";
import { startCommands } from "./core/commands.js";
import { registerTaskCommands } from "./core/task-commands.js";
import { registerShoppingCommands, watchShopping } from "./core/shopping.js";
import { registerMusicCommands } from "./core/music-commands.js";
import { registerSystemCommands } from "./core/system-commands.js";
import { setupTalk } from "./core/talk.js";
import { setupRoutines } from "./core/routines.js";
import { setupRoutineNews } from "./core/routine-news.js";
import { setupPeople } from "./core/people.js";
import { setupTeach } from "./core/teach.js";
import { setupBigShop } from "./core/big-shop-list.js";
import { registerUrgeCommands } from "./core/scroll-check.js";

const PERMANENT = ["now-playing", "timer", "tasks"]; // always on screen; the dock and its drawer go between "timer" and "tasks"
// Drawers: the keys share one row, so another drawer just makes them narrower
const DOCK = [
  { id: "today", label: "TODAY", color: "#39f27a", cards: ["daily", "calendar", "people", "shopping"] },
  { id: "money", label: "MONEY", color: "#b48cff", cards: ["money", "bills"] },
  { id: "jarvis", label: "JARVIS", color: "#e5835f", cards: ["claude", "jarvis-log"] },
  { id: "notes", label: "NOTES", color: "#38b6ff", cards: ["notes", "links"] },
  { id: "learn", label: "LEARN", color: "#ffb52e", cards: ["trainer"] },
];
const DOCKED = DOCK.flatMap(d => d.cards);

function loadCss(href) {
  return new Promise(resolve => {
    const link = Object.assign(document.createElement("link"), { rel: "stylesheet", href });
    link.onload = link.onerror = resolve;
    document.head.append(link);
  });
}

async function mountWidget(name, card, collapsible) {
  try {
    const [mod] = await Promise.all([import(`./widgets/${name}.js`), loadCss(`widgets/${name}.css`)]);
    mod.mount(card);
    if (collapsible) makeCollapsible(card, name);
  } catch (e) {
    console.error(`Widget "${name}" failed to load`, e);
    card.innerHTML = `<p class="note">The ${name} widget failed to load.</p>`;
  }
}

const main = document.getElementById("widgets");
const newCard = name => Object.assign(document.createElement("section"), { className: "card " + name });
const cards = new Map([...PERMANENT, ...DOCKED].map(name => [name, newCard(name)]));
const [dock, drawer] = buildDock(DOCK, cards);
for (const name of PERMANENT) {
  main.append(cards.get(name));
  if (name === "timer") main.append(dock, drawer);
}
await Promise.all([
  ...PERMANENT.map(name => mountWidget(name, cards.get(name), true)),
  ...DOCKED.map(name => mountWidget(name, cards.get(name), false)), // their drawers open and shut them
]);
requestAnimationFrame(() => main.classList.add("ready")); // enable fold animations only after the first paint

document.getElementById("winMin").onclick = () => host?.postMessage("minimize");
document.getElementById("winClose").onclick = () => host?.postMessage("close");
setupSheen(main);
setupRail();
setupBackup();
setupMemory();
setupPhone();
setupNags();
setupAnchors(cards.get("timer"));
setupRot();
setupSpeakFirst();
setupGameDeal();
setupPromise();
setupCapture();
setupTalk();
setupRoutines();
setupRoutineNews();
setupPeople();
setupTeach();
setupBigShop();
// Last: every card has mounted and registered its commands, so nothing arrives before it can be handled
registerTaskCommands();
registerShoppingCommands();
registerUrgeCommands();
watchShopping();
registerMusicCommands();
registerSystemCommands();
startCommands();
