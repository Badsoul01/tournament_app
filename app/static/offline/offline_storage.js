"use strict";

// Offline SQLite copy and pending results queue. Keep IndexedDB identity unchanged.
const DB_NAME = "spravaturnaje-lab194c"; // Zachovano kvuli kompatibilite ulozenych dat na stejnem originu
const STORE = "copies";
const OP_STORE = "pending_operations";
const COPY_KEY = "live_76";  // Historicky klic - zatim nemenit bez migrace IndexedDB.

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE);
      }
      if (!request.result.objectStoreNames.contains(OP_STORE)) {
        const ops = request.result.createObjectStore(OP_STORE, { keyPath: "request_id" });
        ops.createIndex("by_tournament", "tournament_id", { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact(mode, operation) {
  const db = await openDB();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = operation(tx.objectStore(STORE));
      let result;
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => reject(request.error);
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("IndexedDB transakce byla přerušena"));
    });
  } finally {
    db.close();
  }
}

const getCopy = () => transact("readonly", (store) => store.get(COPY_KEY));
const saveCopy = (value) => transact("readwrite", (store) => store.put(value, COPY_KEY));
// 22.9D: locally durable operation queue; no network calls here.
// The IndexedDB transaction commits BOTH the SQLite blob and the operation, or neither.
async function saveCopyAndQueue(nextCopy, previousCopy, operation) {
  if (!operation || operation.action !== "submit_result" || !Array.isArray(operation.sets) || !operation.sets.length) {
    throw new Error("Neplatná synchronizační operace.");
  }
  if (!globalThis.crypto?.randomUUID) throw new Error("Pro frontu operací je nutné HTTPS nebo localhost.");
  const queued = {
    request_id: crypto.randomUUID(),
    tournament_id: nextCopy.sourceId,
    ...(nextCopy.sourceKind === "local" && nextCopy.localUuid ? {localUuid: nextCopy.localUuid} : {}),
    action: "submit_result",
    match_id: operation.match_id,
    sets: operation.sets.map(([a, b]) => [a, b]),
    status: "pending",
    // Revisions are not known until we implement the server handshake.
    base_revision: null,
    created_at: new Date().toISOString(),
  };
  const idb = await openDB();
  try {
    await new Promise((resolve, reject) => {
      const tx = idb.transaction([STORE, OP_STORE], "readwrite");
      const copyStore = tx.objectStore(STORE);
      const operationStore = tx.objectStore(OP_STORE);
      const get = copyStore.get(COPY_KEY);
      get.onsuccess = () => {
        const current = get.result;
        // Validate inside the write transaction to avoid other tabs overwriting us.
        if (!current || current.sourceId !== previousCopy.sourceId ||
            current.savedAt !== previousCopy.savedAt ||
            current.byteLength !== previousCopy.byteLength) {
          tx.abort();
          return;
        }
        copyStore.put(nextCopy, COPY_KEY);
        operationStore.add(queued);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Chyba IndexedDB"));
      tx.onabort = () => reject(tx.error || new Error("Souběžná změna SQLite nebo chyba při ukládání fronty"));
    });
    return queued;
  } finally {
    idb.close();
  }
}

// Offline edit support: replace the existing submit_result in-place.
// SQLite + queue are committed in ONE IndexedDB transaction.
// This is intentionally NOT a new operation: the completed-local-tournament
// importer expects exactly one submit_result per match.
async function replaceQueuedMatchResult(nextCopy, previousCopy, operation) {
  if (!operation || operation.action !== "submit_result" ||
      !Number.isSafeInteger(operation.match_id) || operation.match_id <= 0 ||
      !Array.isArray(operation.sets) || !operation.sets.length ||
      operation.sets.some(row => !Array.isArray(row) || row.length !== 2 ||
        row.some(v => !Number.isInteger(v) || v < 0 || v > 99) || row[0] === row[1])) {
    throw new Error("Neplatný opravovaný výsledek.");
  }
  if (!nextCopy || !previousCopy || nextCopy.sourceKind !== "local" ||
      nextCopy.localImportedTournamentId || previousCopy.localImportedTournamentId ||
      nextCopy.sourceId !== previousCopy.sourceId) {
    throw new Error("Opravu fronty podporujeme zatím jen před odesláním lokálního turnaje.");
  }
  const idb = await openDB();
  try {
    let replaced;
    await new Promise((resolve, reject) => {
      const tx = idb.transaction([STORE, OP_STORE], "readwrite");
      const copies = tx.objectStore(STORE);
      const operations = tx.objectStore(OP_STORE);
      const currentRequest = copies.get(COPY_KEY);
      const operationsRequest = operations.getAll();
      let currentReady = false, operationsReady = false;
      let current, all;
      const abort = () => { try { tx.abort(); } catch (_) {} };
      const verifyAndWrite = () => {
        if (!currentReady || !operationsReady) return;
        if (!current || current.sourceId !== previousCopy.sourceId ||
            current.sourceKind !== "local" || current.localImportedTournamentId ||
            current.savedAt !== previousCopy.savedAt ||
            current.byteLength !== previousCopy.byteLength) {
          abort(); return;
        }
        const matches = all.filter(item => item.status === "pending" &&
          item.tournament_id === previousCopy.sourceId &&
          item.match_id === operation.match_id && item.action === "submit_result");
        if (matches.length !== 1 ||
            all.some(item => item.tournament_id === previousCopy.sourceId &&
              item.match_id === operation.match_id && item.status !== "pending")) {
          abort(); return;
        }
        // Keep request_id, created_at and queue ordering stable.
        replaced = { ...matches[0], sets: operation.sets.map(row => [...row]) };
        copies.put(nextCopy, COPY_KEY);
        operations.put(replaced);
      };
      currentRequest.onsuccess = () => {
        current = currentRequest.result; currentReady = true; verifyAndWrite();
      };
      operationsRequest.onsuccess = () => {
        all = operationsRequest.result; operationsReady = true; verifyAndWrite();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Chyba IndexedDB při opravě zápasu."));
      tx.onabort = () => reject(new Error("Oprava nebyla uložena: změnila se SQLite nebo chybí jednoznačná původní operace."));
    });
    return replaced;
  } finally {
    idb.close();
  }
}

async function getPendingOperations() {
  const idb = await openDB();
  try {
    return await new Promise((resolve, reject) => {
      const tx = idb.transaction(OP_STORE, "readonly");
      const req = tx.objectStore(OP_STORE).getAll();
      req.onsuccess = () => resolve(req.result.filter(item => item.status === "pending"));
      req.onerror = () => reject(req.error);
    });
  } finally {
    idb.close();
  }
}

async function ensureNoPendingOperations() {
  const pending = await getPendingOperations();
  if (pending.length) throw new Error(`Nejdřív vyřeš ${pending.length} neodeslaných změn. Přepsání SQLite by je odpojilo od výsledků.`);
}

// Test-only reset. A downloaded preview file must match every currently pending
// operation before the SQLite copy and its queue are removed atomically.
function queueRecord(op) {
  return {
    request_id: op.request_id,
    tournament_id: op.tournament_id,
    action: op.action,
    match_id: op.match_id,
    sets: op.sets,
    base_revision: op.base_revision,
    created_at: op.created_at,
  };
}

function sameQueue(backupOps, currentOps) {
  const canonical = (op) => JSON.stringify(queueRecord(op));
  const a = backupOps.map(canonical).sort();
  const b = currentOps.map(canonical).sort();
  return a.length === b.length && a.every((entry, i) => entry === b[i]);
}

async function deleteCopyWithVerifiedBackup(backup) {
  const idb = await openDB();
  try {
    await new Promise((resolve, reject) => {
      const tx = idb.transaction([STORE, OP_STORE], "readwrite");
      const copies = tx.objectStore(STORE);
      const operations = tx.objectStore(OP_STORE);
      const copyReq = copies.get(COPY_KEY);
      const opsReq = operations.getAll();
      let copy, ops;
      const fail = () => { try { tx.abort(); } catch (_) {} };
      copyReq.onsuccess = () => { copy = copyReq.result; };
      opsReq.onsuccess = () => { ops = opsReq.result; };
      // All checks and deletes happen in the same transaction: no other tab
      // can append an operation between verification and deletion.
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error("Chyba IndexedDB"));
      tx.onabort = () => reject(new Error("Lokální data se změnila nebo ověření zálohy selhalo. Nic nebylo smazáno."));
      // Runs after both reads without yielding outside the transaction.
      const validate = () => {
        if (copy === undefined || ops === undefined) return;
        if (!copy || backup.tournament_id !== copy.sourceId ||
            !Array.isArray(backup.operations) ||
            backup.format !== "spravaturnaje-pending-operations-preview-v1" ||
            backup.warning !== "LOCAL_PREVIEW_ONLY_DO_NOT_SUBMIT_TO_LIVE_API") {
          fail(); return;
        }
        const pending = ops.filter((op) => op.status === "pending");
        if (!pending.length || pending.some((op) => op.tournament_id !== copy.sourceId) ||
            backup.count !== pending.length || !sameQueue(backup.operations, pending)) {
          fail(); return;
        }
        copies.delete(COPY_KEY);
        for (const op of pending) operations.delete(op.request_id);
      };
      const copySuccess = copyReq.onsuccess;
      copyReq.onsuccess = () => { copySuccess(); validate(); };
      const opsSuccess = opsReq.onsuccess;
      opsReq.onsuccess = () => { opsSuccess(); validate(); };
    });
  } finally {
    idb.close();
  }
}

const deleteCopy = async () => {
  await ensureNoPendingOperations();
  return transact("readwrite", (store) => store.delete(COPY_KEY));
};

// PWA_SETTINGS_STAGE2_ATOMIC_REPLACE_V2
// This low-level API is inert until a validated editor explicitly calls it.
// Compare the complete expected SQLite bytes INSIDE the IDB write transaction;
// async crypto.subtle.digest must not be awaited inside an IDB transaction.
async function replaceLocalTournamentStructureCopy(previousCopy, nextCopy) {
  const toView = bytes => bytes instanceof ArrayBuffer ? new Uint8Array(bytes) :
    ArrayBuffer.isView(bytes) ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : null;
  const sameBytes = (a, b) => {
    const left = toView(a), right = toView(b);
    if (!left || !right || left.byteLength !== right.byteLength) return false;
    for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
    return true;
  };
  const prev = toView(previousCopy?.bytes);
  const next = toView(nextCopy?.bytes);
  const sqliteSignature = new Uint8Array([83, 81, 76, 105, 116, 101, 32, 102, 111, 114, 109, 97, 116, 32, 51, 0]);
  const sqliteHeaderOk = bytes => bytes && bytes.length >= 100 &&
    sqliteSignature.every((b, i) => bytes[i] === b);
  if (!previousCopy || !nextCopy ||
      previousCopy.sourceKind !== 'local' || nextCopy.sourceKind !== 'local' ||
      previousCopy.localImportedTournamentId || nextCopy.localImportedTournamentId ||
      typeof previousCopy.localUuid !== 'string' || !previousCopy.localUuid ||
      previousCopy.localUuid !== nextCopy.localUuid ||
      previousCopy.sourceId !== nextCopy.sourceId ||
      !sqliteHeaderOk(prev) || !sqliteHeaderOk(next) ||
      next.byteLength < 1000 || next.byteLength > 25 * 1024 * 1024 ||
      previousCopy.byteLength !== prev.byteLength ||
      nextCopy.byteLength !== next.byteLength ||
      typeof nextCopy.savedAt !== 'string' || !nextCopy.savedAt ||
      nextCopy.savedAt === previousCopy.savedAt) {
    throw new Error('Neplatná náhrada SQLite nebo nesouhlasí identita turnaje.');
  }
  const idb = await openDB();
  try {
    await new Promise((resolve, reject) => {
      const tx = idb.transaction([STORE, OP_STORE], 'readwrite');
      const copies = tx.objectStore(STORE);
      const operations = tx.objectStore(OP_STORE);
      const copyRequest = copies.get(COPY_KEY);
      const opsRequest = operations.getAll();
      let current, all, copyReady = false, opsReady = false, handled = false;
      const abort = () => { try { tx.abort(); } catch (_) {} };
      const attempt = () => {
        if (!copyReady || !opsReady || handled) return;
        handled = true;
        if (!current || current.sourceKind !== 'local' ||
            current.localImportedTournamentId ||
            current.sourceId !== previousCopy.sourceId ||
            current.localUuid !== previousCopy.localUuid ||
            current.savedAt !== previousCopy.savedAt ||
            current.byteLength !== previousCopy.byteLength ||
            !sameBytes(current.bytes, previousCopy.bytes) ||
            // Legacy queue entries have only tournament_id, no UUID. These
            // are ambiguous when sourceId is reused, so fail closed.
            // Future UUID-tagged operations from other tournaments are safe.
            !Array.isArray(all) || all.some(op =>
              op.tournament_id === current.sourceId &&
              (typeof op.localUuid !== 'string' || !op.localUuid ||
               op.localUuid === current.localUuid))) {
          abort(); return;
        }
        copies.put(nextCopy, COPY_KEY);
      };
      copyRequest.onsuccess = () => { current = copyRequest.result; copyReady = true; attempt(); };
      opsRequest.onsuccess = () => { all = opsRequest.result; opsReady = true; attempt(); };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Chyba IndexedDB při ukládání turnaje.'));
      tx.onabort = () => reject(new Error('Turnaj, obsah SQLite nebo fronta se změnily, případně obsahuje nejednoznačné staré operace. Nic nebylo přepsáno.'));
    });
  } finally { idb.close(); }
}


// PWA_SETTINGS_STAGE3_SAFE_LOCAL_DELETE_V1
// Explicit user cancellation: remove only the active local tournament and its
// unsubmitted UUID-tagged operations, in one IDB transaction. Legacy pending
// operations do not identify their owner; refuse rather than guess.
async function deleteLocalTournamentWithQueue(expectedCopy) {
  const view = bytes => bytes instanceof ArrayBuffer ? new Uint8Array(bytes) :
    ArrayBuffer.isView(bytes) ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : null;
  const equalBytes = (a, b) => {
    const x = view(a), y = view(b);
    if (!x || !y || x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    return true;
  };
  if (!expectedCopy || expectedCopy.sourceKind !== 'local' ||
      !expectedCopy.localUuid || !Number.isSafeInteger(Number(expectedCopy.sourceId)) ||
      !view(expectedCopy.bytes) || expectedCopy.byteLength !== view(expectedCopy.bytes).length) {
    throw new Error('Lokální turnaj nemá ověřitelnou identitu nebo SQLite.');
  }
  const idb = await openDB();
  try {
    return await new Promise((resolve, reject) => {
      const tx = idb.transaction([STORE, OP_STORE], 'readwrite');
      const copies = tx.objectStore(STORE);
      const queue = tx.objectStore(OP_STORE);
      const copyReq = copies.get(COPY_KEY);
      const opsReq = queue.getAll();
      let readyCopy = false, readyOps = false, handled = false;
      let current, operations, deletedCount = 0;
      const abort = () => { try { tx.abort(); } catch (_) {} };
      const checkAndDelete = () => {
        if (!readyCopy || !readyOps || handled) return;
        handled = true;
        if (!current || current.sourceKind !== 'local' ||
            current.localUuid !== expectedCopy.localUuid ||
            current.sourceId !== expectedCopy.sourceId ||
            current.savedAt !== expectedCopy.savedAt ||
            current.byteLength !== expectedCopy.byteLength ||
            current.localImportedTournamentId !== expectedCopy.localImportedTournamentId ||
            !equalBytes(current.bytes, expectedCopy.bytes) || !Array.isArray(operations)) {
          abort(); return;
        }
        // A legacy pending result with no UUID might be from THIS tournament,
        // or an older tournament that reused sourceId=1. Never silently guess.
        if (operations.some(op => op.status === 'pending' &&
              (!op.localUuid || op.localUuid !== current.localUuid))) {
          abort(); return;
        }
        // Any tagged operation from the same UUID must be structurally valid.
        const owned = operations.filter(op => op.localUuid === current.localUuid);
        if (owned.some(op => op.tournament_id !== current.sourceId ||
            !['pending', 'synced'].includes(op.status) ||
            typeof op.request_id !== 'string')) {
          abort(); return;
        }
        deletedCount = owned.length;
        copies.delete(COPY_KEY);
        for (const op of owned) queue.delete(op.request_id);
      };
      copyReq.onsuccess = () => {current = copyReq.result; readyCopy = true; checkAndDelete();};
      opsReq.onsuccess = () => {operations = opsReq.result; readyOps = true; checkAndDelete();};
      tx.oncomplete = () => resolve(deletedCount);
      tx.onerror = () => reject(tx.error || new Error('Chyba IndexedDB při mazání.'));
      tx.onabort = () => reject(new Error('Mazání zastaveno: turnaj se změnil nebo fronta obsahuje nejednoznačné starší výsledky. Nic nebylo odstraněno.'));
    });
  } finally { idb.close(); }
}


// PWA_STAGE4B_METADATA_EDITOR_V1
// Metadata-only mutation: do not touch results, queue, players, groups, or engine.
// Compare full original SQLite content INSIDE the IDB transaction; the OP_STORE
// inclusion serializes metadata save with concurrent result queue writes.
async function replaceLocalTournamentMetadataCopy(expectedCopy, newCopy) {
  const view = bytes => bytes instanceof ArrayBuffer ? new Uint8Array(bytes) :
    ArrayBuffer.isView(bytes) ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : null;
  const equalBytes = (a, b) => {
    const x = view(a), y = view(b);
    if (!x || !y || x.byteLength !== y.byteLength) return false;
    for (let i = 0; i < x.byteLength; i++) if (x[i] !== y[i]) return false;
    return true;
  };
  const a = view(expectedCopy?.bytes), b = view(newCopy?.bytes);
  const header = new Uint8Array([83,81,76,105,116,101,32,102,111,114,109,97,116,32,51,0]);
  const isSQLite = arr => arr && arr.length >= 100 && header.every((v,i)=>arr[i]===v);
  if (!expectedCopy || !newCopy || !isSQLite(a) || !isSQLite(b) ||
      expectedCopy.sourceKind !== 'local' || newCopy.sourceKind !== 'local' ||
      !expectedCopy.localUuid || expectedCopy.localUuid !== newCopy.localUuid ||
      expectedCopy.sourceId !== newCopy.sourceId ||
      expectedCopy.localImportedTournamentId || newCopy.localImportedTournamentId ||
      expectedCopy.byteLength !== a.byteLength || newCopy.byteLength !== b.byteLength ||
      b.byteLength < 1000 || b.byteLength > 25*1024*1024 ||
      !newCopy.savedAt || newCopy.savedAt === expectedCopy.savedAt) {
    throw new Error('Změna základních údajů: neplatná SQLite nebo identita turnaje.');
  }
  const db = await openDB();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE, OP_STORE], 'readwrite');
      const req = tx.objectStore(STORE).get(COPY_KEY);
      req.onsuccess = () => {
        const current = req.result;
        if (!current || current.sourceKind !== 'local' || current.localImportedTournamentId ||
            current.localUuid !== expectedCopy.localUuid ||
            current.sourceId !== expectedCopy.sourceId ||
            current.savedAt !== expectedCopy.savedAt ||
            current.byteLength !== expectedCopy.byteLength ||
            !equalBytes(current.bytes, expectedCopy.bytes)) {
          tx.abort(); return;
        }
        tx.objectStore(STORE).put(newCopy, COPY_KEY);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Chyba IndexedDB při ukládání údajů.'));
      tx.onabort = () => reject(new Error('Turnaj se mezitím změnil. Údaje nebyly přepsány.'));
    });
  } finally {db.close();}
}


// PWA_STAGE4C1_GROUP_PERMUTATION_V1
async function replaceLocalTournamentGroupsCopy(expectedCopy, newCopy) {
  const view = bytes => bytes instanceof ArrayBuffer ? new Uint8Array(bytes) :
    ArrayBuffer.isView(bytes) ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : null;
  const equalBytes = (a, b) => {
    const x = view(a), y = view(b);
    if (!x || !y || x.byteLength !== y.byteLength) return false;
    for (let i = 0; i < x.byteLength; i++) if (x[i] !== y[i]) return false;
    return true;
  };
  const a = view(expectedCopy?.bytes), b = view(newCopy?.bytes);
  const header = new Uint8Array([83,81,76,105,116,101,32,102,111,114,109,97,116,32,51,0]);
  const isSQLite = arr => arr && arr.length >= 100 && header.every((v,i)=>arr[i]===v);
  if (!expectedCopy || !newCopy || !isSQLite(a) || !isSQLite(b) ||
      expectedCopy.sourceKind !== 'local' || newCopy.sourceKind !== 'local' ||
      !expectedCopy.localUuid || expectedCopy.localUuid !== newCopy.localUuid ||
      expectedCopy.sourceId !== newCopy.sourceId ||
      expectedCopy.localImportedTournamentId || newCopy.localImportedTournamentId ||
      expectedCopy.byteLength !== a.byteLength || newCopy.byteLength !== b.byteLength ||
      b.byteLength < 1000 || b.byteLength > 25*1024*1024 ||
      !newCopy.savedAt || newCopy.savedAt === expectedCopy.savedAt) {
    throw new Error('Změna skupin: neplatná SQLite nebo identita turnaje.');
  }
  const db = await openDB();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE, OP_STORE], 'readwrite');
      const req = tx.objectStore(STORE).get(COPY_KEY);
      req.onsuccess = () => {
        const current = req.result;
        if (!current || current.sourceKind !== 'local' || current.localImportedTournamentId ||
            current.localUuid !== expectedCopy.localUuid ||
            current.sourceId !== expectedCopy.sourceId ||
            current.savedAt !== expectedCopy.savedAt ||
            current.byteLength !== expectedCopy.byteLength ||
            !equalBytes(current.bytes, expectedCopy.bytes)) {
          tx.abort(); return;
        }
        tx.objectStore(STORE).put(newCopy, COPY_KEY);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Chyba IndexedDB při ukládání údajů.'));
      tx.onabort = () => reject(new Error('Turnaj se mezitím změnil. Údaje nebyly přepsány.'));
    });
  } finally {db.close();}
}
