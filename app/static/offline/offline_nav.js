"use strict";
/* Offline navigation: presentation only. Never writes SQLite, IDB, or sync queue. */
(() => {
  const base = "/offline/";
  const pages = [["", "Nový turnaj"], ["settings", "⚙ Nastavení"], ["groups", "Základní skupiny"],
    ["playoff", "Playoff"], ["consolation", "Útěcha"], ["results", "Výsledky"]];
  const known = new Set(pages.map(([slug]) => slug));
  const $ = id => document.getElementById(id);
  const style = document.createElement("style");
  style.textContent = `
    [hidden] { display:none !important; }
    .offline-nav { display:flex; justify-content:center; align-items:center; flex-wrap:wrap;
      gap:.4rem; padding:.65rem; margin:.8rem 0 1rem; background:rgba(10,20,34,.35);
      border-bottom:1px solid #31455e; }
    .offline-nav a { color:#cbd8e9; padding:.4rem .65rem; text-decoration:none; }
    .offline-nav a:hover, .offline-nav a:focus-visible { text-decoration:underline; }
    .offline-nav a[aria-current="page"] { font-weight:bold; text-decoration:underline; }
    .offline-nav-note { color:#9bacc4; text-align:center; font-size:.88rem; margin:.2rem 0 .8rem; }
    .offline-start-intro { display:none !important; }
    .offline-home-status { text-align:center; }
    .offline-nav-settings { position:relative; margin-left:.3rem; }
    .offline-settings-trigger { color:#cbd8e9; background:transparent; border:0;
      padding:.35rem .65rem; cursor:pointer; font:inherit; font-size:1.35rem;
      line-height:1.2; border-radius:.4rem; }
    .offline-settings-trigger:hover, .offline-settings-trigger:focus-visible,
    .offline-settings-trigger[aria-expanded="true"] { background:rgba(210,225,245,.14); }
    .offline-settings-menu { position:absolute; z-index:100; top:calc(100% + .35rem);
      right:0; width:max-content; min-width:13rem; padding:.35rem;
      border:1px solid #425875; border-radius:.55rem;
      background:#17263a; box-shadow:0 12px 26px #0008; }
    .offline-settings-menu button { display:block; width:100%; padding:.65rem .8rem;
      text-align:left; color:#e4ecf7; border:0; background:transparent;
      font:inherit; cursor:pointer; border-radius:.3rem; }
    .offline-settings-menu button:hover:not(:disabled),
    .offline-settings-menu button:focus-visible:not(:disabled) { background:#314662; }
    .offline-settings-menu button:disabled { opacity:.5; cursor:not-allowed; }
    .offline-settings-menu .offline-settings-delete { color:#ffb5b5; }
    .offline-settings-menu .offline-settings-delete:disabled { color:#c5a5a5; }
  `;
  document.head.append(style);
  const nav = document.createElement("nav");
  nav.className = "offline-nav";
  nav.hidden = true;
  nav.setAttribute("aria-label", "Navigace offline turnajem");
  for (const [slug, title] of pages) {
    const a = document.createElement("a");
    a.href = base + slug;
    a.textContent = title;
    a.dataset.offlinePage = slug;
    if (slug === "settings") continue;
    nav.append(a);
  }
  // Gear menu is a navigation control, not a settings page link.
  const settingsWrap = document.createElement("div");
  settingsWrap.className = "offline-nav-settings";
  const settingsTrigger = document.createElement("button");
  settingsTrigger.type = "button";
  settingsTrigger.className = "offline-settings-trigger";
  settingsTrigger.textContent = "⚙";
  settingsTrigger.title = "Nastavení turnaje";
  settingsTrigger.setAttribute("aria-label", "Nastavení turnaje");
  settingsTrigger.setAttribute("aria-haspopup", "true");
  settingsTrigger.setAttribute("aria-expanded", "false");
  const settingsMenu = document.createElement("div");
  settingsMenu.className = "offline-settings-menu";
  settingsMenu.id = "offlineSettingsMenu";
  settingsMenu.hidden = true;
  settingsTrigger.setAttribute("aria-controls", settingsMenu.id);
  const editMenuButton = document.createElement("button");
  editMenuButton.type = "button";
  editMenuButton.textContent = "✏️ Upravit turnaj";
  const deleteMenuButton = document.createElement("button");
  deleteMenuButton.type = "button";
  deleteMenuButton.className = "offline-settings-delete";
  deleteMenuButton.textContent = "🗑️ Smazat turnaj";
  deleteMenuButton.title = "Nevratně odstranit místní turnaj a jeho výsledky";
  settingsMenu.append(editMenuButton, deleteMenuButton);
  settingsWrap.append(settingsTrigger, settingsMenu);
  nav.append(settingsWrap);
  function closeSettingsMenu() {
    settingsMenu.hidden = true;
    settingsTrigger.setAttribute("aria-expanded", "false");
  }
  settingsTrigger.addEventListener("click", () => {
    if (!hasTournament) return;
    settingsMenu.hidden = !settingsMenu.hidden;
    settingsTrigger.setAttribute("aria-expanded", String(!settingsMenu.hidden));
  });
  editMenuButton.addEventListener("click", () => {
    closeSettingsMenu();
    openEditOptions();
  });
  let deletingTournament = false;
  deleteMenuButton.addEventListener('click', async () => {
    closeSettingsMenu();
    if (deletingTournament || !hasTournament || !latestData) return;
    deletingTournament = true;
    deleteMenuButton.disabled = true;
    try {
      const copy = await getCopy();
      if (!copy || copy.sourceKind !== 'local' || !copy.localUuid) {
        throw new Error('Smazání je dostupné pouze pro lokálně vytvořený turnaj.');
      }
      const name = latestData.tournaments?.[0]?.name || 'Bez názvu';
      if (!window.confirm(`Opravdu smazat turnaj „${name}“?\n\n` +
          'Turnaj, jeho rozlosování a všechny dosud neodeslané výsledky budou trvale odstraněny z tohoto zařízení.\n' +
          'Nesynchronizovaná data se na server nedostanou.\n\n' +
          'Tuto akci nelze vrátit.')) return;
      await deleteLocalTournamentWithQueue(copy);
      // IDB transaction is complete. A display error must never imply rollback.
      if (output) output.replaceChildren();
      window.dispatchEvent(new Event('offline:tournament-removed'));
      try { await updateSavedLabel(); }
      catch (refreshError) { console.warn('Turnaj smazán, aktualizace stavu selhala:', refreshError); }
      const status = $('status');
      if (status) status.textContent = '✅ Lokální turnaj byl smazán. Serverová data se nezměnila.';
    } catch (error) {
      console.error('Smazání lokálního turnaje:', error);
      window.alert(`Turnaj nebyl smazán: ${error.message || error}`);
    } finally {
      deletingTournament = false;
      deleteMenuButton.disabled = false;
    }
  });
  document.addEventListener("pointerdown", (event) => {
    if (!settingsWrap.contains(event.target)) closeSettingsMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !settingsMenu.hidden) {
      closeSettingsMenu();
      settingsTrigger.focus();
    }
  });
  const h1 = document.querySelector("h1");
  if (h1) h1.insertAdjacentElement("afterend", nav);
  const notice = document.createElement("p");
  notice.className = "offline-nav-note";
  notice.hidden = true;
  nav.insertAdjacentElement("afterend", notice);
  // Hide verbose introductory text, but retain it in the DOM for accessibility/rollback.
  const longIntro = nav.nextElementSibling === notice ? notice.nextElementSibling : null;
  if (longIntro?.tagName === "P") longIntro.classList.add("offline-start-intro");

  const workspace = $("offlineWorkspace");
  const creator = $("newTournamentPanel");
  const staging = $("stageSyncSection");
  const matchForm = $("matchSelect")?.closest("section");
  const finish = $("finishLocalSection");
  const output = $("output");
  let hasTournament = false;
  let latestData = null;
  let activeUuid = null;
  let autoOpenedOnce = false;
  let finishOwnHidden = finish ? finish.hidden : true;
  let syncFinishVisibility = false;
  let editorIdentity = null;
  const previewNotice = $("offlineEditPreviewWarning");
  const setupHeading = $("offlineSetupHeading");
  const createButton = $("createOfflineTournament");
  const createLabel = createButton?.textContent;
  const createStatus = $("createOfflineStatus");

  function hasRealResult(data) {
    // BYE can have is_finished=true without a match result. Only a genuinely
    // recorded result locks the structure; guard both match result rows and
    // completed matches with two real players (e.g. zero-set/forfeit results).
    return Boolean(data?.match_results?.length || data?.matches?.some(m =>
      m.is_finished && m.player_a_id != null && m.player_b_id != null));
  }
  function resetEditor() {
    editorIdentity = null;
    window.offlineTournamentEditPreview = false;
    if (previewNotice) previewNotice.hidden = true;
    if (setupHeading) setupHeading.textContent = "Nový offline turnaj";
    if (createButton) { createButton.disabled = false; createButton.textContent = createLabel; }
  }
  function showEditor(data) {
    const tournament = data?.tournaments?.[0];
    if (!tournament || !Array.isArray(data.groups) || !Array.isArray(data.players)) return false;
    if (!window.offlineGroupDraft?.loadExistingGroups) {
      console.warn("Není dostupné načtení existujících skupin.");
      return false;
    }
    const groups = data.groups.filter(g => !g.is_consolation)
      .sort((a,b) => a.name.localeCompare(b.name, "cs"));
    const groupMap = Object.fromEntries(groups.map(g => [
      g.name.replace(/^Skupina /, "").trim(),
      data.players.filter(p => p.group_id === g.id).map(p => p.name)
    ]));
    const single = groups.length === 1;
    const selectValue = (id, value) => {
      const el = $(id);
      if (el && [...el.options].some(o => o.value === String(value))) el.value = String(value);
    };
    $("newTournamentName").value = tournament.name || "";
    $("newTournamentDate").value = String(tournament.date || "").slice(0, 10);
    $("newTournamentLocation").value = tournament.location || "";
    selectValue("newGroupFormat", tournament.group_match_format);
    selectValue("newPlayoffFormat", tournament.playoff_match_format);
    selectValue("newGroupElimination", tournament.group_elimination_action);
    selectValue("newPlayoffElimination", tournament.playoff_elimination_action);
    selectValue("newTournamentAdvance", single ? 2 : tournament.advance_per_group);
    selectValue("newSingleGroupPlayoffCount", single ? (tournament.advance_per_group ?? 0) : 0);
    window.offlineGroupDraft.loadExistingGroups(groupMap);
    window.offlineTournamentEditPreview = true;
    if (setupHeading) setupHeading.textContent = "Nastavení existujícího turnaje";
    if (previewNotice) previewNotice.hidden = false;
    if (createButton) {
      createButton.disabled = false;
      createButton.textContent = "Uložit změny turnaje";
    }
    if (createStatus) createStatus.textContent = "Změny se uloží až po stisknutí tlačítka Uložit změny turnaje.";
    return true;
  }

  function page() {
    const slug = location.pathname.startsWith(base)
      ? location.pathname.slice(base.length).replace(/\/$/, "") : "";
    return known.has(slug) ? slug : "";
  }
  function route(slug, replace = false) {
    const method = replace ? "replaceState" : "pushState";
    history[method]({}, "", base + slug);
    update();
  }
  function classify(section) {
    const name = section.querySelector("h2")?.textContent?.trim() || "";
    if (name.startsWith("Turnaj ")) return "intro";
    if (name.startsWith("Postup ze skupin")) return "groups";
    if (name.startsWith("Skupina ")) return "groups";
    if (/útěcha|útěše/i.test(name)) return "consolation";
    if (/playoff|pavouk/i.test(name)) return "playoff";
    return "results";
  }
  function hasConsolation(data) {
    return Boolean(data?.brackets?.some(b => b.is_consolation) ||
      data?.groups?.some(g => g.is_consolation));
  }

  function hasMainPlayoff(data) {
    return Boolean(
        data?.brackets?.some(b => !b.is_consolation)
    );
  }

  function nextPhase(data) {
    if (!data) return "groups";
    const matches = data.matches || [];
    const groups = (data.groups || []).filter(g => !g.is_consolation);
    if (matches.some(m => m.group_id != null && groups.some(g => g.id === m.group_id) && !m.is_finished)) return "groups";
    const brackets = data.brackets || [];
    const mainIds = new Set(brackets.filter(b => !b.is_consolation).map(b => b.id));
    const extraIds = new Set(brackets.filter(b => b.is_consolation).map(b => b.id));
    if (matches.some(m => mainIds.has(m.bracket_id) && !m.is_finished)) return "playoff";
    if (matches.some(m => extraIds.has(m.bracket_id) && !m.is_finished)) return "consolation";
    return "results";
  }
  function update() {
    const current = page();
    nav.hidden = !hasTournament;
    notice.hidden = !hasTournament;
    if (!hasTournament) closeSettingsMenu();
    for (const link of nav.querySelectorAll("a")) {
      const slug = link.dataset.offlinePage;
      link.hidden = !hasTournament || (slug === "playoff" && latestData && !hasMainPlayoff(latestData))
        || (slug === "consolation" && latestData && !hasConsolation(latestData));
      if (slug === current) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    if (
        hasTournament && latestData &&
        (
            (current === "playoff" && !hasMainPlayoff(latestData)) ||
            (current === "consolation" && !hasConsolation(latestData))
        )
    ) {
        route(nextPhase(latestData), true);
        return;
    }

    if (hasTournament && current === "settings" &&
        (latestData?.source?.source_kind !== "local" || hasRealResult(latestData))) {
      route(nextPhase(latestData), true);
      return;
    }
    if (workspace) workspace.hidden = hasTournament && current !== "" && current !== "settings";
    if (creator) creator.hidden = hasTournament ? current !== "settings" : false;
    const canEdit = latestData?.source?.source_kind === "local";
    editMenuButton.disabled = !canEdit;
    deleteMenuButton.disabled = deletingTournament || !hasTournament || !canEdit;
    editMenuButton.title = canEdit ? "Otevřít dostupné možnosti úprav turnaje" :
      "Úpravy jsou dostupné pouze pro lokálně vytvořený turnaj";
    if (staging) staging.hidden = !hasTournament || current !== "results";
    if (matchForm) matchForm.hidden = !hasTournament || !["groups", "playoff", "consolation"].includes(current);
    if (finish) {
      syncFinishVisibility = true;
      finish.hidden = !(hasTournament && current === "results") || finishOwnHidden;
      syncFinishVisibility = false;
    }
    if (output) {
      // Keep the data in the DOM for other modules, but do not show debug/archive intro.
      output.hidden = !hasTournament || current === "";
      for (const section of output.querySelectorAll(":scope > section")) {
        const view = classify(section);
        section.hidden = !hasTournament || view === "intro" || view !== current;
      }
    }
    notice.textContent = "Výsledky se ukládají do tohoto zařízení. Na server se samy neodesílají.";
  }
  function openSettings() {
    if (!hasTournament || !latestData) return;
    if (hasRealResult(latestData)) {
      alert("Pravidla a rozlosování jsou uzamčené po prvním odehraném zápase. Opravy výsledků zůstávají dostupné.");
      return;
    }
    // Only local-origin tournaments may be edited later. For server-loaded
    // copies, never offer an editor that cannot safely save back to the source.
    if (latestData.source?.source_kind !== "local") {
      alert("Úpravy struktury zatím připravujeme pouze pro lokálně vytvořené turnaje.");
      return;
    }
    try {
      // Reuse the same stable identity as onData(). Tournament name is editable
      // and must never be used to identify the loaded draft.
      if (!activeUuid) return;
      if (editorIdentity !== activeUuid) {
        if (!showEditor(latestData)) return;
        editorIdentity = activeUuid;
      }
      route("settings");
    } catch (error) {
      console.error("Nastavení turnaje nelze načíst:", error);
      alert(`Nastavení nelze načíst: ${error.message}`);
    }
  }
  nav.addEventListener("click", event => {
    const a = event.target.closest("a[data-offline-page]");
    if (!a || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    if (!hasTournament) return;
    closeSettingsMenu();
    route(a.dataset.offlinePage);
  });
  addEventListener("popstate", () => { closeSettingsMenu(); update(); });
  if (output) new MutationObserver(update).observe(output, { childList: true });
  if (finish) new MutationObserver(() => {
    if (syncFinishVisibility) return;
    if (hasTournament && page() === "results") finishOwnHidden = finish.hidden;
    else if (!finish.hidden) {
      finishOwnHidden = false;
      update();
    }
  }).observe(finish, { attributes: true, attributeFilter: ["hidden"] });

  async function onData(event) {
    const data = event.detail?.data;
    if (!data) return;
    latestData = data;
    // Only activate after the SQLite copy was committed. During creation a
    // temporary readAndDisplay() happens before IndexedDB is written.
    try {
      const copy = await getCopy();
      if (!copy) return;
      hasTournament = true;
      const newIdentity = `${copy.sourceKind}:${copy.sourceId}:${copy.localUuid || ""}`;
      if (!autoOpenedOnce || activeUuid !== newIdentity) {
        resetEditor();
        activeUuid = newIdentity;
        autoOpenedOnce = true;
        if (page() === "") route(nextPhase(data), true);
      }
      if (page() === "settings" && editorIdentity === null &&
          data.source.source_kind === "local" && !hasRealResult(data)) {
        if (showEditor(data)) editorIdentity = newIdentity;
      }
      update();
    } catch (error) { console.warn("Navigace nemůže přečíst uložený turnaj:", error); }
  }
  // PWA_STAGE4A_GROUP_LOCK_INSPECTOR_V1
  // Read-only classification. No SQLite, IDB, sync queue, or match engine writes.
  const lockMenuButton = document.createElement('button');
  lockMenuButton.type = 'button';
  lockMenuButton.textContent = '🔒 Stav skupin';
  lockMenuButton.title = 'Etapa 4: zobrazit, které skupiny už mají výsledky';
  settingsMenu.insertBefore(lockMenuButton, deleteMenuButton);
  const lockDialog = document.createElement('dialog');
  lockDialog.className = 'offline-group-lock-dialog';
  lockDialog.setAttribute('aria-label', 'Stav skupin turnaje');
  lockDialog.style.cssText = 'max-width:min(94vw,35rem);max-height:85vh;overflow:auto;background:#17263a;color:#e4ecf7;border:1px solid #536e8e;border-radius:.65rem;padding:1.2rem;box-shadow:0 12px 40px #0009';
  const lockHeading = document.createElement('h2');
  lockHeading.textContent = 'Stav skupin – etapa 4';
  const lockDescription = document.createElement('p');
  lockDescription.textContent = 'Stav skupin: uzamčené skupiny nelze upravovat. Neodehrané skupiny lze upravovat přes volbu „Upravit neodehrané skupiny“. Automatické BYE samo o sobě skupinu neuzamyká.';
  // Group match format is tournament-wide, not a per-group field.
  const formatLockNote = document.createElement('p');
  formatLockNote.setAttribute('role', 'status');
  formatLockNote.style.cssText = 'padding:.55rem .7rem;border-left:3px solid #8197b3;background:rgba(255,255,255,.04)';
  const lockList = document.createElement('div');
  const lockClose = document.createElement('button');
  lockClose.type = 'button';
  lockClose.textContent = 'Zavřít';
  lockClose.addEventListener('click', () => lockDialog.close());
  lockDialog.append(lockHeading, lockDescription, formatLockNote, lockList, lockClose);
  document.body.append(lockDialog);

  function inspectGroupLocks(data) {
    if (!data || !Array.isArray(data.groups) || !Array.isArray(data.matches) ||
        !Array.isArray(data.players) || !Array.isArray(data.match_results)) {
      throw new Error('Údaje turnaje nejsou kompletní; nelze bezpečně určit zamčené skupiny.');
    }
    const mainGroups = data.groups.filter(g => !g.is_consolation);
    const resultIds = new Set(data.match_results.map(r => r.match_id));
    // Any playoff participation or group_seed assignment is a conservative lock:
    // the tournament engine may already have propagated a finished group's players.
    const playoffPlayerIds = new Set(data.matches.filter(m => m.bracket_id != null)
      .flatMap(m => [m.player_a_id, m.player_b_id]).filter(id => id != null));
    return mainGroups.map(g => {
      const players = data.players.filter(p => p.group_id === g.id);
      const groupMatches = data.matches.filter(m => m.group_id === g.id);
      const realResults = groupMatches.filter(m => resultIds.has(m.id) ||
        (m.is_finished && m.player_a_id != null && m.player_b_id != null)).length;
      const advanced = Boolean(g.is_finished || players.some(p =>
        p.group_seed || playoffPlayerIds.has(p.id)));
      // Do not call this definitely safe to edit until the SQLite editor exists.
      return {name:g.name, count:realResults, locked:realResults > 0 || advanced,
        cause:realResults > 0 ? `${realResults} odehraných zápasů` :
          advanced ? 'skupina dokončena / návaznost na playoff' :
          'bez výsledků – lze upravit'};
    });
  }
  lockMenuButton.addEventListener('click', () => {
    closeSettingsMenu();
    lockList.replaceChildren();
    formatLockNote.textContent = 'Kontroluji formát skupin…';
    try {
      if (latestData?.source?.source_kind !== 'local') {
        throw new Error('Přehled je určen pouze pro lokálně vytvořené turnaje.');
      }
      const rows = inspectGroupLocks(latestData);
      if (!rows.length) throw new Error('Turnaj neobsahuje základní skupiny.');
      const anyPlayedGroupMatch = rows.some(row => row.count > 0);
      formatLockNote.textContent = anyPlayedGroupMatch
        ? '🔒 Formát zápasů ve skupinách: UZAMČEN. Ve skupinách se už odehrál skutečný zápas; formát je společný pro celý turnaj a nesmí se měnit ani v dosud neodehraných skupinách.'
        : '🔓 Formát zápasů ve skupinách: zatím bez výsledků. Změnu povolí až budoucí editor při splnění všech bezpečnostních podmínek.';
      for (const info of rows) {
        const line = document.createElement('p');
        line.style.cssText = 'border-bottom:1px solid #425875;padding:.5rem 0';
        const strong = document.createElement('strong');
        strong.textContent = `${info.locked ? '🔒' : '🔓'} ${info.name}: `;
        line.append(strong, document.createTextNode(info.cause));
        lockList.append(line);
      }
    } catch (error) {
      const line = document.createElement('p');
      line.textContent = error.message || String(error);
      lockList.append(line);
    }
    if (!lockDialog.open) lockDialog.showModal();
  });


  // PWA_STAGE4B_METADATA_EDITOR_V1
  // Available after match results; modifies ONLY tournaments.name/date/location.
  const metadataMenuButton = document.createElement('button');
  metadataMenuButton.type = 'button';
  metadataMenuButton.textContent = '✏️ Upravit základní údaje';
  metadataMenuButton.title = 'Změnit název, datum a místo i během turnaje';
  settingsMenu.insertBefore(metadataMenuButton, editMenuButton);
  const metaDialog = document.createElement('dialog');
  metaDialog.setAttribute('aria-label', 'Upravit základní údaje turnaje');
  metaDialog.style.cssText = 'max-width:min(94vw,34rem);width:100%;background:#17263a;color:#e4ecf7;border:1px solid #536e8e;border-radius:.65rem;padding:1.2rem;box-shadow:0 12px 40px #0009';
  const metaTitle = document.createElement('h2');
  metaTitle.textContent = 'Upravit základní údaje';
  const metaDescription = document.createElement('p');
  metaDescription.textContent = 'Název, datum a místo lze změnit i během rozehraného turnaje. Skupiny, pravidla, výsledky a rozlosování zůstanou beze změny.';
  const metaForm = document.createElement('form');
  metaForm.noValidate = true;
  const makeMetaField = (labelText, type, maximum) => {
    const wrapper = document.createElement('label');
    wrapper.style.cssText = 'display:block;margin:.7rem 0';
    wrapper.textContent = labelText;
    const input = document.createElement('input');
    input.type = type;
    if (maximum) input.maxLength = maximum;
    input.required = type !== 'text' || labelText !== 'Místo konání';
    input.style.cssText = 'display:block;box-sizing:border-box;width:100%;padding:.55rem;margin-top:.25rem';
    wrapper.append(input);
    metaForm.append(wrapper);
    return input;
  };
  const metaName = makeMetaField('Název turnaje', 'text', 100);
  const metaDate = makeMetaField('Datum turnaje', 'date');
  const metaLocation = makeMetaField('Místo konání', 'text', 150);
  const metaMessage = document.createElement('p');
  metaMessage.setAttribute('role','status');
  const metaButtons = document.createElement('div');
  metaButtons.style.cssText = 'display:flex;flex-wrap:wrap;gap:.5rem';
  const metaSave = document.createElement('button');
  metaSave.type = 'submit'; metaSave.textContent = 'Uložit údaje';
  const metaCancel = document.createElement('button');
  metaCancel.type = 'button'; metaCancel.textContent = 'Zavřít';
  metaCancel.addEventListener('click', () => {if (!metaSave.disabled) metaDialog.close();});
  metaButtons.append(metaSave, metaCancel);
  metaForm.append(metaMessage, metaButtons);
  metaDialog.append(metaTitle,metaDescription,metaForm);
  document.body.append(metaDialog);

  const patchMetadataPython = String.raw`
import sqlite3, json, datetime, os
p='/tmp/st_stage4b_metadata.sqlite'
name=_st_meta_name
location=_st_meta_location
date=_st_meta_date
if not isinstance(name,str) or not name.strip() or len(name)>100: raise ValueError('Název musí mít 1 až 100 znaků')
if not isinstance(location,str) or len(location)>150: raise ValueError('Místo může mít nejvýše 150 znaků')
try:
    normalized=datetime.datetime.strptime(date,'%Y-%m-%d').strftime('%Y-%m-%d 00:00:00')
except (ValueError,TypeError):
    raise ValueError('Neplatné datum')
con=sqlite3.connect(p)
try:
    con.row_factory=sqlite3.Row
    if con.execute('PRAGMA integrity_check').fetchone()[0]!='ok': raise ValueError('SQLite neprošla kontrolou integrity')
    source=con.execute('SELECT source_kind,source_tournament_id FROM offline_source').fetchall()
    ids=con.execute('SELECT local_uuid,server_tournament_id FROM offline_local_identity').fetchall()
    tournaments=con.execute('SELECT id FROM tournaments').fetchall()
    if len(source)!=1 or len(ids)!=1 or len(tournaments)!=1 or source[0]['source_kind']!='local' or source[0]['source_tournament_id']!=_st_meta_source_id or tournaments[0]['id']!=_st_meta_source_id or ids[0]['local_uuid']!=_st_meta_uuid or ids[0]['server_tournament_id'] is not None:
        raise ValueError('Identita turnaje nebo stav importu nesouhlasí')
    # Full content fingerprints of every other table, including the queue-linked
    # match IDs, results, brackets and all existing metadata except three fields.
    tables=[row[0] for row in con.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
    def fingerprint():
        snapshot={}
        for table in tables:
            quoted='"'+table.replace('"','""')+'"'
            rows=[tuple(row) for row in con.execute('SELECT * FROM '+quoted+' ORDER BY rowid')]
            if table=='tournaments':
                columns=[r[1] for r in con.execute('PRAGMA table_info('+quoted+')')]
                skip={columns.index(n) for n in ('name','date','location')}
                rows=[tuple(v for i,v in enumerate(row) if i not in skip) for row in rows]
            snapshot[table]=rows
        return snapshot
    before=fingerprint()
    con.execute('BEGIN IMMEDIATE')
    con.execute('UPDATE tournaments SET name=?,date=?,location=? WHERE id=?',(name.strip(),normalized,location.strip(),_st_meta_source_id))
    if con.execute('SELECT changes()').fetchone()[0]!=1: raise ValueError('Změna turnaje se neprovedla jednoznačně')
    if con.execute('PRAGMA foreign_key_check').fetchall(): raise ValueError('SQLite má neplatné reference')
    if fingerprint()!=before: raise ValueError('Změnily se jiné záznamy než základní údaje')
    con.commit()
    if con.execute('PRAGMA integrity_check').fetchone()[0]!='ok': raise ValueError('Upravená SQLite neprošla kontrolou')
except BaseException:
    con.rollback()
    raise
finally:
    con.close()
'OK'
`;
  let editingMetadata = false;
  metadataMenuButton.addEventListener('click', () => {
    closeSettingsMenu();
    if (editingMetadata || !hasTournament || latestData?.source?.source_kind !== 'local') return;
    const tournament = latestData.tournaments?.[0];
    if (!tournament) return;
    metaName.value = tournament.name || '';
    metaDate.value = String(tournament.date||'').slice(0,10);
    metaLocation.value = tournament.location || '';
    metaMessage.textContent = '';
    if (!metaDialog.open) metaDialog.showModal();
  });
  metaForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (editingMetadata) return;
    const name=metaName.value.trim(), date=metaDate.value, locationValue=metaLocation.value.trim();
    if (!name || name.length>100 || !/^\d{4}-\d{2}-\d{2}$/.test(date) || locationValue.length>150) {
      metaMessage.textContent='❌ Vyplň platný název, datum a místo (max. 150 znaků).';return;
    }
    editingMetadata=true; metaSave.disabled=true; metaCancel.disabled=true;
    let committed=false;
    try {
      const previous=await getCopy();
      if (!previous || previous.sourceKind!=='local' || !previous.localUuid || previous.localImportedTournamentId)
        throw new Error('Údaje lze měnit jen u dosud nesynchronizovaného lokálního turnaje.');
      const previousBytes=previous.bytes instanceof ArrayBuffer ? new Uint8Array(previous.bytes) :
        ArrayBuffer.isView(previous.bytes) ? new Uint8Array(previous.bytes.buffer,previous.bytes.byteOffset,previous.bytes.byteLength) : null;
      if (!previousBytes || previousBytes.length<1000) throw new Error('Lokální SQLite nebyla nalezena.');
      if (!window.confirm('Uložit nové základní údaje turnaje? Výsledky, hráči ani rozlosování se nezmění.')) return;
      metaMessage.textContent='Kontroluji SQLite a připravuji změny…';
      const py=await getRuntime();
      py.FS.writeFile('/tmp/st_stage4b_metadata.sqlite',previousBytes);
      const args={_st_meta_name:name,_st_meta_date:date,_st_meta_location:locationValue,
        _st_meta_uuid:previous.localUuid,_st_meta_source_id:previous.sourceId};
      for(const [key,value] of Object.entries(args)) py.globals.set(key,value);
      try {await py.runPythonAsync(patchMetadataPython);}
      finally {for(const key of Object.keys(args))py.globals.delete(key);}
      const newBytes=py.FS.readFile('/tmp/st_stage4b_metadata.sqlite').slice().buffer;
      const newTime=new Date(Date.now()+1).toISOString();
      const next={...previous,bytes:newBytes,byteLength:newBytes.byteLength,
        savedAt:newTime===previous.savedAt ? new Date(Date.now()+1000).toISOString() : newTime};
      await replaceLocalTournamentMetadataCopy(previous,next);
      committed=true;
      metaMessage.textContent='✅ Údaje uloženy. Obnovuji zobrazení…';
      try {
        await readAndDisplay(newBytes);
        await updateSavedLabel();
        metaMessage.textContent='✅ Základní údaje uloženy. Výsledky a skupiny zůstaly zachované.';
      }catch(refreshError){
        console.error('PWA stage 4B – refresh',refreshError);
        metaMessage.textContent='✅ Údaje jsou uloženy. Obnovení obrazovky selhalo, proveď F5.';
      }
    } catch (error) {
      console.error('PWA stage 4B – metadata save',error);
      metaMessage.textContent=committed ? '✅ Údaje jsou uloženy, ale zobrazení selhalo. Proveď F5.' : '❌ '+(error.message||String(error));
    } finally {editingMetadata=false;metaSave.disabled=false;metaCancel.disabled=false;}
  });

  // PWA_STAGE4C1_GROUP_PERMUTATION_V1
  // Rearrange EXISTING player IDs only, between untouched-size unplayed groups.
  // Match rows keep their IDs. Adding/deleting players is intentionally unsupported.
  const groupEditButton = document.createElement('button');
  groupEditButton.type = 'button';
  groupEditButton.textContent = '👥 Upravit neodehrané skupiny';
  groupEditButton.title = 'Přesunout stávající hráče mezi neodehranými skupinami';
  settingsMenu.insertBefore(groupEditButton, lockMenuButton);
  const geDialog = document.createElement('dialog');
  geDialog.style.cssText = 'background:#17263a;color:#e4ecf7;border:1px solid #536e8e;border-radius:.65rem;max-width:min(94vw,56rem);max-height:85vh;overflow:auto;padding:1.2rem';
  geDialog.setAttribute('aria-label', 'Upravit neodehrané skupiny');
  const geTitle = document.createElement('h2');
  geTitle.textContent = 'Upravit neodehrané skupiny';
  const geInfo = document.createElement('p');
  geInfo.textContent = 'Zobrazeny jsou jen odemčené skupiny. Klikni na hráče a potom na jiného hráče – jejich skupiny se prohodí. Počet hráčů v každé skupině se nemění. Odehrané skupiny, pravidla ani výsledky se neupravují.';
  const geForm = document.createElement('form');
  geForm.noValidate = true;
  const geAreas = document.createElement('div');
  geAreas.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(13rem,1fr));gap:1rem';
  const geStatus = document.createElement('p');
  geStatus.setAttribute('role','status');
  const geSubmit = document.createElement('button');
  geSubmit.type = 'submit'; geSubmit.textContent = 'Uložit přesuny hráčů';
  const geClose = document.createElement('button');
  geClose.type = 'button'; geClose.textContent = 'Zavřít';
  geClose.style.marginLeft = '.6rem';
  geClose.addEventListener('click', () => {
    if (geWorking || geSubmit.disabled) return;
    geDialog.close();
    route('groups');
  });
  geForm.append(geAreas, geStatus, geSubmit, geClose);
  geDialog.append(geTitle, geInfo, geForm);
  document.body.append(geDialog);
  let geWorking = false, geGroupState = [];
  const geKey = name => name.trim().toLocaleLowerCase('cs');
  function geLocks(data) {
    const resultIds = new Set((data.match_results || []).map(r=>r.match_id));
    const playoffPlayers = new Set((data.matches || []).filter(m=>m.bracket_id!=null)
      .flatMap(m=>[m.player_a_id,m.player_b_id]).filter(id=>id!=null));
    return (data.groups||[]).filter(g=>!g.is_consolation).map(g=>{
      const players=(data.players||[]).filter(p=>p.group_id===g.id).sort((a,b)=>a.id-b.id);
      const matches=(data.matches||[]).filter(m=>m.group_id===g.id);
      const played=matches.some(m=>resultIds.has(m.id) ||
        (m.is_finished && m.player_a_id!=null && m.player_b_id!=null));
      const dependent=g.is_finished || players.some(p=>p.group_seed || playoffPlayers.has(p.id));
      return {id:g.id,name:g.name,players,matches,locked:played||dependent};
    });
  }
  // PWA_STAGE4C2_CLICKABLE_SWAPS_V1
  // UI-only: two clicks swap EXISTING players, keeping group sizes unchanged.
  // Locked groups are omitted from view, but still included untouched in goal.
  let geAssignments = new Map(), geSelected = null;
  const gePlayerKey = value => String(value);
  function geRenderGroups() {
    geAreas.replaceChildren();
    const editable = geGroupState.filter(g => !g.locked);
    for (const group of editable) {
      const wrap = document.createElement('section');
      wrap.style.cssText = 'min-width:0;padding:.65rem;background:rgba(255,255,255,.035);border:1px solid #425875;border-radius:.55rem';
      const title = document.createElement('h3');
      title.style.cssText = 'font-size:1rem;margin:0 0 .65rem';
      title.textContent = `🔓 ${group.name} (${geAssignments.get(group.id).length})`;
      const members = document.createElement('div');
      members.style.cssText = 'display:flex;flex-direction:column;gap:.45rem';
      for (const player of geAssignments.get(group.id)) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = player.name;
        button.style.cssText = 'display:block;width:100%;text-align:left;padding:.7rem .75rem;min-height:2.6rem;cursor:pointer;background:#0e1b2c;color:#e4ecf7;border:1px solid #536e8e;border-radius:.45rem;font:inherit;overflow-wrap:anywhere';
        const selected = geSelected && geSelected.pid === gePlayerKey(player.id);
        button.setAttribute('aria-pressed', String(Boolean(selected)));
        if (selected) {
          button.style.background = '#314662';
          button.style.borderColor = '#b7d4ff';
          button.style.boxShadow = '0 0 0 2px #b7d4ff55';
        }
        button.addEventListener('click', () => {
          if (geWorking) return;
          const pid = gePlayerKey(player.id);
          if (!geSelected) {
            geSelected = {gid:group.id, pid};
            geStatus.textContent = `Vybrán ${player.name}. Klikni na hráče v jiné skupině pro výměnu, nebo znovu na tohoto hráče pro zrušení výběru.`;
          } else if (geSelected.pid === pid) {
            geSelected = null;
            geStatus.textContent = 'Výběr zrušen.';
          } else {
            const sourceId = geSelected.gid;
            const sourcePlayers = geAssignments.get(sourceId);
            const destPlayers = geAssignments.get(group.id);
            const firstIndex = sourcePlayers.findIndex(p => gePlayerKey(p.id) === geSelected.pid);
            const secondIndex = destPlayers.findIndex(p => gePlayerKey(p.id) === pid);
            if (firstIndex < 0 || secondIndex < 0) {
              geSelected = null;
              geStatus.textContent = 'Výběr zastaral, zkus to znovu.';
            } else if (sourceId === group.id) {
              geSelected = null;
              geStatus.textContent = 'Hráči ve stejné skupině – složení se nemění.';
            } else {
              const first = sourcePlayers[firstIndex];
              const second = destPlayers[secondIndex];
              sourcePlayers[firstIndex] = second;
              destPlayers[secondIndex] = first;
              geSelected = null;
              geStatus.textContent = `Vyměněni ${first.name} a ${second.name}. Změna se uloží až tlačítkem Uložit přesuny hráčů.`;
            }
          }
          geRenderGroups();
        });
        members.append(button);
      }
      wrap.append(title, members);
      geAreas.append(wrap);
    }
    if (!editable.length) {
      const warning = document.createElement('p');
      warning.textContent = 'Žádná skupina není dostupná pro úpravy.';
      geAreas.append(warning);
    }
  }
  groupEditButton.addEventListener('click',()=>{
    closeSettingsMenu();
    if (geWorking || !hasTournament || latestData?.source?.source_kind!=='local') return;
    geGroupState=geLocks(latestData);
    geAssignments = new Map(geGroupState.filter(g=>!g.locked)
      .map(g=>[g.id, g.players.map(p=>({id:p.id,name:p.name}))]));
    geSelected = null;
    geStatus.textContent='';
    geRenderGroups();
    geSubmit.disabled=geAssignments.size<2;
    if (geAssignments.size===1) geStatus.textContent='Pro výměnu hráčů potřebujeme dvě odemčené skupiny.';
    if (!geDialog.open) geDialog.showModal();
  });

  const gePatchPython = String.raw`
import sqlite3, json
p='/tmp/st_stage4c1.sqlite'
con=sqlite3.connect(p)
con.row_factory=sqlite3.Row
try:
    con.execute('PRAGMA foreign_keys=ON')
    if con.execute('PRAGMA integrity_check').fetchone()[0]!='ok': raise ValueError('SQLite neprošla integrity_check')
    ident=con.execute('SELECT local_uuid,server_tournament_id FROM offline_local_identity').fetchall()
    source=con.execute('SELECT source_kind,source_tournament_id FROM offline_source').fetchall()
    if len(ident)!=1 or len(source)!=1 or ident[0]['local_uuid']!=_ge_uuid or ident[0]['server_tournament_id'] is not None or source[0]['source_kind']!='local' or source[0]['source_tournament_id']!=_ge_tid:
        raise ValueError('Neplatná identita lokálního turnaje')
    goal=json.loads(_ge_goal)
    groups=[dict(r) for r in con.execute('SELECT * FROM groups WHERE tournament_id=? AND is_consolation=0 ORDER BY id',(_ge_tid,))]
    if not groups or set(map(str,goal))!={str(g['id']) for g in groups}:
        raise ValueError('Nesouhlasí seznam skupin')
    players=[dict(r) for r in con.execute('SELECT * FROM players WHERE tournament_id=?',(_ge_tid,))]
    matches=[dict(r) for r in con.execute('SELECT * FROM matches WHERE tournament_id=?',(_ge_tid,))]
    results={r[0] for r in con.execute('SELECT match_id FROM match_results')}
    group_members={g['id']:sorted([p for p in players if p['group_id']==g['id']],key=lambda p:p['id']) for g in groups}
    all_names={p['name'].strip().casefold():p for p in players}
    if len(all_names)!=len(players): raise ValueError('Duplicitní jména v turnaji')
    desired={}
    for g in groups:
        gid=g['id']; names=goal[str(gid)]
        if not isinstance(names,list) or len(names)!=len(group_members[gid]) or not all(isinstance(n,str) for n in names):
            raise ValueError('Nelze změnit počet hráčů ve skupině '+g['name'])
        keys=[n.strip().casefold() for n in names]
        if len(set(keys))!=len(keys) or any(k not in all_names for k in keys):
            raise ValueError('Povolené jsou pouze existující jedinečná jména hráčů')
        desired[gid]=[all_names[k]['id'] for k in keys]
    flat=[pid for ids in desired.values() for pid in ids]
    if len(flat)!=len(set(flat)) or set(flat)!={p['id'] for p in players}:
        raise ValueError('Hráč chybí nebo je ve skupinách vícekrát')
    playoff_ids={v for m in matches if m['bracket_id'] is not None for v in (m['player_a_id'],m['player_b_id'],m['winner_id']) if v is not None}
    affected=[]
    for g in groups:
        gid=g['id']; original=[p['id'] for p in group_members[gid]]
        gm=[m for m in matches if m['group_id']==gid]
        has_result=any(m['id'] in results or (m['is_finished'] and m['player_a_id'] is not None and m['player_b_id'] is not None) for m in gm)
        depends=bool(g['is_finished']) or any(p['group_seed'] or p['id'] in playoff_ids for p in group_members[gid])
        if has_result or depends:
            if set(original)!=set(desired[gid]): raise ValueError('Zamčená skupina se nesmí změnit: '+g['name'])
        elif set(original)!=set(desired[gid]):
            stats={p['id'] for p in group_members[gid]}
            for table in ('group_stats','playoff_stats','consolation_stats'):
                if table not in {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}:
                    raise ValueError('Chybí statistická tabulka: '+table)
                columns=[r[1] for r in con.execute('PRAGMA table_info('+table+')') if r[1] not in ('id','player_id')]
                for r in con.execute('SELECT * FROM '+table+' WHERE player_id IN ('+','.join('?'*len(stats))+')',tuple(stats)):
                    if any(r[c] not in (None,0) for c in columns):
                        raise ValueError('Skupina obsahuje vypočtené statistiky: '+g['name'])
            # Never rewrite matches if the group has any stale result or in-progress state.
            if any(m['is_in_progress'] or m['id'] in results or m['winner_id'] is not None for m in gm):
                raise ValueError('Skupina obsahuje navazující nebo probíhající zápas')
            if any(p['group_seed'] for p in group_members[gid]): raise ValueError('Nasazení již existuje')
            affected.append(gid)
    if not affected: raise ValueError('Nedochází k žádnému přesunu hráčů')
    # Protect ALL current group result rows and IDs, the bracket tree, and match format.
    old_results=[tuple(r) for r in con.execute('SELECT * FROM match_results ORDER BY id')]
    old_brackets=[tuple(r) for r in con.execute('SELECT * FROM brackets ORDER BY id')]
    old_tour=[tuple(r) for r in con.execute('SELECT * FROM tournaments ORDER BY id')]
    old_match_ids=[m['id'] for m in matches]
    old_unchanged={m['id']:tuple(m.values()) for m in matches if m['group_id'] not in affected}
    # Map each previous slot to a player in the new list. The original opponent
    # pairs retain their match IDs, formats, and group IDs.
    for gid in affected:
        old=[p['id'] for p in group_members[gid]]
        mapping=dict(zip(old,desired[gid]))
        for m in (m for m in matches if m['group_id']==gid):
            if m['player_a_id'] not in mapping or m['player_b_id'] not in mapping:
                raise ValueError('Nesouhlasí hráči rozepsaného zápasu')
        # Foreign keys are immediate; only group assignments and match player FK change.
    con.execute('BEGIN IMMEDIATE')
    for gid in affected:
        mapping=dict(zip([p['id'] for p in group_members[gid]],desired[gid]))
        for m in (m for m in matches if m['group_id']==gid):
            con.execute('UPDATE matches SET player_a_id=?,player_b_id=? WHERE id=?',
                        (mapping[m['player_a_id']],mapping[m['player_b_id']],m['id']))
    for gid,ids in desired.items():
        for player_id in ids:
            con.execute('UPDATE players SET group_id=? WHERE id=?',(gid,player_id))
    if con.execute('PRAGMA foreign_key_check').fetchall(): raise ValueError('SQLite má neplatné reference')
    if [tuple(r) for r in con.execute('SELECT * FROM match_results ORDER BY id')]!=old_results: raise ValueError('Výsledky se změnily')
    if [tuple(r) for r in con.execute('SELECT * FROM brackets ORDER BY id')]!=old_brackets: raise ValueError('Pavouky se změnily')
    if [tuple(r) for r in con.execute('SELECT * FROM tournaments ORDER BY id')]!=old_tour: raise ValueError('Nastavení turnaje se změnilo')
    after=[dict(r) for r in con.execute('SELECT * FROM matches WHERE tournament_id=?',(_ge_tid,))]
    if sorted(m['id'] for m in after)!=sorted(old_match_ids): raise ValueError('ID zápasů se změnila')
    if any(tuple(m.values())!=old_unchanged[m['id']] for m in after if m['id'] in old_unchanged):
        raise ValueError('Nedotčené zápasy se změnily')
    for g in groups:
        actual={r[0] for r in con.execute('SELECT id FROM players WHERE group_id=?',(g['id'],))}
        if actual!=set(desired[g['id']]): raise ValueError('Rozdělení hráčů se neuložilo')
    con.commit()
    if con.execute('PRAGMA integrity_check').fetchone()[0]!='ok': raise ValueError('Nová SQLite neprošla kontrolou')
except BaseException:
    con.rollback()
    raise
finally:
    con.close()
'OK'
`;
  geForm.addEventListener('submit',async e=>{
    e.preventDefault();
    if (geWorking) return;
    const goal={};
    for (const group of geGroupState) {
      goal[String(group.id)] = group.locked
        ? group.players.map(p => p.name)
        : (geAssignments.get(group.id) || []).map(p => p.name);
    }
    if (!window.confirm('Uložit změny v neodehraných skupinách?')) {
      // Cancel means discard the unsaved swap draft and return to groups.
      geDialog.close();
      route('groups');
      return;
    }
    geWorking=true;geSubmit.disabled=true;geClose.disabled=true;
    let committed=false;
    try {
      const previous=await getCopy();
      if(!previous || previous.sourceKind!=='local' || !previous.localUuid || previous.localImportedTournamentId)
        throw new Error('Úprava je dostupná jen pro původní lokální turnaj');
      // Reject stale editor in another tab or after a result was entered.
      if(!latestData || previous.localUuid!==activeUuid?.split(':').slice(-1)[0])
        throw new Error('Identita otevřeného editoru se změnila. Otevři nastavení znovu.');
      const v=previous.bytes instanceof ArrayBuffer?new Uint8Array(previous.bytes):
        ArrayBuffer.isView(previous.bytes)?new Uint8Array(previous.bytes.buffer,previous.bytes.byteOffset,previous.bytes.byteLength):null;
      if(!v || v.length<1000)throw new Error('Chybí původní SQLite');
      const pending=await getPendingOperations();
      const targetMatchIds=new Set(geGroupState.filter(g=>!g.locked).flatMap(g=>g.matches.map(m=>m.id)));
      if(pending.some(op=>targetMatchIds.has(Number(op.match_id)) || targetMatchIds.has(Number(op.payload?.match_id))))
        throw new Error('Zápasy upravované skupiny jsou v synchronizační frontě. Přesuny nelze bezpečně provést.');
      geStatus.textContent='Kontroluji výsledky a připravuji upravenou SQLite…';
      const py=await getRuntime();
      py.FS.writeFile('/tmp/st_stage4c1.sqlite',v);
      const args={_ge_uuid:previous.localUuid,_ge_tid:previous.sourceId,_ge_goal:JSON.stringify(goal)};
      for(const [k,val] of Object.entries(args))py.globals.set(k,val);
      try{await py.runPythonAsync(gePatchPython);}finally{for(const k of Object.keys(args))py.globals.delete(k);}
      const bytes=py.FS.readFile('/tmp/st_stage4c1.sqlite').slice().buffer;
      const newTime=new Date(Date.now()+1).toISOString();
      const next={...previous,bytes,byteLength:bytes.byteLength,
        savedAt:newTime===previous.savedAt?new Date(Date.now()+1000).toISOString():newTime};
      await replaceLocalTournamentGroupsCopy(previous,next);
      committed=true;
      geStatus.textContent='✅ Přesuny uloženy. Obnovuji náhled…';
      try{
        await readAndDisplay(bytes);
        await updateSavedLabel();
        geDialog.close();
        route('groups');
      }
      catch(err){console.error('[PWA GROUP EDIT REFRESH]',err);geStatus.textContent='✅ Uloženo, ale zobrazení selhalo. Proveď F5.';}
    }catch(err){console.error('[PWA GROUP EDIT]',err);geStatus.textContent=committed?'✅ Uloženo, ale zobrazení selhalo. Proveď F5.':'❌ '+(err.message||String(err));}
    finally{geWorking=false;geSubmit.disabled=false;geClose.disabled=false;}
  });

  // PWA_STAGE4_CONTEXT_MENU_V1
  // Existing editors and save logic stay unchanged. Only the navigation changes.
  metadataMenuButton.remove();
  groupEditButton.remove();
  lockMenuButton.remove();

  const editOptionsDialog = document.createElement('dialog');
  editOptionsDialog.setAttribute('aria-label', 'Dostupné úpravy turnaje');
  editOptionsDialog.style.cssText =
    'max-width:min(94vw,27rem);width:100%;background:#17263a;color:#e4ecf7;' +
    'border:1px solid #536e8e;border-radius:.65rem;padding:1.2rem;box-shadow:0 12px 40px #0009';
  const optionsTitle = document.createElement('h2');
  optionsTitle.textContent = 'Upravit turnaj';
  const optionsDescription = document.createElement('p');
  const optionsButtons = document.createElement('div');
  optionsButtons.style.cssText = 'display:grid;gap:.55rem;margin:1rem 0';
  const optionsClose = document.createElement('button');
  optionsClose.type = 'button';
  optionsClose.textContent = 'Zavřít';
  optionsClose.addEventListener('click', () => editOptionsDialog.close());
  editOptionsDialog.append(optionsTitle, optionsDescription, optionsButtons, optionsClose);
  document.body.append(editOptionsDialog);

  function addEditOption(label, description, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.style.cssText = 'text-align:left;padding:.75rem;border-radius:.4rem;' +
      'border:1px solid #536e8e;background:#24374f;color:#e4ecf7;cursor:pointer;font:inherit';
    const caption = document.createElement('strong');
    caption.textContent = label;
    const hint = document.createElement('small');
    hint.textContent = description;
    hint.style.cssText = 'display:block;margin-top:.25rem;color:#bacade';
    button.append(caption, hint);
    button.addEventListener('click', () => {
      editOptionsDialog.close();
      action();
    });
    optionsButtons.append(button);
  }

  function openEditOptions() {
    if (!hasTournament || latestData?.source?.source_kind !== 'local') return;
    optionsButtons.replaceChildren();
    if (!hasRealResult(latestData)) {
      // Before the first result the full editor is the only edit option.
      // Skip the redundant intermediate menu.
      openSettings();
      return;
    } else {
      optionsDescription.textContent =
        'Turnaj už má výsledky. Dostupné jsou jen bezpečné úpravy.';
      addEditOption('Základní údaje',
        'Název, datum a místo konání.',
        () => metadataMenuButton.click());
      // The 4C2 writer currently supports swaps only; one free group is not enough.
      const unlocked = geLocks(latestData).filter(group => !group.locked);
      if (unlocked.length >= 2) {
        addEditOption('Neodehrané skupiny',
          'Vyměnit hráče mezi odemčenými skupinami.',
          () => groupEditButton.click());
      }
    }
    if (!editOptionsDialog.open) editOptionsDialog.showModal();
  }

  // PWA_STAGE4_FINAL_UX_NAV_V1
  addEventListener('offline:tournament-settings-saved', () => {
    resetEditor();
    if (hasTournament) route('groups');
  });

  addEventListener("offline:tournament-data", onData);
  addEventListener("offline:tournament-created", onData);
  addEventListener("offline:tournament-removed", () => {
    latestData = null;
    resetEditor();
    if ($("newTournamentPlayers")) $("newTournamentPlayers").value = "";
    if ($("newTournamentGroups")) {
      $("newTournamentGroups").value = "0";
      $("newTournamentGroups").dispatchEvent(new Event("change", {bubbles:true}));
    }
    hasTournament = false;
    activeUuid = null;
    autoOpenedOnce = false;
    route("", true);
  });
  update();
})();
