"use strict";
/* Catalog persistence and API; separate from tournament/operation SQLite. */
(() => {
  const DB = "spravaturnaje-offline-player-catalog";
  const STORE = "catalog";
  const KEY = "recent-tournaments-v1";
  const URL_API = "/api/offline/player-catalog";
  function dbOpen() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function readCache() {
    const db = await dbOpen();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).get(KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } finally { db.close(); }
  }
  async function writeCache(data) {
    const db = await dbOpen();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put(data, KEY);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }
  async function fetchCatalog(signal) {
    const res = await fetch(URL_API, {
      credentials: "same-origin", cache: "no-store", signal,
      headers: { Accept: "application/json" }
    });
    if (!res.ok) throw new Error(res.status === 401
      ? "Přihlas se na testovacím webu pro aktualizaci hráčů."
      : `Server vrátil HTTP ${res.status}.`);
    return res.json();
  }
  // Seeding snapshot has its own key, separate from player catalog and
  // separate from the active tournament/operation queue SQLite.
  const SEED_KEY = "seeding-rankings-v1";
  const SEED_URL = "/offline/seeding-data";
  async function readSeedingCache() {
    const db = await dbOpen();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readonly");
        const req = tx.objectStore(STORE).get(SEED_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } finally { db.close(); }
  }
  async function writeSeedingCache(data) {
    const db = await dbOpen();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put(data, SEED_KEY);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }
  function validateSeedingData(data) {
    if (!data || data.schema_version !== 1 ||
        !data.last_tournament || !data.global_rank) throw new Error("Neplatný formát dat nasazení.");
    for (const item of [data.last_tournament, data.global_rank]) {
      if (!item.ranking || typeof item.ranking !== "object" || Array.isArray(item.ranking))
        throw new Error("Neplatné pořadí hráčů.");
      for (const rank of Object.values(item.ranking)) {
        if (typeof rank !== "number" || !Number.isFinite(rank))
          throw new Error("Neplatná hodnota pořadí hráče.");
      }
    }
    if (typeof data.updated_at !== "string") throw new Error("Chybí čas aktualizace.");
    return data;
  }
  async function fetchSeedingData(signal) {
    const res = await fetch(SEED_URL, {
      credentials: "same-origin", cache: "no-store", signal,
      headers: { Accept: "application/json" }
    });
    if (!res.ok) throw new Error(`Server vrátil HTTP ${res.status}.`);
    return validateSeedingData(await res.json());
  }
  window.OfflinePlayerCatalogData = Object.freeze({
    readCache, writeCache, fetchCatalog,
    readSeedingCache, writeSeedingCache, fetchSeedingData, validateSeedingData
  });
})();
