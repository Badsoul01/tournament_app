"use strict";

const ENGINE_FILES = [
  "app/models/models.py",
  "app/services/utils/transaction.py",
  "app/services/utils/player.py",
  "app/services/utils/match.py",
  "app/services/tournament/groupmanager.py",
  "app/services/tournament/playoff.py",
  "app/services/tournament/seedingengine.py",
  "app/services/tournament/tournament.py",
  "app/web/webmanager.py",
  "real_tournament/engine_dry_run.py"
];

// Keep a separate, explicit copy of engine sources in Cache Storage.
// This avoids relying on browser HTTP cache or on a network fetch while offline.
// Verze Python cache je odvozena od stejneho release.js jako SW.
// Zmena PWA_RELEASE vytvori novou engine cache automaticky.
// SQLite a IndexedDB zustavaji beze zmeny.
if (!self.PWA_RELEASE) throw new Error("Chybi release.js: verze offline PWA neni definovana");
const ENGINE_SOURCE_CACHE = "st-offline-flask-engine-" + self.PWA_RELEASE;

async function cachedPythonSource(file) {
 const path = file.startsWith("real_tournament/")
    ? "./" + file.slice("real_tournament/".length)
    : "./engine/" + file;
  const url = new URL(path, location.href).href;
  const cache = await caches.open(ENGINE_SOURCE_CACHE);
  let response = await cache.match(url);
  if (!response) {
    try {
      response = await fetch(url, { cache: "no-cache" });
    } catch (err) {
      throw new Error(`${file}: není v offline cache a síť je nedostupná (${err?.message || err})`);
    }
    if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
    await cache.put(url, response.clone());
  }
  if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
  return await response.text();
}

// Delete only outdated Python source caches after ALL current files are loaded.
// Do not touch shell/runtime caches, IndexedDB, SQLite or queued operations.
async function pruneOldEngineCaches() {
  const keys = await caches.keys();
  for (const key of keys) {
    if (/^st-offline-flask-engine-v\d+$/.test(key) && key !== ENGINE_SOURCE_CACHE) {
      await caches.delete(key);
    }
  }
}

async function ensureEngineFiles(py) {
  for (const file of ENGINE_FILES) {
    const code = await cachedPythonSource(file);
    const target = "/home/pyodide/" + file;
    py.FS.mkdirTree(target.substring(0, target.lastIndexOf("/")));
    py.FS.writeFile(target, code);
  }
  // Cleanup is optional: never break offline startup if storage cleanup fails.
  try {
    await pruneOldEngineCaches();
  } catch (err) {
    console.warn("Old PWA engine caches could not be removed:", err);
  }
}
