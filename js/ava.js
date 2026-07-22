/* ava.js — persistent client-side state for the Ava assistant:
   user name, theme/preferences, validation history, and the avatar
   state machine (ready / thinking / processing / error) that ui.js
   and app.js drive throughout the session.

   Everything is stored in localStorage under a single namespaced key
   so a "Clear all data" action can wipe it in one shot.
*/

const Ava = (() => {
  const STORE_KEY = "ava:store";
  const HISTORY_LIMIT = 50;

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  function saveStore(store) {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch (e) {
      /* localStorage unavailable (private mode, quota, etc.) — fail silently */
    }
  }

  // ---------------- generic get/set ----------------

  function get(key) {
    const store = loadStore();
    return store[key];
  }

  function set(key, value) {
    const store = loadStore();
    store[key] = value;
    saveStore(store);
  }

  // ---------------- name ----------------

  function getName() {
    return get("name") || "";
  }

  function setName(name) {
    set("name", (name || "").trim());
  }

  /** Returns ", Name" if a name is saved, else "" — for inline greetings. */
  function greetingName() {
    const name = getName();
    return name ? `, ${name}` : "";
  }

  // ---------------- history ----------------

  function getHistory() {
    return get("history") || [];
  }

  function addHistoryEntry(entry) {
    const history = getHistory();
    history.unshift({ id: `${entry.date}-${Math.random().toString(36).slice(2, 8)}`, ...entry });
    set("history", history.slice(0, HISTORY_LIMIT));
  }

  function removeHistoryEntry(id) {
    set("history", getHistory().filter((h) => h.id !== id));
  }

  // ---------------- avatar state ----------------

  function setState(state) {
    document.querySelectorAll(".ava-avatar").forEach((el) => {
      el.dataset.state = state;
    });
  }

  let pulseTimer = null;

  /** Briefly switches the avatar to `state` (e.g. "thinking"), then
   *  reverts to "ready" after `duration` ms — used while Ava is
   *  composing a reply. */
  function pulse(state, duration) {
    clearTimeout(pulseTimer);
    setState(state);
    pulseTimer = setTimeout(() => setState("ready"), duration || 900);
  }

  /** Switches the avatar to a "speaking" glow right as a reply lands on
   *  screen, then eases back to "ready" — makes Ava feel like she's
   *  actually delivering the line rather than just idling. */
  function speak(duration) {
    clearTimeout(pulseTimer);
    setState("speaking");
    pulseTimer = setTimeout(() => setState("ready"), duration || 1100);
  }

  // ---------------- reset ----------------

  function clearAll() {
    try {
      localStorage.removeItem(STORE_KEY);
    } catch (e) {
      /* ignore */
    }
  }

  return {
    get, set,
    getName, setName, greetingName,
    getHistory, addHistoryEntry, removeHistoryEntry,
    setState, pulse, speak,
    clearAll,
  };
})();
