// Settings v26: supported group and playoff rules selectors.
// Settings v25: auto-create groups does not require existing groups.
// PWA settings phase 3: auto-create groups and remove duplicate seed action.
// PWA settings phase 2: random fill mode and draft return fix.
// Settings 2.0 phase 1: refresh HTML and draft UI
// PWA CSS landscape test: refresh cached group styles.
// PWA release v20: storage extraction, original IndexedDB schema unchanged.
// PWA release v19 – group draft logic separated from UI
"use strict";
importScripts("./release.js");
// Bump SHELL for EVERY deployment of offline assets. Updating sw.js makes
// the browser download and install the new, internally consistent release.
const SHELL = "st-offline-flask-shell-pwa-" + self.PWA_RELEASE;
const RUNTIME = "st-offline-flask-runtime-v1";
const CORE = ["./", "./index.html", "./release.js", "./offline_storage.js", "./app.js", "./style.css", "./live_style.css", "./live_perchanment.css", "./live_nav.css", "./live_tournament.css", "./offline_live_adapter.css", "./sw.js",
  "./engine_dry_run.js", "./engine_dry_run.py", "./real_match.js", "./real_match.py", './real_match_edit.py',
  "./sync_stage.js", "./offline_nav.js", "./offline_player_catalog_data.js", "./offline_player_catalog.js", "./offline_player_catalog.css",
  "./offline_group_draft_logic.js", "./offline_group_draft.js", "./offline_group_draft.css", "./offline_create_runtime.js", "./offline_create.js", "./offline_create.py", "./local_finish_stage.js",
  "./offline_groups_live.js", "./offline_groups_live.css", "./offline_playoff_live.js", "./offline_playoff_live.css", "./offline_results_live.js", "./offline_results_live.css", "./manifest.webmanifest",
  "./icon-192.png", "./icon-512.png", "./apple-touch-icon.png",
  // Python soubory jsou soucasti stejne verze jako JS/CSS. Nove vydani
  // se aktivuje az po uspesnem stazeni kompletni sady.
  "./engine/app/models/models.py",
  "./engine/app/services/utils/transaction.py",
  "./engine/app/services/utils/player.py",
  "./engine/app/services/utils/match.py",
  "./engine/app/services/tournament/groupmanager.py",
  "./engine/app/services/tournament/playoff.py",
  "./engine/app/services/tournament/seedingengine.py",
  "./engine/app/services/tournament/tournament.py",
  "./engine/app/web/webmanager.py"
];
const EXTERNAL = new Set(["cdn.jsdelivr.net", "cdn.pyodide.org", "files.pythonhosted.org", "pypi.org"]);

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    // Force fresh download of every asset; if any fetch fails, the new worker
    // does not install and the previous offline shell remains usable.
    await cache.addAll(CORE.map((path) => new Request(new URL(path, self.registration.scope), {
      cache: "no-store"
    })));
    // Do not skipWaiting: don't replace the SW of an already open tournament.
    // Browser activates this release after controlled tabs are closed.
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    // Retain runtime and ALL engine-source caches. Old tabs may still be
    // preparing Python, and IndexedDB/queued results must never be touched.
    // Delete only older shells after the browser activates this release.
    for (const name of await caches.keys()) {
      if (name.startsWith("st-offline-flask-shell-") && name !== SHELL) {
        await caches.delete(name);
      }
    }
    // Python engine caches are pruned by ensureEngineFiles(), only after
    // the new version's Python sources have loaded successfully.
    await self.clients.claim();
  })());
});

// Activate only on an explicit request from a page during its initial load.
// Do not take control away from another open tournament tab.
self.addEventListener("message", (event) => {
  if (event.data?.type !== "PWA_ACTIVATE_AT_STARTUP") return;
  event.waitUntil((async () => {
    const sender = event.source;
    const reply = (result) => sender?.postMessage({
      type: "PWA_ACTIVATE_AT_STARTUP_RESULT", result,
      requestId: event.data.requestId
    });
    const clients = await self.clients.matchAll({
      type: "window", includeUncontrolled: true
    });
    const ownScope = self.registration.scope;
    const ownClients = clients.filter((client) => client.url.startsWith(ownScope));
    // If another window/tab/PWA instance exists, defer activation.
    if (!sender?.id || ownClients.length !== 1 || ownClients[0].id !== sender.id) {
      reply("deferred-other-client");
      return;
    }
    reply("activating");
    await self.skipWaiting();
  })());
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  const local = url.origin === self.location.origin;
  const scopePath = new URL(self.registration.scope).pathname;
  // Never touch regular tournament pages or the Flask API.
  if (local && (!url.pathname.startsWith(scopePath) || url.pathname.startsWith("/api/"))) return;
  if (!local && !EXTERNAL.has(url.hostname)) return;

  event.respondWith((async () => {
    const cache = await caches.open(local ? SHELL : RUNTIME);
    if (local && event.request.mode === "navigate") {
      // Serve this release's HTML to match its JS/CSS/Python files.
      // No network-first navigation: the server may already have a newer
      // index.html while this client is still controlled by an older worker.
      const hit = await cache.match("./index.html");
      if (hit) return hit;
      return fetch(event.request);
    }
    if (local) {
      // Local release assets stay pinned to the installed SW version.
      // HTML uses ?v= on some files while CORE lists bare URLs.
      const hit = await cache.match(event.request, { ignoreSearch: true });
      if (hit) return hit;
      // Unlisted local files can still load (and be cached) normally.
    }
    const hit = await cache.match(event.request);
    if (hit) return hit;
    const response = await fetch(event.request);
    if (response.ok) {
      try { await cache.put(event.request, response.clone()); }
      catch (err) { console.warn("Cache storage failed", err); }
    }
    return response;
  })());
});
