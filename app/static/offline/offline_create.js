"use strict";
(() => {
  const $local = (id) => document.getElementById(id);
  const create = $local('createOfflineTournament');
  if (!create) return;
  const log = $local('createOfflineStatus');

  // Python initialization lives in offline_create_runtime.js (loaded before this script).
  const prepareCreateRuntime = window.offlineCreateRuntime?.prepareCreateRuntime;
  if (!prepareCreateRuntime) {
    const message = 'Chybí offline_create_runtime.js. Zkontroluj offline cache a aktualizaci PWA.';
    log.textContent = '❌ ' + message;
    create.disabled = true;
    console.error(message);
    return;
  }

  const startPrewarm = () => {
    // Předejdeme unhandled rejection: při selhání se vytvoření může pokusit znovu.
    void prepareCreateRuntime().catch(err => console.warn('[PWA PREWARM] Nepodařilo se připravit prostředí:', err));
  };
  // Viditelný formulář nebo první práce s jeho poli; žádný warm-up na každém
  // startu PWA, kdy může být organizátor uprostřed rozehraného turnaje.
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        startPrewarm();
      }
    });
    observer.observe(create);
  }
  const createFieldIds = new Set([
    'newTournamentName', 'newTournamentDate', 'newTournamentLocation',
    'newTournamentGroups', 'newTournamentAdvance', 'newSingleGroupPlayoffCount', 'newTournamentPlayers',
    'newGroupFormat', 'newPlayoffFormat',
    'newGroupElimination', 'newPlayoffElimination'
  ]);
  document.addEventListener('focusin', event => {
    if (createFieldIds.has(event.target?.id)) startPrewarm();
  });
  // Even programmatic clicks cannot start a second tournament from edit preview.
  create.addEventListener('click', async () => {
    if (window.offlineTournamentEditPreview) return;
    create.disabled = true;
    const startedAt = performance.now();
    let checkpoint = startedAt;
    const timing = (phase) => {
      const now = performance.now();
      console.log(`[PWA CREATE] ${phase}: +${Math.round(now - checkpoint)} ms | celkem ${Math.round(now - startedAt)} ms`);
      checkpoint = now;
    };
    try {
      // The existing single-copy prototype must never silently overwrite a tournament.
      const current = await getCopy();
      if (current) throw new Error(`V prohlížeči je stále turnaj ${current.sourceId}. Nejdřív ho zálohuj a bezpečně odstraň původním tlačítkem „Smazat uloženou kopii“.`);
      await ensureNoPendingOperations();
      timing('Kontrola uloženého turnaje a čekajících operací');
      if (!globalThis.crypto?.randomUUID) throw new Error('Je nutné HTTPS nebo localhost.');
      const name = $local('newTournamentName').value.trim();
      const date = $local('newTournamentDate').value;
      const groupCount = Number($local('newTournamentGroups').value);
      const singleGroup = groupCount === 1;
      const advance = Number($local(singleGroup ? 'newSingleGroupPlayoffCount' : 'newTournamentAdvance').value);
      const raw = $local('newTournamentPlayers').value.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean);
      if (!name || !date) throw new Error('Vyplň název a datum.');
      if (!Number.isInteger(groupCount) || groupCount < 1 || groupCount > 8) throw new Error('Zadej 1–8 skupin.');
      const minPlayers = singleGroup ? 3 : groupCount*2;
      const maxPlayers = singleGroup ? 16 : groupCount*8;
      if (raw.length < minPlayers || raw.length > maxPlayers) throw new Error(`Pro ${groupCount} skupin potřebujeme ${minPlayers} až ${maxPlayers} hráčů.`);
      if (singleGroup ? ![0,2,4,6,7,8].includes(advance) : ![1,2,3,4].includes(advance))
        throw new Error('Neplatný počet postupujících.');
      if (new Set(raw.map(s => s.toLocaleLowerCase('cs'))).size !== raw.length) throw new Error('Některá jména se opakují.');
      // Group preparation is a separate, editable step. No implicit draw on Create.
      if (!window.offlineGroupDraft) throw new Error('Příprava skupin není načtená. Obnov stránku a zkontroluj offline_group_draft.js.');
      const groups = window.offlineGroupDraft.getGroupsForCreation();
      if (!singleGroup && Object.values(groups).some(g => g.length <= advance)) throw new Error('V každé skupině musí zůstat více hráčů než postupujících.');
      const config = {
        name,date,location:$local('newTournamentLocation').value.trim(),
        include_in_global_stats:false,
        group_match_format: Number($local('newGroupFormat').value),
        playoff_match_format: Number($local('newPlayoffFormat').value),
        advance_per_group:singleGroup ? 2 : advance,
        single_group_playoff_count:singleGroup ? advance : 0,
        group_elimination_action:singleGroup && advance===0 ? 'KO' : $local('newGroupElimination').value,
        playoff_elimination_action:$local('newPlayoffElimination').value,groups
      };
      if (![2, 3, 5].includes(config.group_match_format)) throw new Error('Neplatný formát zápasů ve skupinách.');
      if (![3, 5].includes(config.playoff_match_format)) throw new Error('Neplatný formát zápasů v playoff.');
      if (!['KO', 'playoff_b', 'minigroup'].includes(config.group_elimination_action)) throw new Error('Nepodporovaná volba nepostupujících hráčů.');
      if (!['KO', 'consolation'].includes(config.playoff_elimination_action)) throw new Error('Nepodporovaná volba vyřazených hráčů.');
      timing('Validace formuláře a příprava skupin');
      const localUuid = crypto.randomUUID();
      log.textContent = singleGroup && advance===0 ? 'Vytvářím turnaj bez playoff…' : 'Vytvářím skupiny a pavouky původním Python enginem…';
      // Použij stejnou přípravu, která mohla proběhnout už během vyplňování.
      // Když uživatel klikne dřív, počkáme na ni; nikdy nespouštíme dvě kopie.
      const {py, code} = await prepareCreateRuntime();
      timing('Připravený Python runtime + importy (čekání)');
      py.globals.set('_offline_config_json',JSON.stringify(config));
      py.globals.set('_offline_uuid',localUuid);
      let rawReport;
      try { rawReport = await py.runPythonAsync(code); }
      finally { py.globals.delete('_offline_config_json'); py.globals.delete('_offline_uuid'); }
      timing('Python vytvoření turnaje + SQLite');
      const report = JSON.parse(rawReport);
      if (report.status !== 'LOCAL_CREATED' || report.local_uuid !== localUuid) throw new Error('Python nepotvrdil vytvoření turnaje.');
      const sqliteBytes = py.FS.readFile('/tmp/new_offline.sqlite');
      if (sqliteBytes.length < 1000 || sqliteBytes.length > 25*1024*1024) throw new Error('Neplatná velikost SQLite.');
      const bytes = sqliteBytes.slice().buffer;
      // Validate BEFORE saving, then recheck existing copy before committing.
      const snapshot = await readAndDisplay(bytes);
      timing('readAndDisplay (obnova a vykreslení)');
      if (snapshot.source.source_kind !== 'local' || snapshot.tournaments.length !== 1 || snapshot.players.length !== raw.length) throw new Error('Nový turnaj neprošel ověřením.');
      if (await getCopy()) throw new Error('Mezitím byl načten jiný turnaj. Nic nepřepisuji.');
      await saveCopy({bytes,sourceId:1,sourceKind:'local',localUuid,byteLength:bytes.byteLength,savedAt:new Date().toISOString()});
      timing('saveCopy (IndexedDB)');
      await updateSavedLabel();
      timing('updateSavedLabel');
      window.dispatchEvent(new CustomEvent("offline:tournament-created", {detail:{data:snapshot}}));
      timing('Vyslání offline:tournament-created');
      log.textContent = `✅ Nový lokální turnaj uložen: ${raw.length} hráčů, ${groupCount} skupin, ${report.matches} zápasů. Po F5 lze použít „Načíst uložený turnaj“. Na server zatím nic neodesílej.`;
    } catch (err) {
      log.textContent = '❌ ' + (err?.message || String(err));
      console.error(err);
    } finally {
      console.log(`[PWA CREATE] KONEC: ${Math.round(performance.now() - startedAt)} ms`);
      create.disabled = false;
    }
  });
})();
