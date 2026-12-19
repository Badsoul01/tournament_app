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
  // PWA_SETTINGS_STAGE2B_SAVE_V1
  // Existing create listener below returns in edit mode; this handler ONLY edits.
  let editingNow = false;
  const validatePrevious = String.raw`
import sqlite3, json
p='/tmp/st_settings_previous.sqlite'
con=sqlite3.connect(p)
con.row_factory=sqlite3.Row
try:
    if con.execute('PRAGMA integrity_check').fetchone()[0] != 'ok': raise ValueError('Původní SQLite je poškozená')
    if con.execute('PRAGMA foreign_key_check').fetchall(): raise ValueError('Původní SQLite má chybné reference')
    source=con.execute('SELECT source_kind,source_tournament_id,export_created_at_utc FROM offline_source').fetchone()
    ident=con.execute('SELECT local_uuid,server_tournament_id,created_at_utc FROM offline_local_identity').fetchone()
    if source is None or ident is None or source['source_kind']!='local' or source['source_tournament_id']!=1 or ident['local_uuid']!=_st_expected_uuid or ident['server_tournament_id'] is not None:
        raise ValueError('Původní identita nebo synchronizační stav nesouhlasí')
    if con.execute('SELECT COUNT(*) FROM tournaments').fetchone()[0]!=1: raise ValueError('Nečekaný počet turnajů')
    if con.execute('SELECT COUNT(*) FROM match_results').fetchone()[0]: raise ValueError('Turnaj má výsledky')
    # BYE by itself is not a recorded two-player result.
    if con.execute('SELECT COUNT(*) FROM matches WHERE is_finished=1 AND player_a_id IS NOT NULL AND player_b_id IS NOT NULL').fetchone()[0]:
        raise ValueError('Turnaj obsahuje odehraný zápas')
    report={'uuid':ident['local_uuid'],'created':ident['created_at_utc'],'source_created':source['export_created_at_utc'],
      'players':con.execute('SELECT COUNT(*) FROM players').fetchone()[0],
      'groups':con.execute('SELECT COUNT(*) FROM groups WHERE is_consolation=0').fetchone()[0]}
finally:
    con.close()
json.dumps(report,ensure_ascii=False)
`;
  const validateReplacement = String.raw`
import sqlite3, json
p='/tmp/new_offline.sqlite'
con=sqlite3.connect(p)
try:
    if con.execute('PRAGMA integrity_check').fetchone()[0]!='ok': raise ValueError('Nová SQLite neprošla integrity_check')
    if con.execute('PRAGMA foreign_key_check').fetchall(): raise ValueError('Nová SQLite má chybné reference')
    if con.execute('SELECT COUNT(*) FROM tournaments').fetchone()[0]!=1: raise ValueError('Nečekaný počet turnajů')
    if con.execute('SELECT COUNT(*) FROM players').fetchone()[0]!=_st_expected_players: raise ValueError('Nesouhlasí počet hráčů')
    if con.execute('SELECT COUNT(*) FROM groups WHERE is_consolation=0').fetchone()[0]!=_st_expected_groups: raise ValueError('Nesouhlasí počet skupin')
    expected=json.loads(_st_expected_group_map)
    actual_groups=con.execute('SELECT id,name FROM groups WHERE is_consolation=0').fetchall()
    actual={}
    for group_id,group_name in actual_groups:
        letter=group_name.removeprefix('Skupina ').strip()
        if letter in actual: raise ValueError('Duplicitní skupina v nové SQLite')
        actual[letter]=[row[0] for row in con.execute('SELECT name FROM players WHERE group_id=?',(group_id,))]
    if set(actual)!=set(expected) or any(sorted(actual[k])!=sorted(expected[k]) for k in expected):
        raise ValueError('Rozdělení hráčů do skupin neodpovídá formuláři')
    if con.execute('SELECT COUNT(*) FROM players WHERE group_id IS NULL').fetchone()[0]:
        raise ValueError('Nová SQLite obsahuje nezařazené hráče')
    if con.execute('SELECT COUNT(*) FROM match_results').fetchone()[0]: raise ValueError('Nová SQLite již obsahuje výsledky')
    if con.execute('SELECT COUNT(*) FROM matches WHERE is_finished=1 AND player_a_id IS NOT NULL AND player_b_id IS NOT NULL').fetchone()[0]: raise ValueError('Nová SQLite již obsahuje odehrané zápasy')
    actual=con.execute('SELECT local_uuid,server_tournament_id FROM offline_local_identity').fetchone()
    if not actual or actual[0]!=_st_expected_uuid or actual[1] is not None: raise ValueError('Nová SQLite nemá správné UUID')
    source=con.execute('SELECT source_kind,source_tournament_id FROM offline_source').fetchone()
    if not source or source != ('local',1): raise ValueError('Nová SQLite nemá lokální původ')
    # Preserve the original identity timestamps as well as the UUID.
    con.execute('UPDATE offline_local_identity SET created_at_utc=?',(_st_old_created,))
    con.execute('UPDATE offline_source SET export_created_at_utc=?',(_st_old_source_created,))
    con.commit()
finally:
    con.close()
'VALIDATED'
`;
  const bytesToView = bytes => bytes instanceof ArrayBuffer ? new Uint8Array(bytes) :
    ArrayBuffer.isView(bytes) ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : null;
  async function saveExistingTournament() {
    if (editingNow || !window.offlineTournamentEditPreview) return;
    editingNow = true;
    create.disabled = true;
    const oldLabel = create.textContent;
    try {
      const previous = await getCopy();
      if (!previous || previous.sourceKind !== 'local' || !previous.localUuid ||
          previous.localImportedTournamentId || previous.sourceId !== 1)
        throw new Error('Úprava je dostupná jen pro původní lokální turnaj.');
      const originalBytes = bytesToView(previous.bytes);
      if (!originalBytes || originalBytes.byteLength < 1000) throw new Error('Původní SQLite chybí.');
      if (!window.offlineGroupDraft?.getGroupsForCreation) throw new Error('Editor skupin není dostupný.');
      const groups = window.offlineGroupDraft.getGroupsForCreation();
      const groupNames = Object.keys(groups);
      // Current offline_create.py generator supports 2–8 groups only.
      if (groupNames.length < 2 || groupNames.length > 8)
        throw new Error('Ukládání zatím podporuje pouze 2–8 skupin. Jednu skupinu budeme řešit zvlášť.');
      const players = Object.values(groups).flat();
      const sourceNames = $local('newTournamentPlayers').value.split(/[\n,;]+/).map(x=>x.trim()).filter(Boolean);
      if (players.length !== sourceNames.length ||
          new Set(players.map(x=>x.toLocaleLowerCase('cs'))).size !== players.length ||
          new Set(sourceNames.map(x=>x.toLocaleLowerCase('cs'))).size !== players.length ||
          !players.every(x=>sourceNames.some(y=>y.toLocaleLowerCase('cs')===x.toLocaleLowerCase('cs'))))
        throw new Error('Všichni hráči musí být jednoznačně zařazeni do skupin.');
      const adv = Number($local('newTournamentAdvance').value);
      if (![1,2,3,4].includes(adv) || Object.values(groups).some(g=>g.length<=adv || g.length>8))
        throw new Error('Neplatné počty hráčů nebo postupujících ve skupinách.');
      const config = {
        name:$local('newTournamentName').value.trim(), date:$local('newTournamentDate').value,
        location:$local('newTournamentLocation').value.trim(), include_in_global_stats:false,
        group_match_format:Number($local('newGroupFormat').value),
        playoff_match_format:Number($local('newPlayoffFormat').value),
        advance_per_group:adv,
        group_elimination_action:$local('newGroupElimination').value,
        playoff_elimination_action:$local('newPlayoffElimination').value, groups
      };
      if (!config.name || !/^\d{4}-\d{2}-\d{2}$/.test(config.date) ||
          ![2,3,5].includes(config.group_match_format) ||
          ![3,5].includes(config.playoff_match_format) ||
          !['KO','playoff_b','minigroup'].includes(config.group_elimination_action) ||
          !['KO','consolation'].includes(config.playoff_elimination_action))
        throw new Error('Některá pravidla nebo datum nejsou platná.');
      if (!confirm('Uložit změny? Rozlosování se vytvoří znovu. Uložené výsledky a serverové turnaje nesmí být dotčeny.')) return;
      log.textContent='Kontroluji původní SQLite…';
      const {py,code} = await prepareCreateRuntime();
      py.FS.writeFile('/tmp/st_settings_previous.sqlite',originalBytes);
      py.globals.set('_st_expected_uuid',previous.localUuid);
      let before;
      try { before=JSON.parse(await py.runPythonAsync(validatePrevious)); }
      finally {py.globals.delete('_st_expected_uuid');}
      if (before.uuid !== previous.localUuid) throw new Error('UUID turnaje nesouhlasí.');
      log.textContent='Připravuji nové rozlosování mimo uloženou kopii…';
      py.globals.set('_offline_config_json',JSON.stringify(config));
      py.globals.set('_offline_uuid',previous.localUuid);
      let report;
      try {report=JSON.parse(await py.runPythonAsync(code));}
      finally {py.globals.delete('_offline_config_json');py.globals.delete('_offline_uuid');}
      if (report.status !== 'LOCAL_CREATED' || report.local_uuid !== previous.localUuid || report.players !== players.length)
        throw new Error('Generátor nepotvrdil správnou náhradu SQLite.');
      py.globals.set('_st_expected_uuid',previous.localUuid);
      py.globals.set('_st_expected_players',players.length);
      py.globals.set('_st_expected_groups',groupNames.length);
      py.globals.set('_st_expected_group_map',JSON.stringify(groups));
      py.globals.set('_st_old_created',before.created);
      py.globals.set('_st_old_source_created',before.source_created);
      try {await py.runPythonAsync(validateReplacement);}
      finally {for(const key of ['_st_expected_uuid','_st_expected_players','_st_expected_groups','_st_expected_group_map','_st_old_created','_st_old_source_created'])py.globals.delete(key);}
      const nextBytes=py.FS.readFile('/tmp/new_offline.sqlite').slice().buffer;
      const next={...previous,bytes:nextBytes,byteLength:nextBytes.byteLength,
        savedAt:new Date(Date.now()+1).toISOString()};
      if (next.savedAt === previous.savedAt) next.savedAt=new Date(Date.now()+1000).toISOString();
      log.textContent='Bezpečně ukládám novou SQLite…';
      await replaceLocalTournamentStructureCopy(previous,next);
      log.textContent='✅ SQLite bezpečně uložena. Obnovuji zobrazení turnaje…';
      try {
        await readAndDisplay(nextBytes);
        await updateSavedLabel();
        log.textContent='✅ Nastavení uloženo. Otevírám základní skupiny.';
        // PWA_STAGE4_FINAL_UX_RETURN_V1 – only after a confirmed IDB write AND refresh.
        window.dispatchEvent(new Event('offline:tournament-settings-saved'));
      } catch (renderError) {
        console.error('[PWA SETTINGS REFRESH]',renderError);
        log.textContent='✅ SQLite je uložena, ale zobrazení se nepodařilo obnovit. Zkus znovu načíst stránku; změny nemaž.';
      }
    } catch (error) {
      console.error('[PWA SETTINGS SAVE]',error);
      log.textContent='❌ '+(error.message||String(error));
    } finally {editingNow=false;create.disabled=false;create.textContent=oldLabel;}
  }
  create.addEventListener('click',()=>{if(window.offlineTournamentEditPreview)void saveExistingTournament();});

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
