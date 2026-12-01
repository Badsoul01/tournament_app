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

  function autoSeed(people, ls) {
    if(new Set(people.map(key)).size!==people.length)throw new Error("V seznamu jsou duplicitní hráči.");
    if(people.length<ls.length*2 || people.length>ls.length*8)throw new Error(`Pro ${ls.length} skupin je potřeba ${ls.length*2} až ${ls.length*8} hráčů.`);
    const shuffled=randomOrder(people);
    const groups=Object.fromEntries(ls.map(l=>[l,[]]));
    // The first player of each freshly empty group (SetupWizard step 4).
    ls.forEach((l,i)=>groups[l].push(shuffled[i]));
    // SetupWizard step 5 shuffles remaining players a second time.
    for(const p of randomOrder(shuffled.slice(ls.length))){
      const target=ls.filter(l=>groups[l].length<8).sort((a,b)=>groups[a].length-groups[b].length)[0];
      if(!target)throw new Error("Skupiny jsou plné.");
      groups[target].push(p);
    }
    return groups;
  }

  function forCreation(people, ls, groups, advance) {
    if(new Set(people.map(key)).size!==people.length)throw new Error("Duplicitní jména hráčů.");
    const assigned=new Set(Object.values(groups).flat().map(key));
    const missing=people.filter(n=>!assigned.has(key(n))).length;
    if(missing)throw new Error(`Nejdřív zařaď všechny hráče do skupin (${missing} nezařazených).`);
    if(!people.length)throw new Error("Přidej hráče a rozděl je do skupin.");
    if(ls.some(l=>groups[l].length<2 || groups[l].length>8))throw new Error("Každá skupina musí mít 2 až 8 hráčů.");
    if(ls.some(l=>groups[l].length<=advance))throw new Error("V každé skupině musí být více hráčů než postupujících.");
    const final=Object.fromEntries(ls.map(l=>[l,groups[l].slice()]));
    if(Object.values(final).flat().length!==people.length)throw new Error("Počet zařazených hráčů nesouhlasí se seznamem.");
    return final;
  }

  return Object.freeze({clean,key,names,letters,reconcile,autoSeed,forCreation});
})();
