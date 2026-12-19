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
    openSettings();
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
    const canEdit = latestData?.source?.source_kind === "local" && !hasRealResult(latestData);
    editMenuButton.disabled = !canEdit;
    deleteMenuButton.disabled = deletingTournament || !hasTournament || latestData?.source?.source_kind !== "local";
    editMenuButton.title = canEdit ? "Upravit hráče, skupiny a pravidla" :
      "Úpravy jsou po prvním výsledku nebo u importovaného turnaje uzamčené";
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
