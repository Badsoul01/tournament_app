"use strict";
/* Offline preparation only. Doesn't touch SQLite, the match engine or results sync.
 * Random seeding mirrors SetupWizard.auto_seed_players(seed_mode="reset_existing",
 * seed_criterion="random"): one player into each empty group, shuffle the rest,
 * then always fill the least-populated group, in A..H tie order.
 */
(() => {
  const $ = id => document.getElementById(id);
  const source = $("newTournamentPlayers");
  if (!source || !$("offlineGroupDraft")) return;
  const logic = window.OfflineGroupDraftLogic;
  if (!logic) throw new Error("Chybí offline_group_draft_logic.js");
  const {key} = logic;
  const names = () => logic.names(source.value);
  const letters = () => logic.letters($("newTournamentGroups").value);
  let groups = {}, selected = null;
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
  function playerButton(name) {
    const b=document.createElement("button");
    b.type="button";
    b.className="offline-draft-player";
    b.textContent=name;
    b.setAttribute("aria-pressed",String(selected!==null && key(selected)===key(name)));
    b.addEventListener("click",()=>{selected=(selected && key(selected)===key(name))?null:name;render();});
    return b;
  }
  function move(target) {
    if (!selected) { message("Nejprve označ hráče."); return; }
    const val=selected;
    if (target && groups[target].length>=8 && !groups[target].some(n=>key(n)===key(val))) {
      message(`Skupina ${target} už má 8 hráčů.`);render();return;
    }
    for (const l of Object.keys(groups)) groups[l]=groups[l].filter(n=>key(n)!==key(val));
    if (target) groups[target].push(val);
    selected=null;
    render();
    message(`${val} → ${target ? "skupina " + target : "nezařazení hráči"}.`);
  }
  function render() {
    reconcile();
    const pool=$("draftUnassigned");pool.replaceChildren();
    const free=unassigned();
    for (const name of free)pool.append(playerButton(name));
    if (!free.length) { const label=document.createElement("span");label.textContent="Žádní nezařazení hráči.";pool.append(label); }
    $("draftUnassignedCount").textContent=`(${free.length})`;
    const dest=$("draftGroups");dest.replaceChildren();
    for (const l of letters()) {
      const card=document.createElement("section");card.className="offline-draft-group";
      const title=document.createElement("button");title.type="button";title.className="offline-draft-group-target";
      title.textContent=`Skupina ${l} (${groups[l].length})`;
      title.title=`Přesunout označeného hráče do skupiny ${l}`;
      title.addEventListener("click",()=>move(l));
      const members=document.createElement("div");members.className="offline-draft-player-list";
      for (const p of groups[l])members.append(playerButton(p));
      if (!groups[l].length) {const label=document.createElement("span");label.textContent="Prázdná skupina";members.append(label);}
      card.append(title,members);dest.append(card);
    }
    $("draftSelection").textContent=selected?`Označený hráč: ${selected}. Klepni na skupinu, „Nezařazení“, nebo na koš.`:"Klepni na jméno hráče, potom na cílovou skupinu.";
    $("draftRemovePlayer").disabled=!selected;
    $("draftReturnPlayer").disabled=!selected;
  }
  function autoSeed(){
    reconcile();
    try {
      groups=logic.autoSeed(current(),letters());
      selected=null;render();message("Skupiny rozlosovány. Nyní je můžeš ručně upravit; turnaj zatím nebyl vytvořen.");
    } catch (err) { message(err.message); }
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
    return logic.forCreation(current(), letters(), groups, Number($("newTournamentAdvance").value));
  }
  const toolbar=$("draftRemovePlayer");
  const back=document.createElement("button");back.type="button";back.id="draftReturnPlayer";back.textContent="↩ Nezařazení";back.disabled=true;
  back.addEventListener("click",()=>move(null));toolbar.before(back);
  $("draftAutoSeed").addEventListener("click",autoSeed);
  $("draftClearGroups").addEventListener("click",()=>{reconcile();groups=Object.fromEntries(letters().map(l=>[l,[]]));selected=null;render();message("Všichni hráči vráceni mezi nezařazené.");});
  $("draftRemovePlayer").addEventListener("click",removeSelected);
  source.addEventListener("input",render);
  $("newTournamentGroups").addEventListener("change",render);
  $("newTournamentAdvance").addEventListener("change",render);
  // The create handler reads this only when the user explicitly clicks Create.
  window.offlineGroupDraft={getGroupsForCreation};
  render();
})();
