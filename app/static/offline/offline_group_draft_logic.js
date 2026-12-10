"use strict";
/* Pure draft operations. No DOM, SQLite, sync or playoff engine changes.
 * UI event handlers and messages stay in offline_group_draft.js.
 */
window.OfflineGroupDraftLogic = (() => {
  const clean = s => String(s || "").trim().replace(/\s+/g, " ");
  const key = s => clean(s).toLocaleLowerCase("cs-CZ");
  const names = value => String(value || "").split(/[\n,;]+/).map(clean).filter(Boolean);
  const letters = count => Array.from({length:Number(count)},(_,i)=>String.fromCharCode(65+i));

  function reconcile(people, letters, groups, selected) {
    const valid = new Map(people.map(n=>[key(n),n]));
    const next = Object.fromEntries(letters.map(l=>[l,[]]));
    const seen = new Set();
    for (const l of letters) for (const old of groups[l] || []) {
      const k = key(old);
      if (valid.has(k) && !seen.has(k)) { next[l].push(valid.get(k)); seen.add(k); }
    }
    if (selected && !valid.has(key(selected))) selected=null;
    if (selected) selected=valid.get(key(selected));
    return {groups:next,selected};
  }

  function randomOrder(arr) {
    const copy=arr.slice();
    // Secure Fisher-Yates; source wizard uses Python random.shuffle.
    for(let i=copy.length-1;i>0;i--){
      const n=4294967296,limit=n-(n%(i+1));let r;
      do {const bytes=new Uint32Array(1);crypto.getRandomValues(bytes);r=bytes[0];}while(r>=limit);
      const j=r%(i+1);[copy[i],copy[j]]=[copy[j],copy[i]];
    }
    return copy;
  }

  const capacity = ls => ls.length === 1 ? 16 : 8;

  function autoSeed(people, ls) {
    if(new Set(people.map(key)).size!==people.length)throw new Error("V seznamu jsou duplicitní hráči.");
    const limit=capacity(ls), min=ls.length===1 ? 3 : ls.length*2;
    if(people.length<min || people.length>ls.length*limit)throw new Error(`Pro ${ls.length} skupin je potřeba ${min} až ${ls.length*limit} hráčů.`);
    const shuffled=randomOrder(people);
    const groups=Object.fromEntries(ls.map(l=>[l,[]]));
    // The first player of each freshly empty group (SetupWizard step 4).
    ls.forEach((l,i)=>groups[l].push(shuffled[i]));
    // SetupWizard step 5 shuffles remaining players a second time.
    for(const p of randomOrder(shuffled.slice(ls.length))){
      const target=ls.filter(l=>groups[l].length<limit).sort((a,b)=>groups[a].length-groups[b].length)[0];
      if(!target)throw new Error("Skupiny jsou plné.");
      groups[target].push(p);
    }
    return groups;
  }

  function fillUnassigned(people, ls, currentGroups) {
    if (!ls.length) throw new Error("Nejdřív přidej skupiny tlačítkem +.");
    if (new Set(people.map(key)).size !== people.length) throw new Error("V seznamu jsou duplicitní hráči.");
    const limit=capacity(ls);
    const valid = new Map(people.map(n=>[key(n), n]));
    const result = Object.fromEntries(ls.map(l=>[l, []]));
    const assigned = new Set();
    for (const l of ls) {
      for (const previous of currentGroups[l] || []) {
        const k=key(previous);
        if (!valid.has(k) || assigned.has(k)) continue;
        result[l].push(valid.get(k));
        assigned.add(k);
      }
      if (result[l].length > limit) throw new Error(`Skupina ${l} už překračuje ${limit} hráčů.`);
    }
    const missing = randomOrder(people.filter(n=>!assigned.has(key(n))));
    if (missing.length > ls.reduce((n,l)=>n + (limit-result[l].length), 0)) throw new Error("Ve skupinách není místo pro všechny nezařazené hráče.");
    for (const player of missing) {
      const target = ls.filter(l=>result[l].length<limit).sort((a,b)=>result[a].length-result[b].length)[0];
      result[target].push(player);
    }
    return result;
  }

  // Mirrors SetupWizard.auto_seed_players with criterion last_tournament/global_rank.
  // The ranked top N players go to empty groups A..; remaining players are
  // shuffled and then placed into the least-filled group (stable A.. tie order).
  function rankedOrder(people, ranking) {
    const byName = new Map(Object.entries(ranking || {}).map(([n, score]) => [key(n), score]));
    return people.slice().sort((a,b) =>
      (byName.get(key(a)) ?? Infinity) - (byName.get(key(b)) ?? Infinity));
  }
  function seedByRanking(people, ls, ranking, currentGroups = null) {
    if (!ls.length) throw new Error("Nejdřív přidej skupiny.");
    if (new Set(people.map(key)).size !== people.length) throw new Error("V seznamu jsou duplicitní hráči.");
    const limit=capacity(ls);
    const valid = new Map(people.map(n=>[key(n), n]));
    const groups = Object.fromEntries(ls.map(l=>[l, []]));
    const assigned = new Set();
    if (currentGroups) for (const l of ls) {
      for (const name of currentGroups[l] || []) {
        const k=key(name);
        if (valid.has(k) && !assigned.has(k)) {
          groups[l].push(valid.get(k));assigned.add(k);
        }
      }
      if (groups[l].length>limit) throw new Error(`Skupina ${l} překračuje ${limit} hráčů.`);
    }
    const pending = rankedOrder(people.filter(n=>!assigned.has(key(n))), ranking);
    if (pending.length>ls.reduce((sum,l)=>sum+limit-groups[l].length,0))
      throw new Error("Ve skupinách není místo pro všechny hráče.");
    const empty = ls.filter(l=>groups[l].length===0);
    const topCount = Math.min(empty.length, pending.length);
    for(let i=0;i<topCount;i++) groups[empty[i]].push(pending[i]);
    // Python wizard uses random.shuffle for every player outside top seeds.
    for (const player of randomOrder(pending.slice(topCount))) {
      const target=ls.filter(l=>groups[l].length<limit).sort((a,b)=>groups[a].length-groups[b].length)[0];
      if(!target)throw new Error("Skupiny jsou plné.");
      groups[target].push(player);
    }
    return groups;
  }

  // Mirrors SetupWizard.auto_seed_players(seed_mode="auto_groups"):
  // floor(total players / 3), clamped to 1..8 (GROUPS_RULES).
  function autoGroupCount(playerCount) {
    const count=Number(playerCount);
    if (!Number.isInteger(count) || count < 3) {
      throw new Error("Automatické vytvoření vyžaduje alespoň 3 hráče.");
    }
    if (count > 64) {
      throw new Error("Pro více než 64 hráčů nestačí maximálně 8 skupin po 8.");
    }
    return Math.max(1,Math.min(Math.floor(count/3),8));
  }

  function forCreation(people, ls, groups, advance) {
    if(new Set(people.map(key)).size!==people.length)throw new Error("Duplicitní jména hráčů.");
    const assigned=new Set(Object.values(groups).flat().map(key));
    const missing=people.filter(n=>!assigned.has(key(n))).length;
    if(missing)throw new Error(`Nejdřív zařaď všechny hráče do skupin (${missing} nezařazených).`);
    if(!people.length)throw new Error("Přidej hráče a rozděl je do skupin.");
    if(ls.length<1 || ls.length>8)throw new Error("Počet skupin musí být 1 až 8.");
    const single=ls.length===1, limit=capacity(ls);
    if(ls.some(l=>!Array.isArray(groups[l]) || groups[l].length<(single?3:2) || groups[l].length>limit))
      throw new Error(single ? "Jedna skupina musí mít 3 až 16 hráčů." : "Každá skupina musí mít 2 až 8 hráčů.");
    if(single) {
      if(![0,2,4,6,7,8].includes(advance) || advance>groups[ls[0]].length)
        throw new Error("Neplatný počet postupujících z jedné skupiny.");
    } else if(ls.some(l=>groups[l].length<=advance))
      throw new Error("V každé skupině musí být více hráčů než postupujících.");
    const final=Object.fromEntries(ls.map(l=>[l,groups[l].slice()]));
    if(Object.values(final).flat().length!==people.length)throw new Error("Počet zařazených hráčů nesouhlasí se seznamem.");
    return final;
  }

  return Object.freeze({clean,key,names,letters,reconcile,autoSeed,fillUnassigned,seedByRanking,autoGroupCount,forCreation});
})();
