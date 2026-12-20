// The paired phones' push subscriptions (push-subs.json in the data folder): one per paired phone, kept only while that
// phone stays paired. A subscription is the phone's own address at Apple's push service plus its keys; web-push.js
// encrypts every message for it, so only fixed texts from the helper ever go out, and Apple can't read them.
const fs = require("fs");
const { writeJsonAtomic } = require("./paths");
const path = require("path");
const { loadVapidKeys, sendPush, pushEndpointOk, subscriptionKeysOk } = require("./web-push");

function createPushStore({ dataDir, log = () => {}, readOnly = false, send = sendPush }) {
  const file = path.join(dataDir, "push-subs.json");
  let subs = load();
  let keys = null; // made on first use: a PC that never turns notifications on never gets a key file

  function load() {
    try {
      const list = JSON.parse(fs.readFileSync(file, "utf8"));
      return Array.isArray(list) ? list.filter(s => s && typeof s.deviceId === "string" && pushEndpointOk(s.endpoint) && subscriptionKeysOk(s.keys)) : [];
    } catch { return []; }
  }
  function persist() {
    if (readOnly) return;
    writeJsonAtomic(file, subs);
  }
  const vapid = () => (keys ||= loadVapidKeys(dataDir, readOnly));

  // The public key the phone's pushManager.subscribe() needs (applicationServerKey)
  const publicKey = () => vapid().publicKey;

  // body: PushSubscription.toJSON() from the phone. Replaces that phone's earlier one.
  function subscribe(deviceId, body) {
    const endpoint = body?.endpoint, k = body?.keys;
    if (!pushEndpointOk(endpoint)) return { ok: false, error: "That isn't a push service address." };
    if (!subscriptionKeysOk(k)) return { ok: false, error: "The subscription's keys aren't valid." };
    subs = [...subs.filter(s => s.deviceId !== deviceId), { deviceId, endpoint, keys: { p256dh: k.p256dh, auth: k.auth }, created: Date.now() }];
    persist();
    return { ok: true };
  }
  function remove(deviceId) {
    const before = subs.length;
    subs = subs.filter(s => s.deviceId !== deviceId);
    if (subs.length !== before) persist();
  }
  const has = deviceId => subs.some(s => s.deviceId === deviceId);
  const count = () => subs.length;

  // Sends one message to every subscribed phone and drops the ones the push service says are gone → number delivered
  async function sendAll(message, options) {
    let delivered = 0;
    for (const s of subs) {
      const r = await send(s, message, vapid(), options);
      if (r.ok) delivered++;
      else if (r.gone) { log("push: a phone's subscription is gone, removed it"); remove(s.deviceId); }
      else log(`push: not delivered (${r.status || r.error})`); // never the message: it may be private
    }
    return delivered;
  }

  return { publicKey, subscribe, remove, has, count, sendAll };
}

module.exports = { createPushStore };
