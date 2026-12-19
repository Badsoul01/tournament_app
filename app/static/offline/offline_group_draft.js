"use strict";
/* Offline preparation only. Doesn't touch SQLite, the match engine or results sync.
 * Random seeding mirrors SetupWizard.auto_seed_players(seed_mode="reset_existing",
 * seed_criterion="random"): one player into each empty group, shuffle the rest,
 * then always fill the least-populated group, in A..H tie order.
 */
(() => {
  const $ = id => document.getElementById(id);
  // Hidden textarea is the single source of truth shared with catalog and creation.
  const source = $("newTournamentPlayers");
  const entry = $("draftPlayerInput");
  if (!source || !$("offlineGroupDraft")) return;
  const logic = window.OfflineGroupDraftLogic;
  if (!logic) throw new Error("Chybí offline_group_draft_logic.js");
  const {key} = logic;
  const names = () => logic.names(source.value);
  const letters = () => logic.letters($("newTournamentGroups").value);
  const capacity = () => letters().length === 1 ? 16 : 8;
  let groups = {}, selected = null;
  const SEEDING = window.OfflinePlayerCatalogData;
  let seedingSnapshot = null;
  let seedingUpdating = false;
  const seedCriterion = () => document.querySelector('input[name="offlineSeedCriterion"]:checked')?.value || "random";
  const seedStatus = text => { if ($("offlineSeedStatus")) $("offlineSeedStatus").textContent = text; };
  function setSnapshot(data) {
    seedingSnapshot = SEEDING.validateSeedingData(data);
    const date = new Date(data.updated_at).toLocaleString("cs-CZ");
    const last = data.last_tournament.tournament;
    seedStatus(`Žebříčky uloženy: ${date} · poslední turnaj: ${last ? last.name : "není dostupný"}${seedingUpdating ? " · aktualizuji…" : ""}`);
  }
  async function initializeSeeding() {
    if (!SEEDING) {seedStatus("Úložiště žebříčku není dostupné.");return;}
    try {
      const cached=await SEEDING.readSeedingCache();
      if (cached) setSnapshot(cached);
      else seedStatus("Žebříčky nejsou zatím uložené.");
    } catch (err) {seedStatus(`Nepodařilo se načíst žebříčky: ${err.message}`);}
    if (navigator.onLine) void refreshSeeding();
  }
  async function refreshSeeding() {
    if (seedingUpdating || !SEEDING) return;
    seedingUpdating=true;
    seedStatus(seedingSnapshot ? "Aktualizuji žebříčky… uložená data zůstávají dostupná." : "Stahuji žebříčky…");
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),5000);
    try {
      const data=await SEEDING.fetchSeedingData(controller.signal);
      await SEEDING.writeSeedingCache(data);
      setSnapshot(data);
    } catch(err) {
      seedStatus(`${seedingSnapshot ? "Používám poslední uložené pořadí." : "Žebříčky zatím nejsou dostupné."} ${err.name==="AbortError" ? "Server neodpovídá." : err.message}`);
    } finally {clearTimeout(timeout);seedingUpdating=false;}
  }
  let groupCount = 0;
  const current = () => names();
  const allAssigned = () => Object.values(groups).flat();
  const unassigned = () => current().filter(n=>!new Set(allAssigned().map(key)).has(key(n)));
  const message = text => { $("draftStatus").textContent=text; };
  // Keep assignments if catalog adds players; removing a name never creates a phantom assignment.
  function reconcile() {
    const ls = letters();
    const reconciled = logic.reconcile(current(), ls, groups, selected);
    selected = reconciled.selected;
    if (groupCount !== ls.length) {
      groupCount=ls.length;
      message(`Počet skupin: ${groupCount}. Hráči z odebraných skupin jsou nyní nezařazení.`);
    }
    groups=reconciled.groups;
  }
  // PWA_STAGE4_FINAL_UX_SWAP_V1
  // Select a player, then click another to exchange their draft positions.
  // Clicking a group header still performs the existing one-way move.
  function playerGroup(name) {
    return Object.keys(groups).find(letter => groups[letter].some(p => key(p) === key(name))) ?? null;
  }
  function selectOrSwapPlayer(name) {
    if (!selected) {
      selected = name;
      render();
      return;
    }
    if (key(selected) === key(name)) {
      selected = null;
      render();
      return;
    }
    const first = selected;
    const groupA = playerGroup(first);
    const groupB = playerGroup(name);
    if (groupA === groupB) {
      // Same group (or two unassigned players): switch selection, don't reorder.
      selected = name;
      render();
      return;
    }
    // One of the players can also be unassigned. Exchange membership without
    // increasing group sizes, preserving each group's capacity.
    if (groupA !== null) {
      const index = groups[groupA].findIndex(p => key(p) === key(first));
      if (index < 0) { selected = null; render(); return; }
      if (groupB === null) groups[groupA].splice(index, 1);
      else groups[groupA][index] = name;
    }
    if (groupB !== null) {
      const index = groups[groupB].findIndex(p => key(p) === key(name));
      if (index < 0) { selected = null; render(); return; }
      if (groupA === null) groups[groupB].splice(index, 1);
      else groups[groupB][index] = first;
    }
    // Place the originally unassigned player into the freed group position.
    if (groupA === null && groupB !== null) groups[groupB].push(first);
    if (groupB === null && groupA !== null) groups[groupA].push(name);
    selected = null;
    render();
    message(`Prohozeni hráči: ${first} ↔ ${name}.`);
  }
  function playerButton(name) {
    const b=document.createElement("button");
    b.type="button";
    b.className="offline-draft-player";
    b.textContent=name;
    b.setAttribute("aria-pressed",String(selected!==null && key(selected)===key(name)));
    b.addEventListener("click",()=>selectOrSwapPlayer(name));
    return b;
  }
  function move(target) {
    if (!selected) { message("Nejprve označ hráče."); return; }
    const val=selected;
    if (target && groups[target].length>=capacity() && !groups[target].some(n=>key(n)===key(val))) {
      message(`Skupina ${target} už má ${capacity()} hráčů.`);render();return;
    }
    for (const l of Object.keys(groups)) groups[l]=groups[l].filter(n=>key(n)!==key(val));
    if (target) groups[target].push(val);
    selected=null;
    render();
    message(`${val} → ${target ? "skupina " + target : "nezařazení hráči"}.`);
  }
  function updateSingleGroupSettings() {
    const single=letters().length===1;
    const selected=single ? Number($("newSingleGroupPlayoffCount").value) : Number($("newTournamentAdvance").value);
    $("singleGroupAdvanceRow").hidden=!single;
    $("multiGroupAdvanceRow").hidden=single;
    const noPlayoff=single && selected===0;
    $("newGroupEliminationRow").hidden=noPlayoff;
    $("offlinePlayoffRules").hidden=noPlayoff;
    if(noPlayoff) $("newGroupElimination").value="KO";
  }
  function render() {
    reconcile();
    updateSingleGroupSettings();
    const pool=$("draftUnassigned");pool.replaceChildren();
    const free=unassigned();
    for (const name of free)pool.append(playerButton(name));
    if (!free.length) { const label=document.createElement("span");label.textContent="Žádní nezařazení hráči.";pool.append(label); }
    $("draftUnassignedCount").textContent=`(${free.length})`;
    $("draftTotalCount").textContent=String(current().length);
    $("draftTopUnassignedCount").textContent=String(free.length);
    const groupLabel=`${letters().length} / 8`;
    $("draftTopGroupCount").textContent=groupLabel;
    $("draftGroupCount").textContent=groupLabel;
    $("draftGroupMinus").disabled=letters().length===0;
    $("draftGroupPlus").disabled=letters().length>=8;
    const dest=$("draftGroups");dest.replaceChildren();
    for (const l of letters()) {
      const card=document.createElement("section");card.className="offline-draft-group";
      const title=document.createElement("button");title.type="button";title.className="offline-draft-group-target";
      title.textContent=`Skupina ${l} (${groups[l].length} / ${capacity()})`;
      title.title=`Přesunout označeného hráče do skupiny ${l}`;
      title.addEventListener("click",()=>move(l));
      const members=document.createElement("div");members.className="offline-draft-player-list";
      for (const p of groups[l])members.append(playerButton(p));
      if (!groups[l].length) {const label=document.createElement("span");label.textContent="Prázdná skupina";members.append(label);}
      card.append(title,members);dest.append(card);
    }
    const isAssigned=!!selected && Object.values(groups).some(members=>members.some(n=>key(n)===key(selected)));
    $("draftSelection").textContent=selected
      ? `Označený hráč: ${selected}. Klepni na jiného hráče pro výměnu, na cílovou skupinu pro přesun${isAssigned ? ' nebo na „Nezařazení“' : ''}.`
      : "Klepni na hráče a potom na jiného hráče pro výměnu, nebo na název skupiny pro přesun.";
    $("draftRemovePlayer").disabled=!selected;
    $("draftRenamePlayer").disabled=!selected;
    $("draftRemovePlayer").hidden=!selected;
    $("draftRenamePlayer").hidden=!selected;
    $("draftReturnPlayer").hidden=!isAssigned;
    $("draftReturnPlayer").disabled=!isAssigned;
  }
  function autoSeed(){
    reconcile();
    try {
      const mode=document.querySelector('input[name="offlineSeedMode"]:checked')?.value || "reset_existing";
      if (mode !== "auto_groups" && !letters().length) {
        message("Nejdřív přidej skupiny tlačítkem +.");
        return;
      }
      // With exactly one existing group there is no seeding decision to make:
      // everyone belongs to A. Skip ranking checks even if the selected
      // last-tournament/global ranking is unavailable or empty.
      // auto_groups deliberately retains its original group-creation logic.
      if (mode !== "auto_groups" && letters().length === 1) {
        const people = current();
        if (people.length > 16) {
          throw new Error("Do jedné skupiny lze přiřadit nejvýše 16 hráčů.");
        }
        if (mode === "fill_existing") {
          const count = unassigned().length;
          // Reconciled groups keep existing placements, and missing players
          // are appended without shuffling or dropping anyone.
          groups = {A: [...groups.A, ...unassigned()]};
          selected = null;
          render();
          message(count ? `Doplněno ${count} hráčů do skupiny A.` : "Všichni hráči už jsou ve skupině A.");
        } else {
          groups = {A: people.slice()};
          selected = null;
          render();
          message(`Všech ${people.length} hráčů přiřazeno do skupiny A.`);
        }
        return;
      }
      const criterion = seedCriterion();
      let ranking = null;
      if (criterion !== "random") {
        if (!seedingSnapshot) throw new Error("Nejdřív aktualizuj žebříčky online. Bez uložených dat nelze tento režim použít.");
        if (criterion === "last_tournament" && !seedingSnapshot.last_tournament.tournament)
          throw new Error("Žádný dokončený turnaj pro nasazení není dostupný.");
        ranking = seedingSnapshot[criterion]?.ranking;
        if (!ranking || !Object.keys(ranking).length)
          throw new Error("Zvolený žebříček zatím neobsahuje žádné pořadí.");
      }
      if(mode === "auto_groups") {
        // Same group-count rule as SetupWizard.auto_seed_players(auto_groups).
        // First calculate and validate, then commit both group count and assignments.
        const count=logic.autoGroupCount(current().length);
        const nextLetters=logic.letters(count);
        const nextGroups=ranking ? logic.seedByRanking(current(),nextLetters,ranking) : logic.autoSeed(current(),nextLetters);
        $("newTournamentGroups").value=String(count);
        groups=nextGroups;
        selected=null;
        render();
        message(`Automaticky vytvořeno ${count} skupin a rozlosováno ${current().length} hráčů.`);
      } else if(mode === "fill_existing") {
        const count=unassigned().length;
        groups=ranking ? logic.seedByRanking(current(),letters(),ranking,groups) : logic.fillUnassigned(current(),letters(),groups);
        selected=null;render();message(count ? `Doplněno ${count} nezařazených hráčů. Existující skupiny zůstaly zachované.` : "Žádní nezařazení hráči k doplnění.");
      } else {
        groups=ranking ? logic.seedByRanking(current(),letters(),ranking) : logic.autoSeed(current(),letters());
        selected=null;render();message("Skupiny přelosovány. Nyní je můžeš ručně upravit; turnaj zatím nebyl vytvořen.");
      }
    } catch (err) { message(err.message); }
  }
  function renameSelected() {
    if (!selected) return;
    const old = selected;
    const value = prompt(`Nové jméno hráče „${old}“:`, old);
    if (value === null) return;
    const next = logic.clean(value);
    if (!next) { message("Jméno hráče nesmí být prázdné."); return; }
    if (current().some(n => key(n)===key(next) && key(n)!==key(old))) {
      message(`Hráč „${next}“ už je v turnaji.`);return;
    }
    source.value=current().map(n=>key(n)===key(old)?next:n).join("\n");
    for (const l of Object.keys(groups)) groups[l]=groups[l].map(n=>key(n)===key(old)?next:n);
    selected=next;
    source.dispatchEvent(new Event("input", {bubbles:true}));
    render();message(`Hráč „${old}“ přejmenován na „${next}“.`);
  }
  function addManualPlayers() {
    const incoming=logic.names(entry.value);
    if (!incoming.length) return;
    const existing=current();
    const seen=new Set(existing.map(key));
    let added=0;
    for (const player of incoming) {
      if (seen.has(key(player))) continue;
      existing.push(player);seen.add(key(player));added++;
    }
    if (added) {
      source.value=existing.join("\n");
      source.dispatchEvent(new Event("input",{bubbles:true}));
      source.dispatchEvent(new Event("change",{bubbles:true}));
    }
    entry.value="";
    render();
    message(added ? `Přidáno ${added} hráčů mezi nezařazené.` : "Všichni zadaní hráči už v turnaji jsou.");
  }
  function changeGroupCount(delta) {
    const el=$("newTournamentGroups");
    const next=Number(el.value)+delta;
    if(next<0||next>8)return;
    el.value=String(next);
    el.dispatchEvent(new Event("change",{bubbles:true}));
  }
  function removeSelected(){
    if(!selected)return;
    const val=selected;
    if(!confirm(`Opravdu odstranit hráče „${val}“ z připravovaného turnaje?`))return;
    source.value=current().filter(n=>key(n)!==key(val)).join("\n");
    selected=null;
    source.dispatchEvent(new Event("input",{bubbles:true}));
    render();message(`Hráč ${val} byl odstraněn. Z katalogu minulých turnajů se nemaže.`);
  }
  function getGroupsForCreation(){
    reconcile();
    const advance=letters().length===1 ? Number($("newSingleGroupPlayoffCount").value) : Number($("newTournamentAdvance").value);
    return logic.forCreation(current(), letters(), groups, advance);
  }
  const toolbar=$("draftRemovePlayer");
  const back=document.createElement("button");back.type="button";back.id="draftReturnPlayer";back.textContent="↩ Nezařazení";back.disabled=true;
  back.hidden=true;
  back.addEventListener("click",()=>move(null));toolbar.before(back);
  $("liveSeedShortcut").addEventListener("click",autoSeed);
  $("offlineSeedRefresh")?.addEventListener("click",()=>void refreshSeeding());
  $("draftClearGroups").addEventListener("click",()=>{reconcile();groups=Object.fromEntries(letters().map(l=>[l,[]]));selected=null;render();message("Všichni hráči vráceni mezi nezařazené.");});
  $("draftRemovePlayer").addEventListener("click",removeSelected);
  $("draftRenamePlayer").addEventListener("click",renameSelected);
  $("draftAddPlayer").addEventListener("click",addManualPlayers);
  entry.addEventListener("keydown",event=>{
    if(event.key==="Enter") {event.preventDefault();addManualPlayers();}
  });
  $("draftGroupPlus").addEventListener("click",()=>changeGroupCount(1));
  $("draftGroupMinus").addEventListener("click",()=>changeGroupCount(-1));
  source.addEventListener("input",render);
  $("newTournamentGroups").addEventListener("change",render);
  $("newTournamentAdvance").addEventListener("change",render);
  $("newSingleGroupPlayoffCount").addEventListener("change",render);
  // The create handler reads this only when the user explicitly clicks Create.
  // Read-only preparation stage for editing: prefill the existing group editor.
  // No SQLite, IDB or queue writes. Saving a reconfigured tournament is NOT implemented here.
  function loadExistingGroups(groupMap) {
    if (!groupMap || typeof groupMap !== "object" || Array.isArray(groupMap)) {
      throw new Error("Nastavení skupin není platné.");
    }
    const entries = Object.entries(groupMap);
    if (entries.length < 1 || entries.length > 8 ||
        entries.some(([letter, members], index) => letter !== String.fromCharCode(65 + index) ||
          !Array.isArray(members) || members.some(n => typeof n !== "string" || !n.trim()))) {
      throw new Error("Skupiny turnaje nelze bezpečně načíst do formuláře.");
    }
    const all = entries.flatMap(([, members]) => members);
    if (new Set(all.map(key)).size !== all.length ||
        entries.some(([,members]) => members.length > (entries.length === 1 ? 16 : 8))) {
      throw new Error("Ve skupinách jsou duplicity nebo je překročena kapacita.");
    }
    $("newTournamentGroups").value = String(entries.length);
    source.value = all.join("\n");
    groups = Object.fromEntries(entries.map(([letter, members]) => [letter, [...members]]));
    selected = null;
    source.dispatchEvent(new Event("input", {bubbles:true}));
    render();
    message("Načteno původní rozdělení hráčů (zatím pouze náhled, bez ukládání).");
  }
  window.offlineGroupDraft={getGroupsForCreation,loadExistingGroups};
  render();
  void initializeSeeding(); // cache-first; background network never blocks startup
})();
