/* MasterDex - Pokédex Collection Tracker
 * Static GitHub Pages app. No backend.
 * - Gated login (client-side)
 * - TCGdex v2 for card data (multi-language)
 * - PokeAPI for evolution chains
 * - localStorage for collection/goals
 */
(() => {
  'use strict';

  // -------------------- CONFIG --------------------
  const ACCOUNTS = {
    damon:  { password: 'warmachinerox', label: 'Damon' },
    ryley:  { password: 'Pikachu1986',   label: 'Ryley' },
    jazzy:  { password: 'Eevee2004',     label: 'Jazzy' },
    kaeden: { password: 'Charizard2007', label: 'Kaeden' },
    cody:   { password: 'Bulbasaur1999', label: 'Cody' },
  };
  // Storage keys keep their original "pokedex*" names on purpose: renaming
  // them would orphan collections already saved on people's devices.
  const SESSION_KEY = 'pokedexSessionV1';
  let currentUser = null;
  const STORE_KEY = 'pokedexCollectionV1';
  const EVO_CACHE_KEY = 'pokedexEvoCacheV1';

  const API_BASE = 'https://api.tcgdex.net/v2';
  const POKEAPI = 'https://pokeapi.co/api/v2';

  const RULE_TARGETS = { playableCards: 4 };

  const GEN_RANGES = [
    { gen: 1, label: 'Gen 1 - Kanto', start: 1, end: 151 },
    { gen: 2, label: 'Gen 2 - Johto', start: 152, end: 251 },
    { gen: 3, label: 'Gen 3 - Hoenn', start: 252, end: 386 },
    { gen: 4, label: 'Gen 4 - Sinnoh', start: 387, end: 493 },
    { gen: 5, label: 'Gen 5 - Unova', start: 494, end: 649 },
    { gen: 6, label: 'Gen 6 - Kalos', start: 650, end: 721 },
    { gen: 7, label: 'Gen 7 - Alola', start: 722, end: 809 },
    { gen: 8, label: 'Gen 8 - Galar', start: 810, end: 905 },
    { gen: 9, label: 'Gen 9 - Paldea', start: 906, end: 1025 },
  ];

  // -------------------- HELPERS --------------------
  const $ = (id) => document.getElementById(id);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, m => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;', "'":'&#39;' }[m]));
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const now = () => Date.now();
  const uid = () => 'g' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  // Language fallback order for TCGdex lookups. Korean releases match Japanese
  // releases more closely than English.
  function langFallbackOrder(preferredLang) {
    const pref = String(preferredLang || 'en').toLowerCase();
    const base = pref === 'ko'
      ? ['ko', 'ja', 'en', 'zh-tw']
      : pref === 'ja'
        ? ['ja', 'ko', 'en', 'zh-tw']
        : pref === 'zh-tw'
          ? ['zh-tw', 'ja', 'ko', 'en']
          : ['en', 'ja', 'ko', 'zh-tw'];
    return base.filter((v, i, a) => v && a.indexOf(v) === i);
  }

  // TCGdex card ids are zero-padded inconsistently between sets
  // (sv01-001 vs base1-58), so every lookup tries the padding variants.
  function cardIdVariants(setId, localId) {
    const s = String(setId || '').trim().toLowerCase();
    const raw = String(localId || '').trim();
    const variants = new Set();
    if (!s || !raw) return [];
    variants.add(`${s}-${raw}`);
    const numMatch = raw.match(/^(\d+)([a-zA-Z]*)$/);
    if (numMatch) {
      const num = numMatch[1];
      const suffix = numMatch[2] || '';
      variants.add(`${s}-${String(Number(num))}${suffix}`);
      variants.add(`${s}-${String(Number(num)).padStart(3, '0')}${suffix}`);
      variants.add(`${s}-${String(Number(num)).padStart(2, '0')}${suffix}`);
      variants.add(`${s}-${num}${suffix}`);
    }
    return [...variants];
  }

  function padDex(n) {
    const num = Number(n);
    if (!Number.isFinite(num) || num <= 0) return '???';
    return '#' + String(num).padStart(3, '0');
  }
  function dexNum(p) {
    const d = Array.isArray(p.dexId) ? p.dexId[0] : p.dexId;
    const n = Number(d);
    return Number.isFinite(n) ? n : 99999;
  }
  function genForDex(dex) {
    const n = Number(dex);
    return GEN_RANGES.find(g => n >= g.start && n <= g.end) || null;
  }
  function prettyName(s) {
    return String(s || '').replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase()).trim();
  }
  function typeClass(t) {
    return 'type-' + String(t || '').toLowerCase().replace(/[^a-z]/g, '');
  }
  function setLabel(p) {
    const setName = p.set?.name || p.set?.id || 'Unknown set';
    const year = p.set?.releaseDate ? String(p.set.releaseDate).slice(0, 4) : (p.releaseDate ? String(p.releaseDate).slice(0, 4) : '-');
    return { setName, year, localId: p.localId || '?' };
  }
  function cardImage(p) {
    if (p.image) return p.image;
    if (p.set?.id && p.localId) return `https://assets.tcgdex.net/en/${p.set.id}/${p.localId}/high.webp`;
    return '';
  }
  function spriteUrl(dex) {
    const n = Number(dex);
    if (!Number.isFinite(n) || n <= 0 || n > 1025) return '';
    return `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${n}.png`;
  }

  // -------------------- STORAGE --------------------
  function freshStore() {
    return {
      v: 1,
      updatedAt: 0,
      displayChoices: {},
      printings: {}, // keyed by card id (lang-aware id like en-base1-58)
      goals: [],
      // { id, type:'generation'|'set'|'custom', gen?, setId?, name, target, createdAt }
    };
  }
  function loadStore() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return freshStore();
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return freshStore();
      return {
        v: 1,
        updatedAt: parsed.updatedAt || 0,
        displayChoices: parsed.displayChoices && typeof parsed.displayChoices === 'object' ? parsed.displayChoices : {},
        printings: parsed.printings && typeof parsed.printings === 'object' ? parsed.printings : {},
        goals: Array.isArray(parsed.goals) ? parsed.goals : [],
      };
    } catch { return freshStore(); }
  }
  function saveStore() {
    store.updatedAt = now();
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  }
  let store = loadStore();

  // evo cache: { byDex: { [dex]: { chainId, root, chains: [[{dex,name}...], ...] } }, fetchedAt }
  function loadEvoCache() {
    try {
      const raw = localStorage.getItem(EVO_CACHE_KEY);
      if (!raw) return { byDex: {}, chainById: {} };
      const p = JSON.parse(raw);
      return { byDex: p.byDex || {}, chainById: p.chainById || {} };
    } catch { return { byDex: {}, chainById: {} }; }
  }
  function saveEvoCache() {
    try { localStorage.setItem(EVO_CACHE_KEY, JSON.stringify(evoCache)); } catch { /* ignore quota */ }
  }
  let evoCache = loadEvoCache();

  // -------------------- UI PREFERENCES (per device) --------------------
  // Kept out of the collection store so they are not exported/imported.
  const PREFS_KEY = 'pokedexPrefsV1';
  function loadPrefs() {
    try { const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}'); return p && typeof p === 'object' ? p : {}; } catch { return {}; }
  }
  const prefs = loadPrefs();
  function savePrefs() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* ignore quota */ } }

  // The 4-variant game info is on by default; the preference is remembered
  // per device. The rule explanation is separate (behind its own "?" help).
  let gameModeOn = typeof prefs.gameMode === 'boolean' ? prefs.gameMode : true;

  // -------------------- API --------------------
  async function fetchJson(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res.json();
  }

  const detailCache = new Map();
  function detailCacheKey(lang, id) { return `${lang}|${id}`; }

  async function getCardDetail(id, lang = 'en') {
    const key = detailCacheKey(lang, id);
    if (detailCache.has(key)) return detailCache.get(key);
    const data = await fetchJson(`${API_BASE}/${encodeURIComponent(lang)}/cards/${encodeURIComponent(id)}`);
    detailCache.set(key, data);
    return data;
  }

  async function searchCardsByName(name, lang = 'en') {
    const q = encodeURIComponent(String(name || '').trim());
    if (!q) return [];
    return fetchJson(`${API_BASE}/${encodeURIComponent(lang)}/cards?name=${q}`);
  }

  async function searchCardsByIllustrator(illustrator, lang = 'en') {
    const q = encodeURIComponent(String(illustrator || '').trim());
    if (!q) return [];
    return fetchJson(`${API_BASE}/${encodeURIComponent(lang)}/cards?illustrator=${q}`);
  }

  async function getSet(setId, lang = 'en') {
    return fetchJson(`${API_BASE}/${encodeURIComponent(lang)}/sets/${encodeURIComponent(setId)}`);
  }

  // -------------------- CARD NORMALIZATION / GROUPING --------------------
  function pokemonKey(card) {
    const dex = dexNum(card);
    if (dex !== 99999) return `dex:${dex}`;
    return `name:${norm(card.name)}`;
  }
  function pokemonLabel(card) {
    const dex = dexNum(card);
    const prefix = dex !== 99999 ? `${padDex(dex)} ` : '';
    return prefix + (card.name || 'Unknown');
  }
  function mechanicSignature(card) {
    const attacks = Array.isArray(card.attacks) ? card.attacks : [];
    const abilities = Array.isArray(card.abilities) ? card.abilities : [];
    const parts = [];
    for (const ab of abilities) parts.push(`A:${norm(ab.type)}:${norm(ab.name)}:${norm(ab.effect)}`);
    for (const at of attacks) {
      const cost = Array.isArray(at.cost) ? at.cost.map(norm).join('+') : '';
      parts.push(`M:${norm(at.name)}:${cost}:${norm(at.damage)}:${norm(at.effect)}`);
    }
    if (!parts.length) return `base:${norm(card.name)}:${norm(card.stage)}:${norm(card.category||'pokemon')}`;
    return parts.sort().join('|');
  }
  function mechanicSummary(card) {
    const attacks = Array.isArray(card.attacks) ? card.attacks : [];
    const abilities = Array.isArray(card.abilities) ? card.abilities : [];
    const bits = [];
    abilities.forEach(a => bits.push(`[${a.type || 'Ability'}] ${a.name}`));
    attacks.forEach(a => bits.push(a.name + (a.damage ? ` (${a.damage})` : '')));
    return bits.length ? bits.join(' • ') : (card.category === 'Trainer' ? (card.trainerType || 'Trainer') : (card.category || 'No attacks/abilities listed'));
  }
  function cardReleaseDate(card) {
    const d = card?.set?.releaseDate || card?.releaseDate || '';
    const t = Date.parse(d);
    return Number.isFinite(t) ? t : Infinity;
  }

  function isMechanicVariantOwned(card) {
    const sig = mechanicSignature(card);
    const key = pokemonKey(card);
    for (const p of Object.values(store.printings || {})) {
      if (!isOwnedPrinting(p)) continue;
      if (pokemonKey(p) !== key) continue;
      if (mechanicSignature(p) === sig) return true;
    }
    return false;
  }

  function ownedPrintingsForMechanicVariant(card) {
    const sig = mechanicSignature(card);
    const key = pokemonKey(card);
    return Object.values(store.printings || {}).filter(p => isOwnedPrinting(p) && pokemonKey(p) === key && mechanicSignature(p) === sig);
  }

  function isOwnedPrinting(p) { return !!p && !!p.owned && (Number(p.qty) || 0) > 0; }
  function variantKeysFor(p) {
    const v = p.variants;
    if (Array.isArray(v)) return v.map(String);
    if (v && typeof v === 'object') return Object.keys(v).filter(k => v[k]);
    return [];
  }

  function normalizeCard(detail, lang = 'en') {
    const setInfo = detail.set || {};
    const id = detail.id || '';
    return {
      id,
      lang,
      dexId: Array.isArray(detail.dexId) ? detail.dexId : (detail.dexId != null ? [detail.dexId] : []),
      name: detail.name || 'Unknown',
      set: { id: setInfo.id || '', name: setInfo.name || '', cardCount: setInfo.cardCount || null, releaseDate: setInfo.releaseDate || '' },
      localId: String(detail.localId || ''),
      rarity: detail.rarity || '',
      types: detail.types || [],
      stage: detail.stage || '',
      hp: detail.hp || '',
      evolveFrom: detail.evolveFrom || '',
      image: detail.image ? `${detail.image}/high.webp` : (setInfo.id && detail.localId ? `https://assets.tcgdex.net/${lang}/${setInfo.id}/${detail.localId}/high.webp` : ''),
      attacks: (detail.attacks || []).map(a => ({ name:a.name||'', cost:a.cost||[], damage:a.damage||'', effect:a.effect||'' })),
      abilities: (detail.abilities || []).map(a => ({ name:a.name||'', type:a.type||'', effect:a.effect||'' })),
      regulationMark: detail.regulationMark || '',
      variants: detail.variants || null,
      illustrator: detail.illustrator || '',
      category: detail.category || '',
      trainerType: detail.trainerType || '',
    };
  }

  function ensurePrintingFromDetail(detail, source = 'manual', opts = {}) {
    const lang = opts.lang || detail.lang || 'en';
    const base = normalizeCard(detail, lang);
    if (!base.id) return null;
    const existing = store.printings[base.id];
    const markOwned = opts.markOwned !== false;
    if (existing) {
      const nextQty = markOwned ? Math.max(1, (Number(existing.qty) || 0) + (existing.owned ? 1 : 1)) : (Number(existing.qty) || 0);
      store.printings[base.id] = {
        ...existing, ...base,
        owned: markOwned ? true : existing.owned,
        qty: markOwned ? nextQty : existing.qty,
        ownedVariants: existing.ownedVariants || {},
        note: existing.note || '',
        addedAt: existing.addedAt || now(),
        source: existing.source || source,
      };
      if (store.printings[base.id].owned && (!store.printings[base.id].qty || store.printings[base.id].qty < 1)) store.printings[base.id].qty = 1;
    } else {
      const ownedVariants = {};
      const vks = variantKeysFor(base);
      if (vks.length && markOwned) ownedVariants[vks[0]] = true;
      store.printings[base.id] = { ...base, owned: !!markOwned, qty: markOwned ? 1 : 0, ownedVariants, note: '', addedAt: now(), source };
    }
    saveStore();
    return store.printings[base.id];
  }

  async function addPrintingById(id, lang = 'en', source = 'manual') {
    const detail = await getCardDetail(id, lang);
    return ensurePrintingFromDetail(detail, source, { markOwned: true, lang });
  }

  function setOwned(id, owned) {
    const p = store.printings[id];
    if (!p) return;
    p.owned = !!owned;
    if (p.owned && (!p.qty || p.qty < 1)) p.qty = 1;
    if (!p.owned) p.qty = 0;
    saveStore();
  }
  function adjustQty(id, delta) {
    const p = store.printings[id];
    if (!p) return;
    const next = Math.max(0, (Number(p.qty) || 0) + delta);
    p.qty = next;
    p.owned = next > 0;
    saveStore();
  }
  function removePrinting(id) {
    delete store.printings[id];
    saveStore();
  }

  // -------------------- EVOLUTION CHAINS (PokeAPI) --------------------
  function extractDexFromSpeciesUrl(url) {
    const m = String(url || '').match(/\/pokemon-species\/(\d+)\/?/);
    return m ? Number(m[1]) : null;
  }

  function walkChain(node, prefix, out) {
    const dex = extractDexFromSpeciesUrl(node?.species?.url);
    const name = node?.species?.name || '';
    const entry = { dex, name: prettyName(name), slug: name };
    const next = [...prefix, entry];
    const evolvesTo = Array.isArray(node?.evolves_to) ? node.evolves_to : [];
    if (!evolvesTo.length) {
      out.push(next);
    } else {
      for (const child of evolvesTo) walkChain(child, next, out);
    }
  }

  async function fetchEvolutionForDex(dex) {
    const n = Number(dex);
    if (!Number.isFinite(n) || n <= 0) return null;
    if (evoCache.byDex[n]) return evoCache.byDex[n];

    try {
      const species = await fetchJson(`${POKEAPI}/pokemon-species/${n}`);
      const chainUrl = species?.evolution_chain?.url;
      if (!chainUrl) return null;
      const chainIdMatch = String(chainUrl).match(/\/evolution-chain\/(\d+)\/?/);
      const chainId = chainIdMatch ? Number(chainIdMatch[1]) : null;

      let branches;
      if (chainId && evoCache.chainById[chainId]) {
        branches = evoCache.chainById[chainId];
      } else {
        const chainData = await fetchJson(chainUrl);
        const out = [];
        walkChain(chainData.chain, [], out);
        // out is array of branches, each branch is array of {dex,name,slug}
        branches = out.map(branch => branch.map(x => ({ dex: x.dex, name: x.name, slug: x.slug })));
        if (chainId) evoCache.chainById[chainId] = branches;
      }

      // For each pokemon in any branch, store its info.
      // A pokemon can appear in multiple branches (the root of a divergent chain appears in all).
      // For the pokemon itself, we store the "primary" branch context AND all branches it belongs to.
      const allDex = new Set();
      branches.forEach(b => b.forEach(x => { if (x.dex) allDex.add(x.dex); }));

      for (const d of allDex) {
        // Find which branches this dex appears in
        const memberBranches = branches.filter(b => b.some(x => x.dex === d));
        // For a divergent root (like eevee), memberBranches.length > 1 and it's at index 0 in all.
        // For a leaf (like vaporeon), it's in exactly 1 branch.
        // We store all branches so we can render.
        evoCache.byDex[d] = {
          chainId,
          dex: d,
          branches: memberBranches,
          // canonical single-branch for sorting: the first branch containing this dex
          primaryBranch: memberBranches[0] || [],
        };
      }
      saveEvoCache();
      return evoCache.byDex[n] || null;
    } catch (err) {
      console.warn('evo fetch failed for', n, err);
      return null;
    }
  }

  // Build a display-friendly evolution chain for a pokemon.
  // For divergent chains (eevee family), we show the root + the specific branch for this pokemon.
  // If this pokemon IS the divergent root, we show all branches.
  function getEvoDisplay(dex) {
    const n = Number(dex);
    const info = evoCache.byDex[n];
    if (!info) return null;
    const branches = info.branches || [];
    if (!branches.length) return null;

    // Is this pokemon the root of a divergent chain?
    const isRootOfDivergent = branches.length > 1 && branches.every(b => b[0]?.dex === n);

    if (isRootOfDivergent) {
      return { type: 'divergent-root', dex: n, branches };
    }

    // Otherwise find the branch that ends with or contains this pokemon as a non-root divergence point.
    // For a linear chain, just return the single branch.
    // For a pokemon in a divergent family (like vaporeon), return its specific branch.
    const branch = info.primaryBranch || branches[0];
    return { type: 'linear', dex: n, branch, branches };
  }

  // For sorting/grouping by evolution chain:
  // - "evolution chain (A-Z)" means group by the chain family, sorted alphabetically by the base (root) name.
  //   Within a family, show the base then stage 1/2 in order. Divergent branches are shown as separate sub-chains.
  // But the user said: "Evolution Sorting ... basic acting as their governing main category, then stage 1 and stage 2
  // seperating from there. Pokemon with divergent evolution chains like eevee will have to have their divergent
  // evolutionary chains categorized as seperate pokemon, so an umbreon and vaporeon would be fine to be in a party together"
  //
  // Interpretation: when viewing/sorting by evolution chain, group entries so that each "chain path" is a unit.
  // For Eevee: show "Eevee > Vaporeon" as one chain entry/group, "Eevee > Umbreon" as another, etc.
  // The base (Eevee) is the governing main category within that chain.
  //
  // For a simple linear chain like Bulbasaur>Ivysaur>Venusaur, that's one chain group.
  //
  // So the grouping key is: root slug + branch endpoint slug (for divergent) or just root slug (for linear).
  function getChainGroupKey(dex, name) {
    const n = Number(dex);
    const info = evoCache.byDex[n];
    if (!info || !info.branches || !info.branches.length) {
      // fallback: group by own name (no chain info)
      return { key: `solo:${norm(name)}`, rootName: name, rootDex: n || 99999, branchIndex: 0, sortName: norm(name) };
    }
    const branches = info.branches;
    const isRootOfDivergent = branches.length > 1 && branches.every(b => b[0]?.dex === n);

    if (isRootOfDivergent) {
      // The root itself: it belongs to the "family" but is not a specific branch endpoint.
      // We'll place it as its own group header context; but the user wants branches categorized separately.
      // We'll return a special key that means "root of divergent family".
      const rootName = info.primaryBranch?.[0]?.name || prettyName(name);
      return { key: `family-root:${n}`, rootName, rootDex: n, branchIndex: -1, sortName: norm(rootName), isDivergentRoot: true };
    }

    // Find the branch this pokemon belongs to.
    const branch = info.primaryBranch || branches[0];
    const root = branch[0] || { dex: n, name: prettyName(name) };
    const isLinear = branches.length === 1;

    if (isLinear) {
      return { key: `chain:${root.dex || norm(root.name)}`, rootName: root.name, rootDex: root.dex || 99999, branchIndex: 0, sortName: norm(root.name) };
    }

    // Divergent: key by root + this specific branch's terminal pokemon
    const terminal = branch[branch.length - 1] || branch[0];
    // But wait - what about the middle stages in a divergent branch? (rare, but possible in future)
    // Use the full branch path as key so all members of THIS branch group together.
    const branchKey = branch.map(x => x.dex || norm(x.name)).join('-');
    return { key: `branch:${root.dex || norm(root.name)}:${branchKey}`, rootName: root.name, rootDex: root.dex || 99999, branchIndex: 0, sortName: norm(root.name), branchTerminal: terminal.name };
  }

  // -------------------- DERIVED VIEW MODEL --------------------
  function getOwnedPrintings() {
    return Object.values(store.printings).filter(isOwnedPrinting);
  }

  function buildPokemonGroups() {
    // Group all printings by pokemon identity (dex or name)
    const byPokemon = new Map();
    for (const p of Object.values(store.printings)) {
      // Only include pokemon cards (not trainers/energy) in the pokemon collection view
      const cat = (p.category || '').toLowerCase();
      if (cat && cat !== 'pokemon') continue;
      const pk = pokemonKey(p);
      if (!byPokemon.has(pk)) {
        byPokemon.set(pk, {
          key: pk,
          dex: dexNum(p),
          name: p.name || 'Unknown',
          label: pokemonLabel(p),
          printings: [],
        });
      }
      byPokemon.get(pk).printings.push(p);
    }

    const groups = [...byPokemon.values()].map(g => {
      // mechanical variants
      const byMech = new Map();
      for (const p of g.printings) {
        const mk = mechanicSignature(p);
        if (!byMech.has(mk)) byMech.set(mk, { key: mk, printings: [], summary: mechanicSummary(p), representative: p });
        byMech.get(mk).printings.push(p);
      }
      const mechVariants = [...byMech.values()].map(m => {
        m.printings.sort((a,b) => String(a.set?.releaseDate||'').localeCompare(String(b.set?.releaseDate||'')) || String(a.localId).localeCompare(String(b.localId), undefined, {numeric:true}));
        m.ownedPrintings = m.printings.filter(isOwnedPrinting);
        m.owned = m.ownedPrintings.length > 0;
        m.totalCopies = m.printings.reduce((s,p) => s + (isOwnedPrinting(p) ? (Number(p.qty)||0) : 0), 0);
        const displayId = store.displayChoices[`${g.key}::${m.key}`] || store.displayChoices[g.key];
        m.display = m.printings.find(x => x.id === displayId && isOwnedPrinting(x)) || m.ownedPrintings[0] || m.printings[0];
        return m;
      });
      mechVariants.sort((a,b) => a.summary.localeCompare(b.summary));

      g.mechVariants = mechVariants;
      g.ownedVariantCount = mechVariants.filter(v => v.owned).length;
      g.totalVariantCount = mechVariants.length;
      g.ownedPrintingCount = g.printings.filter(isOwnedPrinting).length;
      g.totalCopies = g.printings.reduce((s,p) => s + (isOwnedPrinting(p) ? (Number(p.qty)||0) : 0), 0);
      g.isPlayable = g.ownedVariantCount >= RULE_TARGETS.playableCards;
      g.nearPlayable = !g.isPlayable && g.ownedVariantCount > 0;

      const displayId = store.displayChoices[g.key];
      g.display = g.printings.find(x => x.id === displayId && isOwnedPrinting(x))
        || g.mechVariants.find(v => v.display && isOwnedPrinting(v.display))?.display
        || g.printings.find(isOwnedPrinting)
        || g.printings[0];

      // evo info
      g.evo = (g.dex !== 99999) ? (evoCache.byDex[g.dex] || null) : null;
      g.chainInfo = getChainGroupKey(g.dex, g.name);
      g.gen = genForDex(g.dex);

      return g;
    });

    return groups;
  }

  function sortGroupsFlat(groups, mode) {
    const arr = [...groups];
    if (mode === 'az') {
      arr.sort((a,b) => a.name.localeCompare(b.name) || a.dex - b.dex);
    } else {
      // dex (default flat)
      arr.sort((a,b) => (a.dex - b.dex) || a.name.localeCompare(b.name));
    }
    return arr;
  }

  function buildEvolutionChainGroups(groups) {
    // Build chain groups for "Evolution chain (A-Z)" mode.
    // Each group is a "family" (root) containing one or more branches.
    // Divergent families produce multiple branch-groups, each shown separately,
    // with the basic/root as the governing header.
    //
    // Strategy:
    // 1. For each pokemon group, determine its chain family root.
    // 2. Cluster pokemon groups by family root.
    // 3. Within a family, if divergent, split into per-branch groups.
    // 4. Sort families alphabetically by root name.

    const familyMap = new Map(); // rootKey -> { rootDex, rootName, members: [group], branches: [] }

    for (const g of groups) {
      const info = g.chainInfo;
      const rootKey = (g.dex !== 99999 && info.rootDex !== 99999) ? `root:${info.rootDex}` : `root:${norm(info.rootName || g.name)}`;
      if (!familyMap.has(rootKey)) {
        familyMap.set(rootKey, {
          rootKey,
          rootDex: info.rootDex || g.dex,
          rootName: info.rootName || g.name,
          members: [],
        });
      }
      familyMap.get(rootKey).members.push(g);
    }

    const result = [];

    for (const family of familyMap.values()) {
      // Determine if this family is divergent based on evo cache
      const rootDex = family.rootDex;
      const evoInfo = (rootDex && rootDex !== 99999) ? evoCache.byDex[rootDex] : null;
      const branches = evoInfo?.branches || null;
      const isDivergent = branches && branches.length > 1 && branches.every(b => b[0]?.dex === rootDex);

      if (isDivergent) {
        // Create one group per branch. Each group shows the root + that branch's members that are owned.
        for (let bi = 0; bi < branches.length; bi++) {
          const branch = branches[bi];
          const branchDexSet = new Set(branch.map(x => x.dex).filter(Boolean));
          const members = family.members.filter(m => branchDexSet.has(m.dex));
          // A branch only counts when something beyond the shared root is owned:
          // Eevee appears in every eeveelution branch, which used to render a
          // phantom "Eevee → Espeon" group for Pokémon that aren't collected.
          if (!members.some(m => m.dex !== rootDex)) continue;
          // Sort members by position in branch
          members.sort((a,b) => {
            const ia = branch.findIndex(x => x.dex === a.dex);
            const ib = branch.findIndex(x => x.dex === b.dex);
            return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
          });
          const terminal = branch[branch.length - 1];
          const root = branch[0];
          // Label: "Eevee → Vaporeon" style
          const label = (terminal && terminal.dex !== root.dex)
            ? `${root.name} → ${terminal.name}`
            : root.name;
          result.push({
            key: `branch:${rootDex}:${bi}`,
            label,
            rootName: root.name,
            rootDex: rootDex,
            sortName: norm(root.name),
            branchLabel: terminal?.name || '',
            members,
            isDivergentBranch: true,
          });
        }

        // Also include any family members that weren't placed in a branch (shouldn't happen often)
        const placedDex = new Set();
        result.filter(r => r.rootDex === rootDex).forEach(r => r.members.forEach(m => placedDex.add(m.key)));
        const leftovers = family.members.filter(m => !placedDex.has(m.key));
        if (leftovers.length) {
          leftovers.sort((a,b) => a.dex - b.dex);
          result.push({
            key: `branch:${rootDex}:leftover`,
            label: family.rootName,
            rootName: family.rootName,
            rootDex: rootDex,
            sortName: norm(family.rootName),
            members: leftovers,
            isDivergentBranch: false,
          });
        }
      } else {
        // Linear or unknown chain: one group
        // Sort members by evolution stage order if we know it, else by dex
        const linearBranch = (evoInfo?.primaryBranch && evoInfo.primaryBranch.length) ? evoInfo.primaryBranch : null;
        const members = [...family.members];
        if (linearBranch) {
          members.sort((a,b) => {
            const ia = linearBranch.findIndex(x => x.dex === a.dex);
            const ib = linearBranch.findIndex(x => x.dex === b.dex);
            if (ia !== -1 && ib !== -1) return ia - ib;
            if (ia !== -1) return -1;
            if (ib !== -1) return 1;
            return a.dex - b.dex;
          });
        } else {
          // fallback: sort by stage hint then dex
          const stageOrder = { basic: 0, stage1: 1, stage2: 2, vmax: 3, vstar: 3, ex: 0, mega: 3 };
          members.sort((a,b) => {
            const sa = stageOrder[norm(a.display?.stage || a.printings[0]?.stage || '')] ?? 9;
            const sb = stageOrder[norm(b.display?.stage || b.printings[0]?.stage || '')] ?? 9;
            if (sa !== sb) return sa - sb;
            return a.dex - b.dex;
          });
        }

        const label = members.length > 1
          ? members.map(m => m.name).join(' → ')
          : (family.rootName || members[0]?.name || 'Unknown');
        result.push({
          key: family.rootKey,
          label,
          rootName: family.rootName,
          rootDex: family.rootDex,
          sortName: norm(family.rootName || label),
          members,
          isDivergentBranch: false,
        });
      }
    }

    // Sort groups alphabetically by root name, then by branch label
    result.sort((a,b) => (a.sortName || '').localeCompare(b.sortName || '') || (a.label || '').localeCompare(b.label || ''));
    return result;
  }

  // -------------------- STATE --------------------
  const ui = {
    tab: 'overview',
    selectedKey: null,
    collectionFilter: 'all',
    collectionQuery: '',
    collectionSort: 'evo-az', // evo-az | dex | az
    libraryLang: 'en',
    libraryMode: 'pokemon', // pokemon | set
    detailCards: { key: null, lang: 'en', cards: [], loading: false },
  };

  // -------------------- DOM REFS --------------------
  const els = {
    loginScene: $('loginScene'),
    dexScene: $('dexScene'),
    pokedexClosed: $('pokedexClosed'),
    loginForm: $('loginForm'),
    loginUser: $('loginUser'),
    loginPass: $('loginPass'),
    loginError: $('loginError'),
    loginLensBtn: $('loginLensBtn'),

    dexUserLabel: $('dexUserLabel'),
    dexClock: $('dexClock'),
    logoutBtn: $('logoutBtn'),
    cameraScanBtn: $('cameraScanBtn'),

    // overview
    gameModeToggle: $('gameModeToggle'),
    statOwnedPokemon: $('statOwnedPokemon'),
    statTotalCards: $('statTotalCards'),
    statPlayable: $('statPlayable'),
    statNearPlayable: $('statNearPlayable'),
    statUniquePrints: $('statUniquePrints'),
    statSetsTouched: $('statSetsTouched'),
    genBars: $('genBars'),
    setBars: $('setBars'),
    priorityList: $('priorityList'),

    // collection
    collectionFilterInput: $('collectionFilterInput'),
    collectionFilterSelect: $('collectionFilterSelect'),
    collectionSortSelect: $('collectionSortSelect'),
    collectionList: $('collectionList'),
    collectionCountLabel: $('collectionCountLabel'),

    // detail
    detailModal: $('detailModal'),
    detailModalBackdrop: $('detailModalBackdrop'),
    detailCloseBtn: $('detailCloseBtn'),
    detailDexNo: $('detailDexNo'),
    detailEmpty: $('detailEmpty'),
    detailContent: $('detailContent'),
    detailArt: $('detailArt'),
    detailArtEmpty: $('detailArtEmpty'),
    detailName: $('detailName'),
    detailMeta: $('detailMeta'),
    detailTypes: $('detailTypes'),
    detailProgressText: $('detailProgressText'),
    detailProgressState: $('detailProgressState'),
    detailProgressFill: $('detailProgressFill'),
    detailEvoChain: $('detailEvoChain'),
    detailVariants: $('detailVariants'),
    detailPrintings: $('detailPrintings'),
    detailCardLangSelect: $('detailCardLangSelect'),
    detailLoadCardsBtn: $('detailLoadCardsBtn'),
    detailCardsStatus: $('detailCardsStatus'),
    detailAllCards: $('detailAllCards'),

    // library
    libraryQueryInput: $('libraryQueryInput'),
    libraryActionBtn: $('libraryActionBtn'),
    libraryModePokemon: $('libraryModePokemon'),
    libraryModeSets: $('libraryModeSets'),
    libraryLangSelect: $('libraryLangSelect'),
    libraryStatus: $('libraryStatus'),
    libraryResults: $('libraryResults'),
    manualAddModal: $('manualAddModal'),
    manualAddBackdrop: $('manualAddBackdrop'),
    manualAddOpenBtn: $('manualAddOpenBtn'),
    manualAddCloseBtn: $('manualAddCloseBtn'),
    manualSetInput: $('manualSetInput'),
    manualNumInput: $('manualNumInput'),
    manualLangSelect: $('manualLangSelect'),
    manualAddBtn: $('manualAddBtn'),
    manualAddStatus: $('manualAddStatus'),

    // goals
    goalTypeSelect: $('goalTypeSelect'),
    goalTypeHint: $('goalTypeHint'),
    goalGenSelect: $('goalGenSelect'),
    goalSetInput: $('goalSetInput'),
    goalSpeciesInput: $('goalSpeciesInput'),
    goalArtistInput: $('goalArtistInput'),
    goalTeamTarget: $('goalTeamTarget'),
    goalCustomName: $('goalCustomName'),
    goalCustomTarget: $('goalCustomTarget'),
    goalAddBtn: $('goalAddBtn'),
    goalStatus: $('goalStatus'),
    goalsList: $('goalsList'),
    goalsPriorityList: $('goalsPriorityList'),
    goalsSetBars: $('goalsSetBars'),

    // scanner
    scannerDrawer: $('scannerDrawer'),
    scannerCloseBtn: $('scannerCloseBtn'),
    scanFabBtn: $('scanFabBtn'),
    scanSettingsBtn: $('scanSettingsBtn'),
    scanStartBtn: $('scanStartBtn'),
    scanCaptureBtn: $('scanCaptureBtn'),
    scanAutoBtn: $('scanAutoBtn'),
    scanVideo: $('scanVideo'),
    scanStatusBadge: $('scanStatusBadge'),
    scanStatus: $('scanStatus'),
    scanStageReport: $('scanStageReport'),
    scanPhotoInput: $('scanPhotoInput'),
    scanManualShortcutBtn: $('scanManualShortcutBtn'),
    scanLogList: $('scanLogList'),
    scanManualShortcutBtn: $('scanManualShortcutBtn'),
    scanLogList: $('scanLogList'),
    scanClearBtn: $('scanClearBtn'),
    scanSettingsModal: $('scanSettingsModal'),
    scanSettingsBackdrop: $('scanSettingsBackdrop'),
    scanSettingsCloseBtn: $('scanSettingsCloseBtn'),
    scanApiLangSelect: $('scanApiLangSelect'),
    scanOcrLangSelect: $('scanOcrLangSelect'),
    scanManualInput: $('scanManualInput'),
    scanManualBtn: $('scanManualBtn'),
    scanIndexStatus: $('scanIndexStatus'),
    scanOcrText: $('scanOcrText'),
    scanVerifyModal: $('scanVerifyModal'),
    scanVerifyBackdrop: $('scanVerifyBackdrop'),
    scanVerifyCloseBtn: $('scanVerifyCloseBtn'),
    scanVerifyCapture: $('scanVerifyCapture'),
    scanVerifyList: $('scanVerifyList'),
    scanVerifySearchInput: $('scanVerifySearchInput'),
    scanVerifySearchBtn: $('scanVerifySearchBtn'),
    scanVerifyAddBtn: $('scanVerifyAddBtn'),

    // footer
    exportBtn: $('exportBtn'),
    importInput: $('importInput'),
  };

  // -------------------- RENDERING --------------------
  function computeStats() {
    const groups = buildPokemonGroups();
    const ownedGroups = groups.filter(g => g.ownedPrintingCount > 0);
    const ownedPrintings = getOwnedPrintings();
    const totalCards = ownedPrintings.reduce((s, p) => s + (Number(p.qty) || 0), 0);
    const uniquePrints = ownedPrintings.length;
    const playable = ownedGroups.filter(g => g.isPlayable).length;
    const nearPlayable = ownedGroups.filter(g => g.nearPlayable).length;
    const setsTouched = new Set(ownedPrintings.map(p => p.set?.id).filter(Boolean)).size;
    return { groups, ownedGroups, ownedPrintings, totalCards, uniquePrints, playable, nearPlayable, setsTouched };
  }

  // Long explanatory copy is collapsed behind a small "?" in each section
  // header instead of being plastered over every card.
  let helpSeq = 0;
  function setupHelpToggles() {
    const containers = $$('.pd-card, .pd-modal-card, .scan-modal-card');
    for (const card of containers) {
      const helps = $$('.help-text, .goal-hint, .game-rule-note', card);
      if (!helps.length) continue;
      const head = card.querySelector('.pd-card-head, .pd-modal-head, .scan-modal-head');
      if (!head || head.querySelector('.help-toggle')) continue;
      helps.forEach(h => {
        h.classList.add('is-help-collapsed');
        if (!h.id) h.id = 'help-' + (++helpSeq);
      });
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'help-toggle';
      btn.textContent = '?';
      btn.title = 'Show help for this section';
      btn.setAttribute('aria-label', 'Show help for this section');
      btn.setAttribute('aria-expanded', 'false');
      const title = head.querySelector('.pd-card-title, .scan-modal-title');
      if (title) title.insertAdjacentElement('afterend', btn);
      else head.appendChild(btn);
      btn.addEventListener('click', () => {
        const open = btn.getAttribute('aria-expanded') === 'true';
        btn.setAttribute('aria-expanded', String(!open));
        helps.forEach(h => h.classList.toggle('is-help-collapsed', open));
      });
    }
  }

  // Show/hide the 4-variant game information (game stat tiles, priority list)
  // without touching the master-collecting parts. The rule explanation is
  // handled separately by the "?" help toggle.
  function applyGameMode() {
    $$('.game-only').forEach(el => el.classList.toggle('hidden', !gameModeOn));
    if (els.gameModeToggle) {
      els.gameModeToggle.textContent = `GAME MODE: ${gameModeOn ? 'ON' : 'OFF'}`;
      els.gameModeToggle.setAttribute('aria-pressed', String(gameModeOn));
    }
  }

  function renderOverview() {
    const { ownedGroups, ownedPrintings, totalCards, uniquePrints, playable, nearPlayable, setsTouched } = computeStats();

    els.statOwnedPokemon.textContent = String(ownedGroups.length);
    els.statTotalCards.textContent = String(totalCards);
    els.statPlayable.textContent = String(playable);
    els.statNearPlayable.textContent = String(nearPlayable);
    els.statUniquePrints.textContent = String(uniquePrints);
    els.statSetsTouched.textContent = String(setsTouched);

    renderGenBars(ownedGroups);
    renderSetBars(ownedPrintings);
    renderPriorityList(ownedGroups, els.priorityList);
    renderPriorityList(ownedGroups, els.goalsPriorityList);
    renderGoalsSetBars(ownedPrintings);
  }

  function renderGenBars(ownedGroups) {
    // Count unique owned pokemon per generation
    const counts = new Map();
    for (const g of GEN_RANGES) counts.set(g.gen, { ...g, owned: 0, total: g.end - g.start + 1 });
    let unknown = 0;
    for (const g of ownedGroups) {
      const gen = genForDex(g.dex);
      if (gen) counts.get(gen.gen).owned += 1;
      else unknown += 1;
    }
    const rows = [...counts.values()];
    const max = Math.max(1, ...rows.map(r => r.total));
    els.genBars.innerHTML = rows.map(r => {
      const pct = Math.round((r.owned / r.total) * 100);
      const barPct = Math.round((r.owned / max) * 100);
      return `
        <div class="bar-row">
          <div class="bar-label" title="${esc(r.label)}">${esc(r.label)}</div>
          <div class="bar-track"><div class="bar-fill ${pct >= 100 ? 'bar-fill-gold' : ''}" style="width:${barPct}%"></div></div>
          <div class="bar-value">${r.owned}/${r.total}</div>
        </div>`;
    }).join('') + (unknown ? `<div class="help-text" style="margin:6px 0 0;">+ ${unknown} unknown-gen Pokémon</div>` : '');
  }

  function renderSetBars(ownedPrintings) {
    const bySet = new Map();
    for (const p of ownedPrintings) {
      const id = p.set?.id || 'unknown';
      const name = p.set?.name || id || 'Unknown set';
      if (!bySet.has(id)) bySet.set(id, { id, name, count: 0, copies: 0, releaseDate: p.set?.releaseDate || '' });
      const s = bySet.get(id);
      s.count += 1;
      s.copies += (Number(p.qty) || 0);
    }
    const rows = [...bySet.values()].sort((a,b) => b.count - a.count || b.copies - a.copies || a.name.localeCompare(b.name)).slice(0, 10);
    if (!rows.length) {
      els.setBars.innerHTML = '<div class="empty-note">Add cards to see your set breakdown.</div>';
      return;
    }
    const max = Math.max(1, ...rows.map(r => r.count));
    els.setBars.innerHTML = rows.map(r => {
      const pct = Math.round((r.count / max) * 100);
      return `
        <div class="bar-row">
          <div class="bar-label" title="${esc(r.name)}">${esc(r.name)}</div>
          <div class="bar-track"><div class="bar-fill bar-fill-blue" style="width:${pct}%"></div></div>
          <div class="bar-value">${r.count} cards</div>
        </div>`;
    }).join('');
  }

  function renderGoalsSetBars(ownedPrintings) {
    if (!els.goalsSetBars) return;
    const bySet = new Map();
    for (const p of ownedPrintings) {
      const id = p.set?.id || 'unknown';
      const name = p.set?.name || id || 'Unknown set';
      if (!bySet.has(id)) bySet.set(id, { id, name, count: 0, total: p.set?.cardCount?.total || p.set?.cardCount || null, releaseDate: p.set?.releaseDate || '' });
      const s = bySet.get(id);
      s.count += 1;
      if (!s.total && p.set?.cardCount?.total) s.total = p.set.cardCount.total;
    }
    const rows = [...bySet.values()].sort((a,b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 12);
    if (!rows.length) {
      els.goalsSetBars.innerHTML = '<div class="empty-note">No set data yet.</div>';
      return;
    }
    els.goalsSetBars.innerHTML = rows.map(r => {
      const total = Number(r.total) || 0;
      const pct = total > 0 ? Math.min(100, Math.round((r.count / total) * 100)) : 100;
      const value = total > 0 ? `${r.count}/${total}` : `${r.count} owned`;
      return `
        <div class="bar-row">
          <div class="bar-label" title="${esc(r.name)}">${esc(r.name)}</div>
          <div class="bar-track"><div class="bar-fill ${total > 0 && r.count >= total ? 'bar-fill-gold' : 'bar-fill-blue'}" style="width:${pct}%"></div></div>
          <div class="bar-value">${value}</div>
        </div>`;
    }).join('');
  }

  function renderPriorityList(ownedGroups, container) {
    if (!container) return;
    const near = ownedGroups
      .filter(g => !g.isPlayable && g.ownedVariantCount > 0)
      .sort((a,b) => (b.ownedVariantCount - a.ownedVariantCount) || a.dex - b.dex || a.name.localeCompare(b.name))
      .slice(0, 10);

    if (!near.length) {
      container.innerHTML = '<div class="empty-note">No near-playable Pokémon yet. Add cards in the Library.</div>';
      return;
    }

    container.innerHTML = near.map(g => {
      const need = Math.max(0, RULE_TARGETS.playableCards - g.ownedVariantCount);
      const pct = Math.min(100, Math.round((g.ownedVariantCount / RULE_TARGETS.playableCards) * 100));
      return `
        <div class="priority-row">
          <div class="priority-name"><span>${esc(padDex(g.dex !== 99999 ? g.dex : '---'))}</span>${esc(g.name)}</div>
          <div class="priority-bar"><div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div></div>
          <div class="priority-count" title="Distinct ability variants owned toward the 4 needed to be playable">${g.ownedVariantCount}/4 • need ${need}</div>
        </div>`;
    }).join('');
  }

  function renderCollection() {
    const groups = buildPokemonGroups().filter(g => g.ownedPrintingCount > 0 || g.printings.length > 0);
    // Only show groups that have at least one owned printing in the "Collection" view
    let ownedGroups = groups.filter(g => g.ownedPrintingCount > 0);

    // Filter
    const q = norm(ui.collectionQuery);
    if (q) ownedGroups = ownedGroups.filter(g => norm(g.name).includes(q) || norm(g.label).includes(q) || String(g.dex) === q.replace('#',''));
    if (ui.collectionFilter === 'near') ownedGroups = ownedGroups.filter(g => g.nearPlayable);
    if (ui.collectionFilter === 'playable') ownedGroups = ownedGroups.filter(g => g.isPlayable);
    if (ui.collectionFilter === 'missing') ownedGroups = ownedGroups.filter(g => g.mechVariants.some(v => !v.owned));

    els.collectionCountLabel.textContent = `${ownedGroups.length} Pokémon`;

    if (!ownedGroups.length) {
      els.collectionList.innerHTML = '<div class="empty-note">No Pokémon match this view. Add cards in the <strong>Library</strong> tab, or clear your filter.</div>';
      renderDetail(null);
      return;
    }

    const sortMode = ui.collectionSort || 'evo-az';

    if (sortMode === 'evo-az') {
      const chainGroups = buildEvolutionChainGroups(ownedGroups);
      els.collectionList.innerHTML = chainGroups.map(cg => renderChainGroup(cg)).join('');
    } else {
      const flat = sortGroupsFlat(ownedGroups, sortMode);
      els.collectionList.innerHTML = `
        <div class="evo-group">
          <div class="evo-group-head">
            <span>${sortMode === 'az' ? 'A — Z' : 'POKÉDEX NUMBER'}</span>
            <span class="evo-group-count">${flat.length} Pokémon</span>
          </div>
          ${flat.map(g => renderPokeRow(g)).join('')}
        </div>`;
    }

    // Wire row clicks
    $$('.poke-row[data-key]', els.collectionList).forEach(row => {
      row.addEventListener('click', () => {
        ui.selectedKey = row.getAttribute('data-key');
        $$('.poke-row.selected', els.collectionList).forEach(r => r.classList.remove('selected'));
        row.classList.add('selected');
        const groupsAll = buildPokemonGroups();
        const g = groupsAll.find(x => x.key === ui.selectedKey);
        renderDetail(g || null);
        openDetailModal();
      });
      // Rows are divs with role="button"; make the keyboard actually work.
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); row.click(); }
      });
    });

    // Keep selection
    if (ui.selectedKey) {
      const sel = els.collectionList.querySelector(`.poke-row[data-key="${CSS.escape(ui.selectedKey)}"]`);
      if (sel) sel.classList.add('selected');
      const groupsAll = buildPokemonGroups();
      const g = groupsAll.find(x => x.key === ui.selectedKey);
      renderDetail(g || null);
    } else {
      renderDetail(null);
    }
  }

  function renderChainGroup(cg) {
    const count = cg.members.length;
    return `
      <div class="evo-group">
        <div class="evo-group-head">
          <span title="${esc(cg.label)}">${esc(cg.label)}</span>
          <span class="evo-group-count">${count}</span>
        </div>
        ${cg.members.map(g => renderPokeRow(g)).join('')}
      </div>`;
  }

  function renderPokeRow(g) {
    const dexLabel = g.dex !== 99999 ? padDex(g.dex) : '—';
    const thumb = spriteUrl(g.dex);
    const imgHtml = thumb
      ? `<img class="poke-row-thumb" src="${esc(thumb)}" alt="${esc(g.name)}" loading="lazy" />`
      : (g.display?.image ? `<img class="poke-row-thumb" src="${esc(g.display.image)}" alt="${esc(g.name)}" loading="lazy" />` : `<div class="poke-row-thumb-empty">?</div>`);

    const badgeTitle = 'Distinct ability variants owned toward the 4 needed to be playable';
    let badge = '';
    if (g.isPlayable) badge = `<span class="badge badge-playable" title="${badgeTitle}">PLAYABLE</span>`;
    else if (g.nearPlayable) badge = `<span class="badge badge-partial" title="${badgeTitle}">${g.ownedVariantCount}/4</span>`;
    else badge = `<span class="badge badge-missing" title="${badgeTitle}">0/4</span>`;

    const sub = `${g.ownedVariantCount}/${g.totalVariantCount} variants • ${g.totalCopies} card${g.totalCopies === 1 ? '' : 's'}`;

    return `
      <div class="poke-row ${ui.selectedKey === g.key ? 'selected' : ''}" data-key="${esc(g.key)}" role="button" tabindex="0">
        ${imgHtml}
        <div class="poke-row-main">
          <div class="poke-row-name">${esc(g.name)}</div>
          <div class="poke-row-sub">${esc(sub)}</div>
        </div>
        <div class="poke-row-right">
          <span class="poke-row-dex">${esc(dexLabel)}</span>
          ${badge}
        </div>
      </div>`;
  }

  function renderDetail(g) {
    if (!g) {
      els.detailDexNo.textContent = '---';
      els.detailEmpty.classList.remove('hidden');
      els.detailContent.classList.add('hidden');
      return;
    }

    els.detailDexNo.textContent = g.dex !== 99999 ? padDex(g.dex) : '—';
    els.detailEmpty.classList.add('hidden');
    els.detailContent.classList.remove('hidden');

    // Art
    const art = spriteUrl(g.dex) || g.display?.image || '';
    if (art) {
      els.detailArt.src = art;
      els.detailArt.alt = g.name;
      els.detailArt.style.display = 'block';
      els.detailArtEmpty.style.display = 'none';
      els.detailArtEmpty.textContent = '';
    } else {
      els.detailArt.removeAttribute('src');
      els.detailArt.style.display = 'none';
      els.detailArtEmpty.style.display = 'flex';
      els.detailArtEmpty.textContent = '?';
    }

    els.detailName.textContent = g.name;
    const gen = genForDex(g.dex);
    const metaParts = [];
    if (g.dex !== 99999) metaParts.push(padDex(g.dex));
    if (gen) metaParts.push(gen.label);
    metaParts.push(`${g.ownedPrintingCount} owned printing${g.ownedPrintingCount === 1 ? '' : 's'}`);
    els.detailMeta.textContent = metaParts.join(' • ');

    // Types
    const types = [...new Set(g.printings.flatMap(p => p.types || []))].filter(Boolean);
    els.detailTypes.innerHTML = types.map(t => `<span class="type-pill ${esc(typeClass(t))}">${esc(t)}</span>`).join('');

    // Progress
    const owned = g.ownedVariantCount;
    const target = RULE_TARGETS.playableCards;
    const pct = Math.min(100, Math.round((owned / target) * 100));
    els.detailProgressText.textContent = `${owned}/${target} cards`;
    els.detailProgressFill.style.width = pct + '%';
    els.detailProgressFill.classList.toggle('is-complete', g.isPlayable);
    if (g.isPlayable) {
      els.detailProgressState.className = 'badge badge-playable';
      els.detailProgressState.textContent = 'PLAYABLE';
    } else if (g.nearPlayable) {
      els.detailProgressState.className = 'badge badge-partial';
      els.detailProgressState.textContent = 'NEAR PLAYABLE';
    } else {
      els.detailProgressState.className = 'badge badge-missing';
      els.detailProgressState.textContent = 'NOT PLAYABLE';
    }

    renderDetailEvo(g);
    renderDetailVariants(g);
    renderDetailPrintings(g);

    // Card collection (all printings, missing/owned). Loaded on demand: the
    // browser only fetches details for up to 120 cards, which is a lot of
    // requests on a phone, so opening an entry no longer auto-downloads them.
    const selectedLang = String(els.detailCardLangSelect?.value || ui.detailCards.lang || 'en');
    const same = ui.detailCards.key === g.key && ui.detailCards.lang === selectedLang && Array.isArray(ui.detailCards.cards) && ui.detailCards.cards.length > 0;
    if (same) {
      renderDetailAllCards(g);
    } else {
      resetDetailCardsSection();
    }
  }

  function renderDetailEvo(g) {
    const evo = getEvoDisplay(g.dex);
    if (!evo) {
      // Try to show basic info from card data
      const evolveFrom = g.printings.find(p => p.evolveFrom)?.evolveFrom;
      const stage = g.printings.find(p => p.stage)?.stage;
      if (evolveFrom || stage) {
        els.detailEvoChain.innerHTML = `
          <div class="evo-node is-current">
            <div class="evo-node-name">${esc(g.name)}</div>
            <div class="evo-node-stage">${esc(stage || 'Pokémon')}</div>
          </div>
          <div class="help-text" style="margin:8px 0 0; width:100%;">${evolveFrom ? `Evolves from ${esc(evolveFrom)}.` : ''} Full chain data not loaded yet.</div>`;
      } else {
        els.detailEvoChain.innerHTML = '<div class="empty-note small">No evolution chain data available.</div>';
      }
      // Trigger async load
      if (g.dex !== 99999 && !evoCache.byDex[g.dex]) {
        fetchEvolutionForDex(g.dex).then(() => {
          // re-render if still selected
          if (ui.selectedKey === g.key) {
            const groups = buildPokemonGroups();
            const fresh = groups.find(x => x.key === g.key);
            if (fresh) renderDetailEvo(fresh);
          }
        });
      }
      return;
    }

    const groups = buildPokemonGroups();
    const ownedDexSet = new Set(groups.filter(x => x.ownedPrintingCount > 0).map(x => x.dex));

    if (evo.type === 'divergent-root') {
      // Show root, then each branch as a row
      const root = evo.branches[0]?.[0];
      const rootHtml = root ? renderEvoNode(root, g.dex, ownedDexSet) : '';
      const branchRows = evo.branches.map(branch => {
        // branch includes root at [0]; show rest
        const rest = branch.slice(1);
        if (!rest.length) return '';
        return `
          <div class="evo-branch-row">
            <span class="evo-arrow">→</span>
            ${rest.map((node, i) => `${i > 0 ? '<span class="evo-arrow">→</span>' : ''}${renderEvoNode(node, g.dex, ownedDexSet)}`).join('')}
          </div>`;
      }).join('');
      els.detailEvoChain.innerHTML = `
        <div class="evo-branch">
          <div class="evo-branch-row">${rootHtml}</div>
          ${branchRows}
        </div>`;
    } else {
      const branch = evo.branch || [];
      if (!branch.length) {
        els.detailEvoChain.innerHTML = '<div class="empty-note small">No evolution chain data.</div>';
        return;
      }
      els.detailEvoChain.innerHTML = branch.map((node, i) => {
        return `${i > 0 ? '<span class="evo-arrow">→</span>' : ''}${renderEvoNode(node, g.dex, ownedDexSet)}`;
      }).join('');
    }
  }

  function renderEvoNode(node, currentDex, ownedDexSet) {
    const isCurrent = Number(node.dex) === Number(currentDex);
    const isOwned = ownedDexSet.has(Number(node.dex));
    const img = spriteUrl(node.dex);
    const stage = ''; // PokeAPI doesn't give stage label here; keep simple
    return `
      <button type="button" class="evo-node ${isCurrent ? 'is-current' : ''} ${isOwned ? 'is-owned' : ''}" data-evo-dex="${esc(node.dex || '')}" title="${esc(node.name)}">
        ${img ? `<img class="evo-node-img" src="${esc(img)}" alt="${esc(node.name)}" loading="lazy" />` : `<div class="evo-node-img"></div>`}
        <div class="evo-node-name">${esc(node.name)}</div>
        ${stage ? `<div class="evo-node-stage">${esc(stage)}</div>` : ''}
      </button>`;
  }

  function renderDetailVariants(g) {
    if (!g.mechVariants.length) {
      els.detailVariants.innerHTML = '<div class="empty-note small">No variants.</div>';
      return;
    }
    els.detailVariants.innerHTML = g.mechVariants.map(v => {
      const owned = v.owned;
      const img = v.display?.image || '';
      return `
        <div class="variant-row ${owned ? 'is-owned' : ''}">
          ${img ? `<img class="variant-thumb" src="${esc(img)}" alt="" loading="lazy" />` : `<div class="variant-thumb"></div>`}
          <div class="variant-main">
            <div class="variant-title">${esc(v.summary)}</div>
            <div class="variant-sub">${v.printings.length} printing${v.printings.length === 1 ? '' : 's'} • ${owned ? `${v.totalCopies} cop${v.totalCopies === 1 ? 'y' : 'ies'} owned` : 'not owned'}</div>
          </div>
          <div class="variant-actions">
            ${owned ? '<span class="badge badge-owned">OWNED</span>' : '<span class="badge badge-missing">MISSING</span>'}
          </div>
        </div>`;
    }).join('');
  }

  function renderDetailPrintings(g) {
    if (!g.printings.length) {
      els.detailPrintings.innerHTML = '<div class="empty-note small">No printings.</div>';
      return;
    }
    // Show owned first, then unowned
    const sorted = [...g.printings].sort((a,b) => {
      const ao = isOwnedPrinting(a) ? 0 : 1;
      const bo = isOwnedPrinting(b) ? 0 : 1;
      if (ao !== bo) return ao - bo;
      return String(a.set?.releaseDate || '').localeCompare(String(b.set?.releaseDate || ''));
    });
    els.detailPrintings.innerHTML = sorted.map(p => {
      const owned = isOwnedPrinting(p);
      const info = setLabel(p);
      const img = cardImage(p);
      return `
        <div class="printing-row ${owned ? 'is-owned' : ''}">
          ${img ? `<img class="variant-thumb" src="${esc(img)}" alt="" loading="lazy" />` : `<div class="variant-thumb"></div>`}
          <div class="variant-main">
            <div class="variant-title">${esc(info.setName)} <span style="color:#6a6658;">#${esc(info.localId)}</span></div>
            <div class="variant-sub">${esc(info.year)} • ${esc(p.rarity || '—')} • ${esc(p.lang || 'en').toUpperCase()} • ${esc(p.id)}</div>
          </div>
          <div class="variant-actions">
            ${owned ? `
              <span class="badge badge-owned">x${Number(p.qty)||1}</span>
              <button class="mini-btn" data-action="qty-dec" data-id="${esc(p.id)}">-1</button>
              <button class="mini-btn" data-action="qty-inc" data-id="${esc(p.id)}">+1</button>
              <button class="mini-btn danger" data-action="remove-printing" data-id="${esc(p.id)}">REMOVE</button>
            ` : `
              <button class="mini-btn primary" data-action="add-printing" data-id="${esc(p.id)}" data-lang="${esc(p.lang||'en')}">ADD</button>
            `}
          </div>
        </div>`;
    }).join('');
  }


  function getSelectedGroup() {
    if (!ui.selectedKey) return null;
    const groups = buildPokemonGroups();
    return groups.find(x => x.key === ui.selectedKey) || null;
  }

  async function searchCardsForPokemonGroup(g, lang) {
    const l = lang || 'en';
    if (g && g.dex && g.dex !== 99999) {
      try {
        const r = await fetchJson(`${API_BASE}/${encodeURIComponent(l)}/cards?dexId=${encodeURIComponent(String(g.dex))}`);
        if (Array.isArray(r) && r.length) return r;
      } catch (_) { /* fallback */ }
    }
    return searchCardsByName(g ? g.name : '', l);
  }

  function resetDetailCardsSection() {
    ui.detailCards = { key: null, lang: (els.detailCardLangSelect?.value || 'en'), cards: [], loading: false };
    if (els.detailCardsStatus) els.detailCardsStatus.textContent = 'Not loaded.';
    if (els.detailAllCards) els.detailAllCards.innerHTML = '<div class="empty-note small">Press LOAD CARDS to see all printings for this Pokémon (and which ones you\u2019re missing).</div>';
  }

  async function loadDetailAllCards(force) {
    const g = getSelectedGroup();
    if (!g) return;
    const lang = String(els.detailCardLangSelect?.value || 'en');
    if (!force && ui.detailCards.key === g.key && ui.detailCards.lang === lang && Array.isArray(ui.detailCards.cards) && ui.detailCards.cards.length) {
      renderDetailAllCards(g);
      return;
    }
    if (ui.detailCards.loading) return;
    ui.detailCards.loading = true;
    ui.detailCards.key = g.key;
    ui.detailCards.lang = lang;
    if (els.detailCardsStatus) els.detailCardsStatus.textContent = `Loading ${lang.toUpperCase()} cards...`;
    if (els.detailAllCards) els.detailAllCards.innerHTML = '<div class="empty-note small">Loading cards from database...</div>';
    try {
      const results = await searchCardsForPokemonGroup(g, lang);
      let list = Array.isArray(results) ? results : [];
      // Fetch details for a reasonable number so we can show set/number/image/rules text; cap to avoid huge loads.
      const limited = list.slice(0, 120);
      if (els.detailCardsStatus) els.detailCardsStatus.textContent = `Found ${list.length} card(s). Loading details for ${limited.length}...`;
      const details = await mapLimit(limited, 6, async (c) => {
        try { return await getCardDetail(c.id, lang); } catch { return { ...c, _partial: true }; }
      });
      ui.detailCards.cards = details;
      ui.detailCards.loading = false;
      // only render if still on same pokemon/lang
      const current = getSelectedGroup();
      if (!current || current.key !== g.key) return;
      if (String(els.detailCardLangSelect?.value || lang) !== lang) return;
      if (els.detailCardsStatus) els.detailCardsStatus.textContent = `Showing ${details.length} of ${list.length} card(s) (${lang.toUpperCase()}).`;
      renderDetailAllCards(current);
    } catch (err) {
      console.error(err);
      ui.detailCards.loading = false;
      if (els.detailCardsStatus) els.detailCardsStatus.textContent = 'Load failed: ' + (err.message || err);
      if (els.detailAllCards) els.detailAllCards.innerHTML = '<div class="empty-note small">Could not load cards. Try again.</div>';
    }
  }

  function renderDetailAllCards(g) {
    if (!els.detailAllCards || !g) return;
    const lang = String(els.detailCardLangSelect?.value || ui.detailCards.lang || 'en');
    const fetched = Array.isArray(ui.detailCards.cards) ? ui.detailCards.cards : [];

    // Build map by id; include owned printings for this pokemon even if not in fetched results.
    const byId = new Map();
    for (const c of fetched) {
      if (c && c.id) byId.set(String(c.id), c);
    }
    for (const p of (g.printings || [])) {
      if (p && p.id && !byId.has(String(p.id))) byId.set(String(p.id), p);
    }

    const merged = [...byId.values()].sort((a,b) => {
      const ao = (store.printings[a.id] && isOwnedPrinting(store.printings[a.id])) ? 0 : 1;
      const bo = (store.printings[b.id] && isOwnedPrinting(store.printings[b.id])) ? 0 : 1;
      if (ao !== bo) return ao - bo;
      return String(a?.set?.releaseDate || '').localeCompare(String(b?.set?.releaseDate || '')) || String(a?.localId||'').localeCompare(String(b?.localId||''));
    });

    if (!merged.length) {
      els.detailAllCards.innerHTML = '<div class="empty-note small">No cards found for this Pok\u00e9mon in this language.</div>';
      return;
    }

    const ownedCount = merged.filter(c => store.printings[c.id] && isOwnedPrinting(store.printings[c.id])).length;
    const missingCount = merged.length - ownedCount;
    if (els.detailCardsStatus) {
      els.detailCardsStatus.textContent = `${merged.length} card(s): ${ownedCount} owned, ${missingCount} missing (${lang.toUpperCase()}).`;
    }

    els.detailAllCards.innerHTML = merged.map(card => {
      const id = String(card.id || '');
      const pStore = store.printings[id];
      const owned = !!(pStore && isOwnedPrinting(pStore));
      const setInfo = card.set || pStore?.set || {};
      const img = card.image ? `${card.image}/low.webp` : (setInfo.id && card.localId ? `https://assets.tcgdex.net/${lang}/${setInfo.id}/${card.localId}/low.webp` : (pStore?.image || ''));
      const year = setInfo.releaseDate ? String(setInfo.releaseDate).slice(0,4) : (pStore?.set?.releaseDate ? String(pStore.set.releaseDate).slice(0,4) : '');
      const mech = mechanicSummary(card.category ? card : (pStore || card));
      return `
        <div class="detail-card-row ${owned ? 'is-owned' : 'is-missing'}" data-card-id="${esc(id)}">
          ${img ? `<img class="search-card-img" src="${esc(img)}" alt="" loading="lazy" />` : `<div class="search-card-img"></div>`}
          <div class="search-card-meta">
            <div class="search-card-title">${esc(setInfo.name || setInfo.id || 'Set')} <span style="color:#6a6658;">#${esc(card.localId || pStore?.localId || '?')}</span></div>
            <div class="search-card-sub">${esc(year)} \u2022 ${esc(card.rarity || pStore?.rarity || '-')} \u2022 ${esc(mech).slice(0, 100)}</div>
            <div class="search-card-sub" style="opacity:.85;">${esc(id)}</div>
          </div>
          <div class="search-card-actions">
            ${owned
              ? `<span class="badge badge-owned">x${Number(pStore.qty)||1}</span>
                 <button class="mini-btn" data-daction="dec" data-id="${esc(id)}">-1</button>
                 <button class="mini-btn" data-daction="inc" data-id="${esc(id)}">+1</button>
                 <button class="mini-btn danger" data-daction="remove" data-id="${esc(id)}">REMOVE</button>`
              : `<span class="badge badge-missing">MISSING</span>
                 <button class="mini-btn primary" data-daction="add" data-id="${esc(id)}" data-lang="${esc(lang)}">ADD</button>`
            }
          </div>
        </div>`;
    }).join('');

    // Wire actions
    els.detailAllCards.querySelectorAll('[data-daction]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const action = btn.getAttribute('data-daction');
        const id = btn.getAttribute('data-id');
        const cardLang = btn.getAttribute('data-lang') || lang;
        if (action === 'inc') { adjustQty(id, 1); refreshAfterChange(); renderDetailAllCards(getSelectedGroup() || g); return; }
        if (action === 'dec') { adjustQty(id, -1); refreshAfterChange(); renderDetailAllCards(getSelectedGroup() || g); return; }
        if (action === 'remove') { removePrinting(id); refreshAfterChange(); renderDetailAllCards(getSelectedGroup() || g); return; }
        if (action === 'add') {
          btn.disabled = true; btn.textContent = '...';
          try {
            await addPrintingById(id, cardLang, 'detail-modal');
            refreshAfterChange();
            renderDetailAllCards(getSelectedGroup() || g);
          } catch (err) {
            console.error(err);
            btn.disabled = false; btn.textContent = 'ADD';
            alert('Could not add card: ' + (err.message || err));
          }
        }
      });
    });
  }
  // -------------------- NAV / TABS --------------------
  function showTab(tab) {
    ui.tab = tab;
    $$('.dex-tab').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === tab);
    });
    $$('.dex-panel').forEach(panel => {
      panel.classList.toggle('hidden', panel.id !== `panel-${tab}`);
    });
    // render on demand
    if (tab === 'overview') renderOverview();
    if (tab === 'collection') renderCollection();
    if (tab === 'goals') { renderGoals(); renderOverview(); }
    if (tab === 'library') { /* no-op */ }
  }

  function bindTabs() {
    $$('.dex-tab').forEach(btn => {
      btn.addEventListener('click', () => showTab(btn.getAttribute('data-tab')));
    });
  }

  // -------------------- LOGIN --------------------
  function isLoggedIn() {
    const v = localStorage.getItem(SESSION_KEY);
    if (!v) return false;
    if (v === '1') { // legacy session
      currentUser = 'damon';
      localStorage.setItem(SESSION_KEY, 'damon');
      return true;
    }
    if (ACCOUNTS[v]) {
      currentUser = v;
      return true;
    }
    return false;
  }
  function setLoggedIn(username) {
    if (username) {
      currentUser = username;
      localStorage.setItem(SESSION_KEY, username);
    } else {
      currentUser = null;
      localStorage.removeItem(SESSION_KEY);
    }
  }

  function showApp() {
    els.loginScene.classList.add('hidden');
    els.dexScene.classList.remove('hidden');
    const label = (ACCOUNTS[currentUser]?.label || currentUser || 'TRAINER').toUpperCase();
    els.dexUserLabel.textContent = `// ${label}`;
    startClock();
    showTab(ui.tab || 'overview');
    // preload evo data for owned pokemon in background
    preloadOwnedEvolution();
  }

  function showLogin() {
    stopCamera();
    els.dexScene.classList.add('hidden');
    els.loginScene.classList.remove('hidden');
    els.loginForm.reset();
    els.loginError.textContent = '';
    els.pokedexClosed.classList.remove('pokedex-opening');
  }

  async function handleLogin(e) {
    e.preventDefault();
    const user = String(els.loginUser.value || '').trim().toLowerCase();
    const pass = String(els.loginPass.value || '');
    const account = ACCOUNTS[user];
    if (account && pass === account.password) {
      els.loginError.textContent = '';
      setLoggedIn(user);
      // Animate the closed pokedex opening
      els.pokedexClosed.classList.add('pokedex-opening');
      await wait(520);
      showApp();
    } else {
      els.loginError.textContent = 'ACCESS DENIED. Check trainer ID and access code.';
      // small shake
      els.pokedexClosed.style.animation = 'none';
      els.pokedexClosed.offsetHeight; // reflow
      els.pokedexClosed.style.animation = '';
    }
  }

  function handleLogout() {
    setLoggedIn(null);
    showLogin();
  }

  function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

  // -------------------- CLOCK --------------------
  let clockTimer = null;
  function startClock() {
    stopClock();
    const tick = () => {
      const d = new Date();
      const hh = String(d.getHours()).padStart(2,'0');
      const mm = String(d.getMinutes()).padStart(2,'0');
      els.dexClock.textContent = `${hh}:${mm}`;
    };
    tick();
    clockTimer = setInterval(tick, 15000);
  }
  function stopClock() { if (clockTimer) { clearInterval(clockTimer); clockTimer = null; } }

  // -------------------- COLLECTION CONTROLS --------------------
  function bindCollectionControls() {
    els.collectionFilterInput.addEventListener('input', debounce((e) => {
      ui.collectionQuery = e.target.value || '';
      renderCollection();
    }, 180));
    els.collectionFilterSelect.addEventListener('change', (e) => {
      ui.collectionFilter = e.target.value;
      renderCollection();
    });
    els.collectionSortSelect.addEventListener('change', (e) => {
      ui.collectionSort = e.target.value;
      renderCollection();
    });
  }

  // -------------------- DETAIL ACTIONS --------------------
  function bindDetailActions() {
    // Event delegation for printing actions and evo node clicks
    document.addEventListener('click', async (e) => {
      const actionBtn = e.target.closest('[data-action]');
      if (actionBtn) {
        const action = actionBtn.getAttribute('data-action');
        const id = actionBtn.getAttribute('data-id');
        const lang = actionBtn.getAttribute('data-lang') || 'en';
        if (action === 'qty-inc') { adjustQty(id, 1); refreshAfterChange(); }
        else if (action === 'qty-dec') { adjustQty(id, -1); refreshAfterChange(); }
        else if (action === 'remove-printing') { removePrinting(id); refreshAfterChange(); }
        else if (action === 'add-printing') {
          try {
            actionBtn.disabled = true;
            await addPrintingById(id, lang, 'manual');
            refreshAfterChange();
          } catch (err) {
            alert('Could not add card: ' + (err.message || err));
          } finally { actionBtn.disabled = false; }
        }
        else if (action === 'lib-add') {
          // handled in library
        }
        return;
      }

      const evoNode = e.target.closest('.evo-node[data-evo-dex]');
      if (evoNode) {
        const dex = Number(evoNode.getAttribute('data-evo-dex'));
        if (!Number.isFinite(dex) || dex <= 0) return;
        // Find this pokemon in collection
        const groups = buildPokemonGroups();
        const target = groups.find(g => g.dex === dex);
        if (target) {
          ui.selectedKey = target.key;
          showTab('collection');
          renderCollection();
          renderDetail(target);
          openDetailModal();
          requestAnimationFrame(() => {
            const row = els.collectionList.querySelector(`.poke-row[data-key="${CSS.escape(target.key)}"]`);
            if (row) { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
          });
        } else {
          // Not in collection - offer to search it in library
          const name = evoNode.getAttribute('title') || '';
          if (name) {
            showTab('library');
            setLibraryMode('pokemon');
            els.libraryQueryInput.value = name;
            runLibrarySearch();
          }
        }
      }
    });
  }

  function refreshAfterChange() {
    renderOverview();
    if (ui.tab === 'collection') renderCollection();
    else if (ui.tab === 'goals') { renderGoals(); }
    else {
      // still refresh detail if visible
      if (ui.selectedKey) {
        const g = buildPokemonGroups().find(x => x.key === ui.selectedKey);
        if (g) renderDetail(g);
      }
    }
  }

  async function mapLimit(items, limit, fn) {
    const out = [];
    let i = 0;
    const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx], idx);
      }
    });
    await Promise.all(workers);
    return out;
  }

  // -------------------- LIBRARY: SEARCH --------------------
  async function runLibrarySearch() {
    const name = String(els.libraryQueryInput.value || '').trim();
    const lang = els.libraryLangSelect.value || 'en';
    if (!name) { els.libraryStatus.textContent = 'Enter a Pokémon name to search.'; return; }
    els.libraryStatus.textContent = `Searching ${lang.toUpperCase()} cards for "${name}"...`;
    els.libraryResults.innerHTML = '';
    try {
      const results = await searchCardsByName(name, lang);
      const list = Array.isArray(results) ? results : [];
      if (!list.length) {
        els.libraryStatus.textContent = `No cards found for "${name}" (${lang.toUpperCase()}). Try another language or spelling.`;
        return;
      }
      const limited = list.slice(0, 60);
      els.libraryStatus.textContent = `Found ${list.length} card(s). Loading details for ${limited.length}...`;
      const details = await mapLimit(limited, 6, async (c) => {
        try { return await getCardDetail(c.id, lang); } catch { return { ...c, _partial: true }; }
      });
      // Cache details in store as catalog entries? No - only store when added. But we need them for display.
      // Render results grouped by pokemon
      renderLibraryResults(details, lang, list.length);
      els.libraryResults.scrollTop = 0;
      els.libraryStatus.textContent = `Showing ${details.length} of ${list.length} result(s) (${lang.toUpperCase()}). Unique ability variants shown (earliest print). Tick "Owned?" to mark a variant as owned.`;
    } catch (err) {
      console.error(err);
      els.libraryStatus.textContent = `Search failed: ${err.message || err}`;
    }
  }

  function renderLibraryResults(details, lang, totalCount) {
    // Group by pokemon (dex/name)
    const byPokemon = new Map();
    for (const d of details) {
      const key = (Array.isArray(d.dexId) && d.dexId[0]) ? `dex:${d.dexId[0]}` : `name:${norm(d.name)}`;
      if (!byPokemon.has(key)) byPokemon.set(key, { key, name: d.name || 'Unknown', dex: (Array.isArray(d.dexId) && d.dexId[0]) || 99999, cards: [] });
      byPokemon.get(key).cards.push(d);
    }
    const groups = [...byPokemon.values()].sort((a,b) => a.dex - b.dex || a.name.localeCompare(b.name));

    els.libraryResults.innerHTML = groups.map(g => {
      const dexLabel = g.dex !== 99999 ? padDex(g.dex) : '';
      // Deduplicate by mechanical variant (abilities/attacks). Earliest print represents the variant.
      const byMech = new Map();
      for (const card of g.cards) {
        const sig = mechanicSignature(card);
        if (!byMech.has(sig)) byMech.set(sig, { sig, representative: card, printings: [] });
        byMech.get(sig).printings.push(card);
      }
      const variants = [...byMech.values()].map(v => {
        v.printings.sort((a,b) => cardReleaseDate(a) - cardReleaseDate(b) || String(a.id||'').localeCompare(String(b.id||'')));
        v.representative = v.printings[0] || v.representative;
        v.owned = isMechanicVariantOwned(v.representative);
        v.ownedCount = ownedPrintingsForMechanicVariant(v.representative).length;
        return v;
      }).sort((a,b) => {
        // Unowned first? keep stable by earliest release then name
        return cardReleaseDate(a.representative) - cardReleaseDate(b.representative) || mechanicSummary(a.representative).localeCompare(mechanicSummary(b.representative));
      });

      return `
        <div class="search-pokemon-group">
          <div class="search-pokemon-head">
            <div>
              <div class="search-pokemon-name">${esc(g.name)} <span style="color:#6a6658;font-weight:700;">${esc(dexLabel)}</span></div>
              <div class="search-pokemon-sub">${variants.length} unique ability variant${variants.length === 1 ? '' : 's'} (${g.cards.length} printing${g.cards.length === 1 ? '' : 's'} found) • earliest print shown</div>
            </div>
          </div>
          <div class="search-printings">
            ${variants.map(v => renderLibraryCardRow(v.representative, lang, { variantOwned: v.owned, ownedCount: v.ownedCount, printCount: v.printings.length })).join('')}
          </div>
        </div>`;
    }).join('');

    // Wire add buttons
    $$('.lib-add-btn', els.libraryResults).forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const cardLang = btn.getAttribute('data-lang') || lang;
        btn.disabled = true;
        btn.textContent = '...';
        try {
          await addPrintingById(id, cardLang, 'library');
          btn.textContent = 'ADD +1';
          btn.classList.remove('primary');
          const row = btn.closest('.search-printing-row');
          if (row) {
            row.classList.add('in-collection');
            const badge = row.querySelector('.lib-owned-badge');
            if (badge) { badge.textContent = 'OWNED'; badge.style.display = ''; }
            const cb = row.querySelector('.own-check-input');
            if (cb) cb.checked = true;
            const lbl = row.querySelector('.own-check-label');
            if (lbl) lbl.textContent = 'Owned';
            const wrap = row.querySelector('.own-check');
            if (wrap) wrap.classList.add('owned');
          }
          refreshAfterChange();
        } catch (err) {
          console.error(err);
          btn.textContent = 'ERR';
          btn.disabled = false;
          setTimeout(() => { btn.textContent = 'ADD'; }, 1200);
        }
      });
    });

    // Wire owned checkboxes (fast toggle)
    $$('.own-check-input', els.libraryResults).forEach(cb => {
      cb.addEventListener('change', async () => {
        const id = cb.getAttribute('data-id');
        const cardLang = cb.getAttribute('data-lang') || lang;
        const row = cb.closest('.search-printing-row');
        const label = row ? row.querySelector('.own-check-label') : null;
        const wrap = row ? row.querySelector('.own-check') : null;
        const badge = row ? row.querySelector('.lib-owned-badge') : null;
        const addBtn = row ? row.querySelector('.lib-add-btn') : null;

        if (cb.checked) {
          cb.disabled = true;
          if (label) label.textContent = '...';
          try {
            await addPrintingById(id, cardLang, 'library');
            if (row) row.classList.add('in-collection');
            if (wrap) wrap.classList.add('owned');
            if (label) label.textContent = 'Owned';
            if (badge) { badge.textContent = 'OWNED'; badge.style.display = ''; }
            if (addBtn) { addBtn.textContent = 'ADD +1'; addBtn.classList.remove('primary'); }
            refreshAfterChange();
          } catch (err) {
            console.error(err);
            cb.checked = false;
            if (label) label.textContent = 'Owned?';
            alert('Could not add card: ' + (err.message || err));
          } finally {
            cb.disabled = false;
          }
        } else {
          // Unmark this printing; also clear other owned printings of same mechanic variant.
          try {
            const detail = store.printings[id] || await getCardDetail(id, cardLang).catch(() => null);
            if (detail) {
              const sig = mechanicSignature(detail);
              for (const p of Object.values(store.printings)) {
                if (!p || !isOwnedPrinting(p)) continue;
                const samePokemon = ((Array.isArray(p.dexId) && p.dexId[0]) && (Array.isArray(detail.dexId) && detail.dexId[0]))
                  ? p.dexId[0] === detail.dexId[0]
                  : norm(p.name) === norm(detail.name);
                if (samePokemon && mechanicSignature(p) === sig) {
                  setOwned(p.id, false);
                }
              }
            }
            if (store.printings[id]) setOwned(id, false);
          } catch (e) {
            if (store.printings[id]) setOwned(id, false);
          }
          if (row) row.classList.remove('in-collection');
          if (wrap) wrap.classList.remove('owned');
          if (label) label.textContent = 'Owned?';
          if (badge) { badge.textContent = ''; badge.style.display = 'none'; }
          if (addBtn) { addBtn.textContent = 'ADD'; addBtn.classList.add('primary'); }
          refreshAfterChange();
        }
      });
    });
  }

  function renderLibraryCardRow(card, lang, opts = {}) {
    const id = card.id;
    const exactOwned = !!(store.printings[id] && isOwnedPrinting(store.printings[id]));
    const variantOwned = !!opts.variantOwned || isMechanicVariantOwned(card);
    const inCollection = exactOwned || variantOwned;
    const setInfo = card.set || {};
    const img = card.image ? `${card.image}/low.webp` : (setInfo.id && card.localId ? `https://assets.tcgdex.net/${lang}/${setInfo.id}/${card.localId}/low.webp` : '');
    const year = setInfo.releaseDate ? String(setInfo.releaseDate).slice(0,4) : '';
    const mech = mechanicSummary(card);
    const printCount = Number(opts.printCount || 0);
    const ownedCount = Number(opts.ownedCount || 0);
    const printNote = printCount > 1 ? ` • ${printCount} reprints` : '';
    const ownedNote = ownedCount > 0 ? ` • ${ownedCount} owned copy record${ownedCount === 1 ? '' : 's'}` : '';
    return `
      <div class="search-printing-row ${inCollection ? 'in-collection' : ''}" data-card-id="${esc(id)}" data-lang="${esc(lang)}">
        <label class="own-check ${inCollection ? 'owned' : ''}" title="Mark as owned / not owned">
          <input type="checkbox" class="own-check-input" data-id="${esc(id)}" data-lang="${esc(lang)}" ${inCollection ? 'checked' : ''} />
          <span class="own-check-label">${inCollection ? 'Owned' : 'Owned?'}</span>
        </label>
        ${img ? `<img class="search-card-img" src="${esc(img)}" alt="" loading="lazy" />` : `<div class="search-card-img"></div>`}
        <div class="search-card-meta">
          <div class="search-card-title">${esc(setInfo.name || setInfo.id || 'Set')} #${esc(card.localId || '?')}</div>
          <div class="search-card-sub">${esc(year)} • ${esc(card.rarity || '-')} • ${esc(mech).slice(0, 90)}${esc(printNote)}${esc(ownedNote)}</div>
        </div>
        <div class="search-card-actions">
          <span class="badge badge-owned lib-owned-badge" style="${inCollection ? '' : 'display:none;'}">${inCollection ? 'OWNED' : ''}</span>
          <button class="mini-btn ${inCollection ? '' : 'primary'} lib-add-btn" data-id="${esc(id)}" data-lang="${esc(lang)}">${inCollection ? 'ADD +1' : 'ADD'}</button>
        </div>
      </div>`;
  }

  // -------------------- LIBRARY: MANUAL ADD --------------------
  function openManualAddModal() {
    if (!els.manualAddModal) return;
    els.manualAddModal.classList.remove('hidden');
    els.manualAddModal.setAttribute('aria-hidden', 'false');
    els.manualSetInput.focus();
  }
  function closeManualAddModal() {
    if (!els.manualAddModal) return;
    els.manualAddModal.classList.add('hidden');
    els.manualAddModal.setAttribute('aria-hidden', 'true');
  }

  async function runManualAdd() {
    const setId = String(els.manualSetInput.value || '').trim().toLowerCase();
    const num = String(els.manualNumInput.value || '').trim();
    const lang = els.manualLangSelect.value || 'en';
    if (!setId || !num) { els.manualAddStatus.textContent = 'Enter both set ID and card number.'; return; }
    els.manualAddStatus.textContent = 'Looking up ' + setId + '-' + num + ' across languages...';
    try {
      const { printing: p, id, lang: usedLang } = await resolveCardIdAcrossLangs(setId, num, lang);
      els.manualAddStatus.textContent = 'Added: ' + p.name + ' (' + (p.set?.name || setId) + ' #' + p.localId + ') [' + usedLang.toUpperCase() + ', ' + id + ']';
      els.manualNumInput.value = '';
      refreshAfterChange();
    } catch (err) {
      console.error(err);
      els.manualAddStatus.textContent = 'Could not find "' + setId + '-' + num + '". Tried ' + lang.toUpperCase() + '/EN/JA/KO/ZH-TW. Check set ID and number.';
    }
  }

  // -------------------- LIBRARY: SET BROWSE --------------------
  async function runSetBrowse() {
    const setId = String(els.libraryQueryInput.value || '').trim().toLowerCase();
    const lang = els.libraryLangSelect.value || 'en';
    if (!setId) { els.libraryStatus.textContent = 'Enter a set ID.'; return; }
    els.libraryStatus.textContent = 'Loading set ' + setId + ' (' + lang.toUpperCase() + ')...';
    els.libraryResults.innerHTML = '';
    try {
      let usedLang = lang;
      let setData = await getSet(setId, lang);
      let cards = Array.isArray(setData.cards) ? setData.cards : [];
      if (!cards.length) {
        const fallbacks = langFallbackOrder(lang).filter(l => l !== lang);
        for (const fb of fallbacks) {
          els.libraryStatus.textContent = 'No cards in ' + lang.toUpperCase() + ' for "' + setId + '", trying ' + fb.toUpperCase() + '...';
          try {
            const fbData = await getSet(setId, fb);
            const fbCards = Array.isArray(fbData.cards) ? fbData.cards : [];
            if (fbCards.length) { setData = fbData; cards = fbCards; usedLang = fb; break; }
          } catch (_) { /* keep trying */ }
        }
      }
      if (!cards.length) {
        els.libraryStatus.textContent = 'Set "' + setId + '" has no cards in TCGdex for ' + lang.toUpperCase() + ' (also tried JA/EN fallbacks).';
        return;
      }
      // Count owned
      const ownedCount = cards.filter(c => store.printings[c.id] && isOwnedPrinting(store.printings[c.id])).length;
      const total = setData.cardCount?.total || cards.length;
      els.libraryStatus.textContent = '';

      els.libraryResults.innerHTML = `
        <div class="set-browse-header">
          <div>
            <div class="set-browse-name">${esc(setData.name || setId)} <span style="color:#6a6658;font-weight:700;">(${esc(setId)})</span></div>
            <div class="search-pokemon-sub">${esc(String(setData.releaseDate || '').slice(0,4) || '')} • ${cards.length} cards • source: ${usedLang.toUpperCase()}</div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            <div class="set-browse-progress" id="setBrowseProgress">${ownedCount}/${total} owned</div>
            <button class="mini-btn primary" id="setAddAllBtn" type="button">ADD ALL UNOWNED</button>
          </div>
        </div>
        ${cards.map(card => renderSetBrowseRow(card, usedLang, setData)).join('')}
      `;
      els.libraryResults.scrollTop = 0;

      $$('.set-add-btn', els.libraryResults).forEach(btn => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          const cardLang = btn.getAttribute('data-lang') || lang;
          btn.disabled = true;
          btn.textContent = '...';
          try {
            await addPrintingById(id, cardLang, 'set-browse');
            btn.textContent = 'ADDED';
            btn.classList.remove('primary');
            const row = btn.closest('.search-printing-row');
            if (row) row.classList.add('in-collection');
            // Keep the "x/y owned" counter in sync without reloading the set.
            const prog = document.getElementById('setBrowseProgress');
            if (prog) {
              const m = prog.textContent.match(/(\d+)\s*\/\s*(\d+)/);
              const owned = els.libraryResults.querySelectorAll('.search-printing-row.in-collection').length;
              if (m) prog.textContent = `${owned}/${m[2]} owned`;
            }
            refreshAfterChange();
          } catch (err) {
            console.error(err);
            btn.textContent = 'ERR';
            btn.disabled = false;
          }
        });
      });

      const addAllBtn = document.getElementById('setAddAllBtn');
      if (addAllBtn) {
        addAllBtn.addEventListener('click', async () => {
          const unowned = cards.filter(c => !(store.printings[c.id] && isOwnedPrinting(store.printings[c.id])));
          if (!unowned.length) { addAllBtn.textContent = 'ALL OWNED'; return; }
          if (!confirm('Add ' + unowned.length + ' unowned cards from this set to your collection?')) return;
          addAllBtn.disabled = true;
          let done = 0;
          for (const card of unowned) {
            try { await addPrintingById(card.id, usedLang, 'set-bulk'); done++; } catch (e) { console.warn('bulk add failed', card.id, e); }
            addAllBtn.textContent = 'ADDING ' + done + '/' + unowned.length;
          }
          addAllBtn.textContent = 'DONE (' + done + ')';
          refreshAfterChange();
          // refresh browse view to show owned states
          runSetBrowse();
        });
      }
    } catch (err) {
      console.error(err);
      els.libraryStatus.textContent = `Could not load set "${setId}": ${err.message || err}`;
    }
  }

  function renderSetBrowseRow(card, lang, setData) {
    const id = card.id;
    const inCollection = !!(store.printings[id] && isOwnedPrinting(store.printings[id]));
    const img = card.image ? `${card.image}/low.webp` : '';
    return `
      <div class="search-printing-row ${inCollection ? 'in-collection' : ''}">
        ${img ? `<img class="search-card-img" src="${esc(img)}" alt="" loading="lazy" />` : `<div class="search-card-img"></div>`}
        <div class="search-card-meta">
          <div class="search-card-title">#${esc(card.localId || '?')} ${esc(card.name || '')}</div>
          <div class="search-card-sub">${esc(setData.name || '')} • ${esc(card.rarity || '—')}</div>
        </div>
        <div class="search-card-actions">
          ${inCollection ? '<span class="badge badge-owned">OWNED</span>' : ''}
          <button class="mini-btn primary set-add-btn" data-id="${esc(id)}" data-lang="${esc(lang)}">${inCollection ? 'ADD +1' : 'ADD'}</button>
        </div>
      </div>`;
  }

  function setLibraryMode(mode) {
    ui.libraryMode = mode === 'set' ? 'set' : 'pokemon';
    const isSet = ui.libraryMode === 'set';
    els.libraryModePokemon.classList.toggle('active', !isSet);
    els.libraryModeSets.classList.toggle('active', isSet);
    els.libraryModePokemon.setAttribute('aria-pressed', String(!isSet));
    els.libraryModeSets.setAttribute('aria-pressed', String(isSet));
    els.libraryQueryInput.placeholder = isSet ? 'Set ID (e.g. sv2a)' : 'Search Pokémon name...';
    els.libraryActionBtn.textContent = isSet ? 'LOAD SET' : 'SEARCH';
  }

  function runLibraryAction() {
    if (ui.libraryMode === 'set') runSetBrowse();
    else runLibrarySearch();
  }

  function bindLibrary() {
    setLibraryMode(ui.libraryMode);
    els.libraryModePokemon.addEventListener('click', () => setLibraryMode('pokemon'));
    els.libraryModeSets.addEventListener('click', () => setLibraryMode('set'));
    els.libraryActionBtn.addEventListener('click', runLibraryAction);
    els.libraryQueryInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') runLibraryAction(); });

    // Manual add modal
    els.manualAddOpenBtn.addEventListener('click', openManualAddModal);
    els.manualAddCloseBtn.addEventListener('click', closeManualAddModal);
    els.manualAddBackdrop.addEventListener('click', closeManualAddModal);
    els.manualAddBtn.addEventListener('click', runManualAdd);
    els.manualNumInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') runManualAdd(); });
    els.manualSetInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') els.manualNumInput.focus(); });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (els.manualAddModal && !els.manualAddModal.classList.contains('hidden')) closeManualAddModal();
    });
  }

  // -------------------- GOALS --------------------
  const GOAL_TYPE_HINTS = {
    generation: 'Counts unique Pokémon owned in one generation (e.g. 2/151 for Kanto).',
    livingdex: 'The classic living dex binder: one card for every species (1025).',
    set: 'Counts every owned printing in one set against its total card count - a master set.',
    species: 'Counts every English printing you own of one Pokémon against its full English checklist.',
    langrun: 'Needs at least one card of one Pokémon in each of the 4 main languages (EN/JA/KO/ZH-TW).',
    artist: 'Counts English printings illustrated by one artist against their full English catalogue.',
    team: 'Counts PLAYABLE Pokémon (4 ability variants owned) toward a team size - the game mode.',
    custom: 'A simple counter you name and step up or down yourself.',
  };

  function updateGoalTypeFields() {
    const t = els.goalTypeSelect.value;
    els.goalGenSelect.classList.toggle('hidden', t !== 'generation');
    els.goalSetInput.classList.toggle('hidden', t !== 'set');
    els.goalSpeciesInput.classList.toggle('hidden', !(t === 'species' || t === 'langrun'));
    els.goalArtistInput.classList.toggle('hidden', t !== 'artist');
    els.goalTeamTarget.classList.toggle('hidden', t !== 'team');
    els.goalCustomName.classList.toggle('hidden', t !== 'custom');
    els.goalCustomTarget.classList.toggle('hidden', t !== 'custom');
    if (els.goalTypeHint) els.goalTypeHint.textContent = GOAL_TYPE_HINTS[t] || '';
  }

  function bindGoals() {
    els.goalTypeSelect.addEventListener('change', updateGoalTypeFields);
    updateGoalTypeFields();

    els.goalAddBtn.addEventListener('click', async () => {
      const type = els.goalTypeSelect.value;
      try {
        if (type === 'generation') {
          const gen = Number(els.goalGenSelect.value);
          const gdef = GEN_RANGES.find(x => x.gen === gen);
          if (!gdef) return;
          // avoid duplicate
          if (store.goals.some(g => g.type === 'generation' && g.gen === gen)) {
            els.goalStatus.textContent = `Goal for ${gdef.label} already exists.`;
            return;
          }
          store.goals.push({
            id: uid(), type: 'generation', gen,
            name: `${gdef.label} - Complete Generation`,
            target: gdef.end - gdef.start + 1,
            createdAt: now(),
          });
          saveStore();
          els.goalStatus.textContent = `Added goal: ${gdef.label}.`;
          renderGoals();
        } else if (type === 'set') {
          const setId = String(els.goalSetInput.value || '').trim().toLowerCase();
          if (!setId) { els.goalStatus.textContent = 'Enter a set ID.'; return; }
          if (store.goals.some(g => g.type === 'set' && g.setId === setId)) {
            els.goalStatus.textContent = `Goal for set "${setId}" already exists.`;
            return;
          }
          els.goalStatus.textContent = `Loading set ${setId}...`;
          let setData = null;
          try { setData = await getSet(setId, 'en'); } catch { /* ignore */ }
          const total = setData?.cardCount?.total || setData?.cardCount?.official || (Array.isArray(setData?.cards) ? setData.cards.length : 0) || 0;
          const name = setData?.name || setId.toUpperCase();
          store.goals.push({
            id: uid(), type: 'set', setId,
            name: `${name} - Master Set`,
            target: total || 1,
            setName: name,
            createdAt: now(),
          });
          saveStore();
          els.goalStatus.textContent = `Added goal: ${name} master set.`;
          els.goalSetInput.value = '';
          renderGoals();
        } else if (type === 'livingdex') {
          if (store.goals.some(g => g.type === 'livingdex')) {
            els.goalStatus.textContent = 'A Living Dex goal already exists.';
            return;
          }
          store.goals.push({ id: uid(), type: 'livingdex', name: 'Living Dex - All Species', target: 1025, createdAt: now() });
          saveStore();
          els.goalStatus.textContent = 'Added goal: Living Dex.';
          renderGoals();
        } else if (type === 'species' || type === 'langrun') {
          const q = String(els.goalSpeciesInput.value || '').trim();
          if (!q) { els.goalStatus.textContent = 'Enter a Pokémon name.'; return; }
          els.goalStatus.textContent = `Looking up "${q}"...`;
          const results = await searchCardsByName(q, 'en');
          if (!Array.isArray(results) || !results.length) {
            els.goalStatus.textContent = `No English cards found for "${q}".`;
            return;
          }
          const first = await getCardDetail(results[0].id, 'en');
          const dex = Array.isArray(first.dexId) ? first.dexId[0] : first.dexId;
          if (!dex) { els.goalStatus.textContent = `"${q}" did not resolve to a Pokémon.`; return; }
          const speciesName = first.name || q;
          if (type === 'species') {
            if (store.goals.some(g => g.type === 'species' && g.dex === dex)) {
              els.goalStatus.textContent = `A card goal for ${speciesName} already exists.`;
              return;
            }
            store.goals.push({ id: uid(), type: 'species', dex, name: `${speciesName} - Every Card (English)`, target: results.length, createdAt: now() });
            els.goalStatus.textContent = `Added goal: ${speciesName} - ${results.length} English printings.`;
          } else {
            if (store.goals.some(g => g.type === 'langrun' && g.dex === dex)) {
              els.goalStatus.textContent = `A language goal for ${speciesName} already exists.`;
              return;
            }
            store.goals.push({ id: uid(), type: 'langrun', dex, name: `${speciesName} - Every Language`, target: 4, createdAt: now() });
            els.goalStatus.textContent = `Added goal: ${speciesName} in every language.`;
          }
          els.goalSpeciesInput.value = '';
          renderGoals();
        } else if (type === 'artist') {
          const artist = String(els.goalArtistInput.value || '').trim();
          if (!artist) { els.goalStatus.textContent = 'Enter an illustrator name.'; return; }
          const artistKey = norm(artist);
          if (store.goals.some(g => g.type === 'artist' && g.artistKey === artistKey)) {
            els.goalStatus.textContent = `A goal for ${artist} already exists.`;
            return;
          }
          els.goalStatus.textContent = `Counting English cards by ${artist}...`;
          const results = await searchCardsByIllustrator(artist, 'en');
          if (!Array.isArray(results) || !results.length) {
            els.goalStatus.textContent = `No English cards found by "${artist}". Check the spelling.`;
            return;
          }
          store.goals.push({ id: uid(), type: 'artist', artist, artistKey, name: `${artist} - Artist Collection`, target: results.length, createdAt: now() });
          saveStore();
          els.goalStatus.textContent = `Added goal: ${artist} - ${results.length} English printings.`;
          els.goalArtistInput.value = '';
          renderGoals();
        } else if (type === 'team') {
          const target = Math.max(1, Number(els.goalTeamTarget.value) || 6);
          if (store.goals.some(g => g.type === 'team' && g.target === target)) {
            els.goalStatus.textContent = `A playable team goal of ${target} already exists.`;
            return;
          }
          store.goals.push({ id: uid(), type: 'team', name: `Playable Team (${target})`, target, createdAt: now() });
          saveStore();
          els.goalStatus.textContent = `Added goal: playable team of ${target}.`;
          renderGoals();
        } else if (type === 'custom') {
          const name = String(els.goalCustomName.value || '').trim();
          const target = Math.max(1, Number(els.goalCustomTarget.value) || 0);
          if (!name) { els.goalStatus.textContent = 'Enter a goal name.'; return; }
          store.goals.push({ id: uid(), type: 'custom', name, target, createdAt: now() });
          saveStore();
          els.goalStatus.textContent = `Added goal: ${name}.`;
          els.goalCustomName.value = '';
          els.goalCustomTarget.value = '';
          renderGoals();
        }
      } catch (err) {
        console.error(err);
        els.goalStatus.textContent = `Could not add goal: ${err.message || err}`;
      }
    });
  }

  function computeGoalProgress(goal) {
    const groups = buildPokemonGroups().filter(g => g.ownedPrintingCount > 0);
    const ownedPrintings = getOwnedPrintings();

    if (goal.type === 'generation') {
      const genDef = GEN_RANGES.find(x => x.gen === goal.gen);
      if (!genDef) return { current: 0, target: goal.target || 1, pct: 0, label: 'Unknown generation' };
      const owned = groups.filter(g => g.dex >= genDef.start && g.dex <= genDef.end).length;
      const target = genDef.end - genDef.start + 1;
      return { current: owned, target, pct: Math.min(100, Math.round((owned / target) * 100)), label: `${owned} of ${target} Pokémon owned` };
    }
    if (goal.type === 'set') {
      const setId = String(goal.setId || '').toLowerCase();
      const owned = ownedPrintings.filter(p => String(p.set?.id || '').toLowerCase() === setId).length;
      const target = Math.max(1, Number(goal.target) || 1);
      return { current: owned, target, pct: Math.min(100, Math.round((owned / target) * 100)), label: `${owned} of ${target} printings owned` };
    }
    if (goal.type === 'livingdex') {
      const owned = groups.filter(g => g.dex >= 1 && g.dex <= 1025).length;
      const target = Math.max(1, Number(goal.target) || 1025);
      return { current: owned, target, pct: Math.min(100, Math.round((owned / target) * 100)), label: `${owned} of ${target} species owned` };
    }
    if (goal.type === 'species') {
      const dex = Number(goal.dex);
      const owned = ownedPrintings.filter(p => dexNum(p) === dex && String(p.lang || 'en').toLowerCase() === 'en').length;
      const target = Math.max(1, Number(goal.target) || 1);
      return { current: owned, target, pct: Math.min(100, Math.round((owned / target) * 100)), label: `${owned} of ${target} English printings` };
    }
    if (goal.type === 'langrun') {
      const dex = Number(goal.dex);
      const langs = new Set(ownedPrintings.filter(p => dexNum(p) === dex).map(p => String(p.lang || 'en').toLowerCase()));
      const counted = ['en', 'ja', 'ko', 'zh-tw'].filter(l => langs.has(l));
      const target = Math.max(1, Number(goal.target) || 4);
      return { current: counted.length, target, pct: Math.min(100, Math.round((counted.length / target) * 100)), label: `${counted.length} of ${target} languages${counted.length ? ' (' + counted.join(', ').toUpperCase() + ')' : ''}` };
    }
    if (goal.type === 'artist') {
      const key = goal.artistKey || norm(goal.artist);
      const owned = ownedPrintings.filter(p => String(p.lang || 'en').toLowerCase() === 'en' && norm(p.illustrator) === key).length;
      const target = Math.max(1, Number(goal.target) || 1);
      return { current: owned, target, pct: Math.min(100, Math.round((owned / target) * 100)), label: `${owned} of ${target} English printings` };
    }
    if (goal.type === 'team') {
      const playable = groups.filter(g => g.isPlayable).length;
      const target = Math.max(1, Number(goal.target) || 6);
      return { current: playable, target, pct: Math.min(100, Math.round((playable / target) * 100)), label: `${playable} of ${target} playable Pokémon` };
    }
    if (goal.type === 'custom') {
      // Custom goals: current is manually not tracked; we use owned unique pokemon as a simple fallback? No, better let user see target.
      // We'll count total owned unique pokemon as a generic progress if name hints? No, don't guess.
      // Store current on goal if present.
      const current = Math.max(0, Number(goal.current) || 0);
      const target = Math.max(1, Number(goal.target) || 1);
      return { current, target, pct: Math.min(100, Math.round((current / target) * 100)), label: `${current} of ${target}` };
    }
    return { current: 0, target: 1, pct: 0, label: '' };
  }

  function renderGoals() {
    const goals = store.goals || [];
    if (!goals.length) {
      els.goalsList.innerHTML = '<div class="empty-note">No goals yet. Pick a goal type above to start tracking.</div>';
      return;
    }
    els.goalsList.innerHTML = goals.map(goal => {
      const prog = computeGoalProgress(goal);
      const complete = prog.current >= prog.target;
      return `
        <div class="goal-card ${complete ? 'is-complete' : ''}">
          <div class="goal-card-head">
            <div>
              <div class="goal-card-title">${esc(goal.name || 'Goal')}</div>
              <div class="goal-card-sub">${esc(prog.label)}</div>
            </div>
            <div class="goal-card-actions">
              ${goal.type === 'custom' ? `
                <button class="mini-btn" data-goal-action="dec" data-goal-id="${esc(goal.id)}">-1</button>
                <button class="mini-btn" data-goal-action="inc" data-goal-id="${esc(goal.id)}">+1</button>
              ` : ''}
              <button class="mini-btn danger" data-goal-action="delete" data-goal-id="${esc(goal.id)}">DELETE</button>
            </div>
          </div>
          <div class="goal-progress-row">
            <div class="progress-bar"><div class="progress-bar-fill ${complete ? 'is-complete' : ''}" style="width:${prog.pct}%"></div></div>
            <div class="goal-progress-num">${prog.current}/${prog.target}</div>
          </div>
          ${complete ? '<div class="goal-complete-banner">★ GOAL COMPLETE!</div>' : ''}
        </div>`;
    }).join('');

    // Wire goal actions
    $$('[data-goal-action]', els.goalsList).forEach(btn => {
      btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-goal-action');
        const id = btn.getAttribute('data-goal-id');
        const idx = store.goals.findIndex(g => g.id === id);
        if (idx < 0) return;
        if (action === 'delete') {
          store.goals.splice(idx, 1);
          saveStore();
          renderGoals();
        } else if (action === 'inc') {
          store.goals[idx].current = Math.max(0, Number(store.goals[idx].current) || 0) + 1;
          saveStore();
          renderGoals();
        } else if (action === 'dec') {
          store.goals[idx].current = Math.max(0, (Number(store.goals[idx].current) || 0) - 1);
          saveStore();
          renderGoals();
        }
      });
    });
  }

  // -------------------- SCANNER (artwork-first) --------------------
  // Identification order, per Damon:
  //   1 NAME   - OCR the title band, fuzzy-match against real card names
  //   2 ART    - DINOv2 artwork embedding vs a prebuilt local catalog index
  //   3 TEXT   - OCR the attack/ability area, match mechanic names
  //   4 NUMBER - OCR the collector number/set code, validate against TCGdex
  // Every stage validates against the catalog. Garbage never passes through:
  // a stage either produces a checked value or an explicit rejection reason.

  const SCAN_INDEX_DIR = 'scan-index/';
  const SCAN_MODEL_PATH = 'scan-model/dinov2-small-q8.onnx';
  const SCAN_ORT_CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/';
  const SCAN_CANON_W = 210, SCAN_CANON_H = 294;
  const SCAN_ART = { x0: 0.08, x1: 0.92, y0: 0.10, y1: 0.52 };
  const SCAN_INPUT = { size: 224, mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225] };
  const SCAN_LOG_KEY = 'masterdexScanLogV2';
  const SCAN_SET_META_KEY = 'masterdexSetMetaV1';
  const SCAN_NAME_THRESHOLD = 0.72;
  const SCAN_CONFIDENT_TOTAL = 0.55;

  const scanState = {
    stream: null,
    busy: false,
    auto: false,
    autoTimer: null,
    autoSig: null,
    autoStableSince: 0,
    autoHold: false,
    index: null,
    indexLoading: null,
    nameDict: [],
    model: null,
    modelLoading: null,
    ocrWorker: null,
    ocrWorkerLang: '',
    setMeta: null,
    setMetaLoading: null,
    lastResult: null,
    verifyEntry: null,
    verifyExtra: [],
    verifySelected: '',
  };

  // ---- small utilities -----------------------------------------------------
  function scanSetStatus(msg, tone) {
    if (!els.scanStatus) return;
    els.scanStatus.textContent = String(msg || '');
    els.scanStatus.dataset.tone = tone || '';
  }

  function loadImageEl(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not load image: ' + String(src).slice(0, 120)));
      img.src = src;
    });
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ''));
      r.onerror = () => reject(r.error || new Error('Could not read file'));
      r.readAsDataURL(file);
    });
  }

  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }

  function canvasCtx(c) { return c.getContext('2d', { willReadFrequently: true }); }

  // Crop fractional region out of a canvas, scaled to a target height.
  // left/top/right/bottom are INSETS from each edge (so right:0.28 keeps 72% width).
  function cropRegion(source, rel, targetH) {
    const sw = source.width, sh = source.height;
    const sx = Math.round(rel.left * sw), sy = Math.round(rel.top * sh);
    const cw = Math.max(1, Math.round((1 - rel.left - rel.right) * sw));
    const ch = Math.max(1, Math.round((1 - rel.top - rel.bottom) * sh));
    if (cw < 8 || ch < 8) {
      throw new Error(`Internal crop error: region ${JSON.stringify(rel)} gives ${cw}x${ch}px on a ${sw}x${sh} image.`);
    }
    const scale = targetH ? Math.min(4, Math.max(1, targetH / ch)) : 1;
    const out = makeCanvas(cw * scale, ch * scale);
    const ctx = canvasCtx(out);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, sx, sy, cw, ch, 0, 0, out.width, out.height);
    return out;
  }

  // Grayscale + contrast stretch (+ optional invert/binarize) for OCR.
  function preprocessForOcr(canvas, { invert = false, binarize = false } = {}) {
    const ctx = canvasCtx(canvas);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = img.data;
    const n = canvas.width * canvas.height;
    const gray = new Uint8ClampedArray(n);
    const hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) {
      const g = Math.round(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]);
      gray[i] = g;
      hist[g]++;
    }
    // 2nd/98th percentile stretch
    const loTarget = n * 0.02, hiTarget = n * 0.98;
    let acc = 0, lo = 0, hi = 255;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= loTarget) { lo = v; break; } }
    acc = 0;
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= n - hiTarget) { hi = v; break; } }
    const span = Math.max(1, hi - lo);
    for (let i = 0; i < n; i++) {
      let v = ((gray[i] - lo) / span) * 255;
      v = Math.max(0, Math.min(255, v));
      if (invert) v = 255 - v;
      if (binarize) v = v > 140 ? 255 : 0;
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v;
      d[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  function canvasToDataUrl(canvas, quality = 0.9) {
    return canvas.toDataURL('image/jpeg', quality);
  }

  async function scanThumbnail(dataUrl, maxW = 200) {
    if (!dataUrl || !String(dataUrl).startsWith('data:image')) return '';
    try {
      const img = await loadImageEl(dataUrl);
      const scale = Math.min(1, maxW / Math.max(img.naturalWidth || maxW, 1));
      const c = makeCanvas((img.naturalWidth || maxW) * scale, (img.naturalHeight || maxW) * scale);
      canvasCtx(c).drawImage(img, 0, 0, c.width, c.height);
      return canvasToDataUrl(c, 0.72);
    } catch { return ''; }
  }

  // ---- capture quality gate --------------------------------------------------
  // Rejects unusable captures with specific reasons instead of feeding mush to
  // OCR and then blaming the card database.
  function analyzeCapture(canvas) {
    const w = 160, h = Math.max(1, Math.round(canvas.height * (w / canvas.width)));
    const c = makeCanvas(w, h);
    const ctx = canvasCtx(c);
    ctx.drawImage(canvas, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const n = w * h;
    const gray = new Float32Array(n);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const g = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
      gray[i] = g;
      sum += g;
    }
    const mean = sum / n;
    let lapSum = 0, lapSq = 0, lapN = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const lap = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w];
        lapSum += lap; lapSq += lap * lap; lapN++;
      }
    }
    const lapMean = lapSum / Math.max(1, lapN);
    const focus = lapSq / Math.max(1, lapN) - lapMean * lapMean;
    let edges = 0, edgeN = 0;
    for (let y = 0; y < h - 1; y++) {
      for (let x = 0; x < w - 1; x++) {
        const i = y * w + x;
        const gx = Math.abs(gray[i] - gray[i + 1]);
        const gy = Math.abs(gray[i] - gray[i + w]);
        if (gx + gy > 26) edges++;
        edgeN++;
      }
    }
    const edgeDensity = edges / Math.max(1, edgeN);
    const reasons = [];
    if (mean < 32) reasons.push(`the picture is almost black (brightness ${Math.round(mean)}/255)`);
    if (mean > 240) reasons.push(`the picture is blown out white (brightness ${Math.round(mean)}/255)`);
    if (focus < 30) reasons.push(`the picture is blurry (focus score ${focus.toFixed(1)}, needs 30+)`);
    if (edgeDensity < 0.012) reasons.push(`there is almost nothing in frame (detail ${(edgeDensity * 100).toFixed(1)}%, needs 1.2%+)`);
    return { ok: reasons.length === 0, reasons, mean, focus, edgeDensity };
  }

  // ---- simple card box detector ----------------------------------------------
  // Finds the largest card-like region from an edge map, then fits a
  // minimum-area rotated rectangle to its outline (convex hull + rotating
  // calipers) - the standard document-scanner approach. Returns the rect in
  // fractions of the source plus a confidence score, or null.
  function convexHull(points) {
    const pts = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
    const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const lower = [];
    for (const p of pts) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    const upper = [];
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    lower.pop(); upper.pop();
    return lower.concat(upper);
  }

  function minAreaRect(hull) {
    let best = null;
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i], b = hull[(i + 1) % hull.length];
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const cos = Math.cos(ang), sin = Math.sin(ang);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const p of hull) {
        const x = p.x * cos + p.y * sin;
        const y = -p.x * sin + p.y * cos;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const w = maxX - minX, h = maxY - minY;
      if (!best || w * h < best.w * best.h) {
        const cxr = (minX + maxX) / 2, cyr = (minY + maxY) / 2;
        best = { cx: cxr * cos - cyr * sin, cy: cxr * sin + cyr * cos, w, h, angle: ang };
      }
    }
    if (!best) return null;
    // Normalize to portrait (the card is taller than wide).
    if (best.w > best.h) { const t = best.w; best.w = best.h; best.h = t; best.angle += Math.PI / 2; }
    // Wrap the angle into (-45, 45] degrees: a card is near-upright.
    while (best.angle > Math.PI / 4) best.angle -= Math.PI / 2;
    while (best.angle <= -Math.PI / 4) best.angle += Math.PI / 2;
    return best;
  }

  function detectCardBox(source) {
    const w = Math.min(220, source.width);
    const h = Math.max(1, Math.round(source.height * (w / source.width)));
    const c = makeCanvas(w, h);
    const ctx = canvasCtx(c);
    ctx.drawImage(source, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const gray = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) gray[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    const grad = new Float32Array(w * h);
    let gSum = 0, gSq = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const gx = gray[i + 1] - gray[i - 1];
        const gy = gray[i + w] - gray[i - w];
        const m = Math.sqrt(gx * gx + gy * gy);
        grad[i] = m;
        gSum += m; gSq += m * m;
      }
    }
    const n = w * h;
    const gMean = gSum / n;
    const gStd = Math.sqrt(Math.max(0, gSq / n - gMean * gMean));
    const thresh = Math.max(10, gMean + 1.2 * gStd);
    const mask = new Uint8Array(n);
    for (let i = 0; i < n; i++) mask[i] = grad[i] > thresh ? 1 : 0;
    // dilate once to connect card edges
    const dil = new Uint8Array(n);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        if (mask[i] || mask[i - 1] || mask[i + 1] || mask[i - w] || mask[i + w]) dil[i] = 1;
      }
    }
    const seen = new Uint8Array(n);
    const stack = new Int32Array(n);
    const candidates = [];
    for (let start = 0; start < n; start++) {
      if (!dil[start] || seen[start]) continue;
      let sp = 0;
      stack[sp++] = start;
      seen[start] = 1;
      const points = [];
      while (sp) {
        const i = stack[--sp];
        const x = i % w, y = (i / w) | 0;
        points.push({ x, y });
        if (x > 0 && dil[i - 1] && !seen[i - 1]) { seen[i - 1] = 1; stack[sp++] = i - 1; }
        if (x < w - 1 && dil[i + 1] && !seen[i + 1]) { seen[i + 1] = 1; stack[sp++] = i + 1; }
        if (y > 0 && dil[i - w] && !seen[i - w]) { seen[i - w] = 1; stack[sp++] = i - w; }
        if (y < h - 1 && dil[i + w] && !seen[i + w]) { seen[i + w] = 1; stack[sp++] = i + w; }
      }
      if (points.length < n * 0.02) continue;
      const hull = convexHull(points);
      const rect = minAreaRect(hull);
      if (!rect) continue;
      const aspect = Math.min(rect.w, rect.h) / Math.max(rect.w, rect.h);
      const areaFrac = (rect.w * rect.h) / n;
      if (aspect < 0.45 || aspect > 0.95) continue; // portrait card-ish
      if (areaFrac < 0.12) continue;
      const aspectScore = 1 - Math.min(1, Math.abs(aspect - 0.716) / 0.3);
      const score = aspectScore * 0.6 + Math.min(1, areaFrac / 0.6) * 0.4;
      candidates.push({ rect, score, aspect, areaFrac });
    }
    if (!candidates.length) return null;
    // The card is the OUTER boundary: among card-like regions prefer the
    // largest one, never an inner artwork/text frame that happens to be
    // portrait-shaped too.
    candidates.sort((a, b) => b.areaFrac - a.areaFrac || b.score - a.score);
    const best = candidates[0];
    return {
      rect: { cx: best.rect.cx / w, cy: best.rect.cy / h, w: best.rect.w / w, h: best.rect.h / h, angle: best.rect.angle },
      score: best.score,
      aspect: best.aspect,
      areaFrac: best.areaFrac,
    };
  }

  // Tighten a capture onto the card if a card-like box is found, else keep it.
  // The detected rectangle is cropped upright (rotated by -angle), so both the
  // artwork descriptor and the OCR bands see a straight, centred card.
  function cardCanvasFrom(source, opts = {}) {
    const det = detectCardBox(source);
    // A real card fills a good share of a framed shot; inner artwork/text
    // frames that fool the edge detector are typically well under half.
    const minArea = Number(opts.minArea) || 0.5;
    const cardLike = det && det.aspect > 0.60 && det.aspect < 0.85;
    // If the card already fills the frame there is nothing to gain from a
    // crop - and a marginal angle estimate would only rotate it slightly.
    if (det && cardLike && det.score > 0.3 && det.areaFrac > minArea && det.areaFrac < 0.85) {
      const W = source.width, H = source.height;
      const rw = Math.max(8, Math.round(det.rect.w * W));
      const rh = Math.max(8, Math.round(det.rect.h * H));
      const out = makeCanvas(rw, rh);
      const ctx = canvasCtx(out);
      ctx.fillStyle = '#1a1a1a';
      ctx.fillRect(0, 0, rw, rh);
      ctx.translate(rw / 2, rh / 2);
      ctx.rotate(-det.rect.angle);
      ctx.drawImage(source, -det.rect.cx * W, -det.rect.cy * H);
      return { canvas: out, used: 'detected card', box: det };
    }
    if (opts.guideFractions) {
      const g = opts.guideFractions;
      const sx = Math.round(g.x * source.width), sy = Math.round(g.y * source.height);
      const sw = Math.max(8, Math.round(g.w * source.width)), sh = Math.max(8, Math.round(g.h * source.height));
      const out = makeCanvas(sw, sh);
      canvasCtx(out).drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
      return { canvas: out, used: 'alignment frame', box: det };
    }
    return { canvas: source, used: 'full frame', box: det };
  }

  // ---- catalog index ----------------------------------------------------------
  async function scanLoadIndex() {
    if (scanState.index) return scanState.index;
    if (scanState.indexLoading) return scanState.indexLoading;
    scanState.indexLoading = (async () => {
      const [meta, table, emb] = await Promise.all([
        fetchJson(SCAN_INDEX_DIR + 'meta.json'),
        fetchJson(SCAN_INDEX_DIR + 'cards.json'),
        fetch(SCAN_INDEX_DIR + 'embeddings.bin').then(r => {
          if (!r.ok) throw new Error(`HTTP ${r.status} for embeddings.bin`);
          return r.arrayBuffer();
        }),
      ]);
      const data = new Int8Array(emb);
      const dim = Number(meta.dim) || 0;
      const count = Number(meta.count) || 0;
      if (!dim || !count || data.length !== dim * count) {
        throw new Error(`Art index is inconsistent (${data.length} bytes for ${count} cards x ${dim} dims). Rebuild it with tools/scan-index/build-index.mjs.`);
      }
      const sets = (table.sets || []).map(([id, name, prefix]) => ({ id, name, prefix }));
      const cards = (table.cards || []).map(([id, name, setIdx, localId]) => {
        const set = sets[setIdx] || { id: '', name: '', prefix: '' };
        return { id, name, localId, setId: set.id, setName: set.name, image: set.prefix && localId ? set.prefix + localId : '' };
      });
      const norms = new Float32Array(count);
      for (let r = 0; r < count; r++) {
        let s = 0;
        const off = r * dim;
        for (let i = 0; i < dim; i++) { const v = data[off + i]; s += v * v; }
        norms[r] = Math.sqrt(s) || 1;
      }
      scanState.nameDict = [...new Set(cards.map(c => c.name).filter(Boolean))];
      scanState.index = { meta, data, dim, count, cards, norms, byId: new Map(cards.map(c => [c.id, c])) };
      return scanState.index;
    })();
    try { return await scanState.indexLoading; } catch (err) { scanState.indexLoading = null; throw err; }
  }

  // Cosine similarity of int8 queries against every indexed card.
  // Per-vector quantization scales cancel in cosine, so int8 compare is exact
  // up to rounding. Several shifted query windows are tried per card and the
  // best kept (captures rarely align the artwork window perfectly).
  // Returns the best `k` rows sorted best-first.
  function scanNearestArt(queries, k = 60) {
    const qs = Array.isArray(queries) ? queries : [queries];
    const { data, dim, count, norms } = scanState.index;
    const qn = qs.map(q => {
      let s = 0;
      for (let i = 0; i < dim; i++) s += q[i] * q[i];
      return Math.sqrt(s) || 1;
    });
    const scores = new Float32Array(count);
    for (let r = 0; r < count; r++) {
      const off = r * dim;
      let best = -Infinity;
      for (let qi = 0; qi < qs.length; qi++) {
        const q = qs[qi];
        let dot = 0;
        for (let i = 0; i < dim; i++) dot += q[i] * data[off + i];
        const s = dot / (qn[qi] * norms[r]);
        if (s > best) best = s;
      }
      scores[r] = best;
    }
    const order = Array.from({ length: count }, (_, i) => i);
    order.sort((a, b) => scores[b] - scores[a]);
    return order.slice(0, k).map(row => ({ row, score: scores[row] }));
  }

  // ---- embedding model (ONNX Runtime Web) -------------------------------------
  async function scanEnsureModel() {
    if (scanState.model) return scanState.model;
    if (scanState.modelLoading) return scanState.modelLoading;
    scanState.modelLoading = (async () => {
      const ort = window.ort;
      if (!ort) throw new Error('ONNX Runtime did not load. Check the connection and reload, or scan by name/number.');
      ort.env.wasm.numThreads = 1; // GitHub Pages has no COOP/COEP headers for threads
      ort.env.wasm.wasmPaths = SCAN_ORT_CDN;
      const session = await ort.InferenceSession.create(SCAN_MODEL_PATH, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
      scanState.model = session;
      return session;
    })();
    try { return await scanState.modelLoading; } catch (err) { scanState.modelLoading = null; throw err; }
  }

  // Must mirror tools/scan-index/build-index.mjs exactly: canonical 210x294
  // card, artwork window, 224x224 stretch, ImageNet normalization, CLS token,
  // L2 normalize, int8 quantize. `dy` shifts the artwork window vertically so
  // several query windows can be tried per capture.
  async function scanEmbedCanvas(cardCanvas, dy = 0) {
    const session = await scanEnsureModel();
    const canon = makeCanvas(SCAN_CANON_W, SCAN_CANON_H);
    canvasCtx(canon).drawImage(cardCanvas, 0, 0, SCAN_CANON_W, SCAN_CANON_H);
    const y0 = Math.min(0.40, Math.max(0, SCAN_ART.y0 + dy));
    const y1 = Math.min(0.70, Math.max(0.20, SCAN_ART.y1 + dy));
    const ax = Math.round(SCAN_ART.x0 * SCAN_CANON_W), ay = Math.round(y0 * SCAN_CANON_H);
    const aw = Math.round((SCAN_ART.x1 - SCAN_ART.x0) * SCAN_CANON_W);
    const ah = Math.round((y1 - y0) * SCAN_CANON_H);
    const S = SCAN_INPUT.size;
    const input = makeCanvas(S, S);
    canvasCtx(input).drawImage(canon, ax, ay, aw, ah, 0, 0, S, S);
    const pxData = canvasCtx(input).getImageData(0, 0, S, S).data;
    const px = new Float32Array(3 * S * S);
    for (let i = 0; i < S * S; i++) {
      for (let c = 0; c < 3; c++) {
        px[c * S * S + i] = (pxData[i * 4 + c] / 255 - SCAN_INPUT.mean[c]) / SCAN_INPUT.std[c];
      }
    }
    const tensor = new window.ort.Tensor('float32', px, [1, 3, S, S]);
    const out = await session.run({ pixel_values: tensor });
    const hidden = out.last_hidden_state;
    if (!hidden) throw new Error('Art model returned no embedding.');
    const dim = hidden.dims[hidden.dims.length - 1];
    const v = new Float32Array(dim);
    for (let i = 0; i < dim; i++) v[i] = hidden.data[i];
    let norm = 0;
    for (let i = 0; i < dim; i++) norm += v[i] * v[i];
    norm = Math.sqrt(norm) || 1;
    let maxAbs = 0;
    for (let i = 0; i < dim; i++) { v[i] /= norm; maxAbs = Math.max(maxAbs, Math.abs(v[i])); }
    const scale = maxAbs > 0 ? 127 / maxAbs : 0;
    const q = new Int8Array(dim);
    for (let i = 0; i < dim; i++) q[i] = Math.max(-127, Math.min(127, Math.round(v[i] * scale)));
    return q;
  }

  // ---- OCR --------------------------------------------------------------------
  async function scanEnsureOcr(lang) {
    if (!window.Tesseract) throw new Error('Tesseract.js did not load. Check the connection and reload.');
    const l = String(lang || 'eng');
    if (scanState.ocrWorker && scanState.ocrWorkerLang === l) return scanState.ocrWorker;
    if (scanState.ocrWorker) { try { await scanState.ocrWorker.terminate(); } catch (_) { /* ignore */ } scanState.ocrWorker = null; }
    scanSetStatus(`Loading OCR language data (${l})...`);
    scanState.ocrWorker = await window.Tesseract.createWorker(l, 1, {
      logger: m => {
        if (m.status) scanSetStatus(`OCR (${l}): ${m.status}${m.progress ? ' ' + Math.round(m.progress * 100) + '%' : ''}`);
      },
    });
    scanState.ocrWorkerLang = l;
    return scanState.ocrWorker;
  }

  async function scanOcrCanvas(canvas, { psm = 7, whitelist = '' } = {}) {
    const worker = await scanEnsureOcr(els.scanOcrLangSelect?.value || 'eng');
    try {
      await worker.setParameters({
        tessedit_pageseg_mode: String(psm),
        preserve_interword_spaces: '1',
        tessedit_char_whitelist: whitelist || '',
      });
    } catch (_) { /* keep defaults */ }
    const { data } = await worker.recognize(canvas);
    const text = String(data?.text || '').replace(/\r/g, '\n');
    const lines = text.split('\n').map(s => s.trim()).filter(Boolean);
    return { text, lines, conf: Number(data?.confidence) || 0 };
  }

  const NAME_BAND = { left: 0.03, top: 0.03, right: 0.28, bottom: 0.865 };
  const BODY_BAND = { left: 0.04, top: 0.47, right: 0.04, bottom: 0.20 };
  const NUMBER_BAND = { left: 0.02, top: 0.875, right: 0.02, bottom: 0.015 };

  // ---- text parsing -----------------------------------------------------------
  function scanCleanName(raw) {
    let s = String(raw || '').toUpperCase();
    s = s.replace(/[^A-Z0-9' .&:\-]/g, ' ');
    s = s.replace(/\bHP\s*\d+\b/g, ' ').replace(/\b\d+\s*HP\b/g, ' ');
    s = s.replace(/\b(BASIC|STAGE\s*\d|EVOLVES?\s+FROM|LV\.?\s*\d+)\b/g, ' ');
    s = s.replace(/\b\d+\b/g, ' '); // bare numbers are HP / level noise
    s = s.replace(/\s+/g, ' ').trim();
    const words = s.split(' ').filter(w => /[A-Z]{1,}/.test(w)).slice(0, 4);
    return words.join(' ');
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length;
    if (!m) return n;
    if (!n) return m;
    let prev = new Array(n + 1);
    let cur = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      cur[0] = i;
      for (let j = 1; j <= n; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      }
      [prev, cur] = [cur, prev];
    }
    return prev[n];
  }

  function scanFuzzyNames(raw, limit = 5) {
    const targetWords = norm(raw).split(' ').filter(Boolean);
    if (!targetWords.length) return [];
    const out = [];
    for (const name of scanState.nameDict) {
      const candWords = norm(name).split(' ').filter(Boolean);
      if (!candWords.length) continue;
      const cand = candWords.join(' ');
      // Slide the candidate over every same-length window of the OCR text, so
      // noise around the real name ("LED: CHARIZARD BEY:") does not count
      // against it.
      let best = 0;
      for (const size of new Set([candWords.length, Math.max(1, candWords.length - 1), candWords.length + 1])) {
        for (let s = 0; s + size <= targetWords.length; s++) {
          const win = targetWords.slice(s, s + size).join(' ');
          if (Math.abs(win.length - cand.length) > 6) continue;
          const dist = levenshtein(win, cand);
          const score = 1 - dist / Math.max(win.length, cand.length);
          if (score > best) best = score;
        }
      }
      if (best < 0.5) continue;
      out.push({ name, score: Math.round(best * 100) / 100 });
    }
    out.sort((a, b) => b.score - a.score || a.name.length - b.name.length);
    // collapse near-identical names (same text after normalization)
    const seen = new Set();
    return out.filter(m => { const k = norm(m.name); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, limit);
  }

  // Parse every collector-number reading from OCR text. Nothing is accepted
  // here: validation against real set data happens in the NUMBER stage.
  function parseNumberReadings(text) {
    const raw = String(text || '').toUpperCase();
    const fractions = [];
    for (const m of raw.matchAll(/(\d{1,3})\s*\/\s*(\d{1,3})/g)) {
      fractions.push({ number: Number(m[1]), total: Number(m[2]), text: m[0].replace(/\s+/g, '') });
    }
    const codes = [];
    for (const m of raw.matchAll(/\b([A-Z0-9]{2,5})\b/g)) {
      const t = m[1];
      if (/^\d+$/.test(t)) continue;
      // digit->letter fixes for the usual OCR confusions in set codes
      const fixed = t.replace(/0/g, 'O').replace(/1/g, 'I').replace(/5/g, 'S').replace(/8/g, 'B').replace(/2/g, 'Z').replace(/4/g, 'A').replace(/6/g, 'G').replace(/7/g, 'T');
      if (!/^[A-Z]{2,5}$/.test(fixed)) continue;
      codes.push(fixed);
    }
    return { fractions, codes, raw };
  }

  // ---- set metadata (abbreviations + printed totals) ---------------------------
  async function scanLoadSetMeta() {
    if (scanState.setMeta) return scanState.setMeta;
    if (scanState.setMetaLoading) return scanState.setMetaLoading;
    scanState.setMetaLoading = (async () => {
      const lang = els.scanApiLangSelect?.value || 'en';
      const cacheKey = SCAN_SET_META_KEY + ':' + lang;
      try {
        const cached = JSON.parse(localStorage.getItem(cacheKey) || 'null');
        if (cached && Array.isArray(cached.sets) && Date.now() - cached.at < 14 * 24 * 3600 * 1000) {
          scanState.setMeta = new Map(cached.sets);
          return scanState.setMeta;
        }
      } catch (_) { /* ignore */ }
      const sets = await fetchJson(`${API_BASE}/${encodeURIComponent(lang)}/sets`);
      const rows = (Array.isArray(sets) ? sets : []).map(s => [String(s.id || '').toLowerCase(), {
        id: String(s.id || '').toLowerCase(),
        name: s.name || '',
        official: Number(s.cardCount?.official) || 0,
        total: Number(s.cardCount?.total) || 0,
        abbr: String(s.abbreviation?.official || '').toUpperCase(),
      }]).filter(([id]) => id);
      scanState.setMeta = new Map(rows);
      try { localStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), sets: rows })); } catch (_) { /* quota */ }
      return scanState.setMeta;
    })();
    try { return await scanState.setMetaLoading; } catch (err) { scanState.setMetaLoading = null; throw err; }
  }

  // ---- identification pipeline -------------------------------------------------
  const SCAN_WEIGHTS = { art: 0.55, name: 0.30, text: 0.15 };

  function scanNewCandidate(id) {
    return { id, art: 0, name: 0, text: 0, number: 0, reasons: [] };
  }

  function scanTotal(c) {
    let sum = 0, wsum = 0;
    if (c.art > 0) { sum += SCAN_WEIGHTS.art * c.art; wsum += SCAN_WEIGHTS.art; }
    if (c.name > 0) { sum += SCAN_WEIGHTS.name * c.name; wsum += SCAN_WEIGHTS.name; }
    if (c.text > 0) { sum += SCAN_WEIGHTS.text * c.text; wsum += SCAN_WEIGHTS.text; }
    let base = wsum ? sum / wsum : 0;
    // A name-only guess is never as trustworthy as an art-verified one.
    if (c.art <= 0) base *= 0.72;
    return Math.min(1, base + c.number * 0.08);
  }

  async function scanIdentify(cardCanvas) {
    const started = Date.now();
    const report = { quality: null, name: null, art: null, text: null, number: null, rejected: [] };
    const index = await scanLoadIndex();

    const quality = analyzeCapture(cardCanvas);
    report.quality = quality;
    if (!quality.ok) {
      return { ok: false, kind: 'quality', report, message: 'The picture is unusable: ' + quality.reasons.join('; ') + '.' };
    }

    const candidates = new Map();
    const bump = (card, field, value, reason) => {
      if (!card) return;
      let c = candidates.get(card.id);
      if (!c) { c = scanNewCandidate(card.id); candidates.set(card.id, c); }
      if (value > c[field]) c[field] = value;
      if (reason) c.reasons.push(reason);
    };

    // ---- 1 NAME -------------------------------------------------------------
    let nameStage;
    try {
      const attempts = [];
      // Two bands: the classic title strip, then a taller safety band that
      // still contains the name when the card sits low/high in the frame.
      const bands = [
        { rel: NAME_BAND, psm: 7 },
        { rel: { left: 0.02, top: 0.0, right: 0.22, bottom: 0.72 }, psm: 6 },
      ];
      let good = false;
      for (const { rel, psm } of bands) {
        for (const invert of [false, true]) {
          const band = cropRegion(cardCanvas, rel, 110);
          preprocessForOcr(band, { invert });
          const ocr = await scanOcrCanvas(band, { psm, whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789' .&:-" });
          const cleaned = scanCleanName(ocr.text);
          const matches = scanFuzzyNames(cleaned);
          attempts.push({ invert, ocr, cleaned, matches, best: matches[0] || null });
          if (matches[0] && matches[0].score >= 0.8) { good = true; break; }
        }
        if (good) break;
      }
      attempts.sort((a, b) => (b.best?.score || 0) - (a.best?.score || 0) || b.ocr.conf - a.ocr.conf);
      const win = attempts[0];
      const accepted = win?.best && win.best.score >= SCAN_NAME_THRESHOLD;
      nameStage = {
        raw: win?.ocr.text || '',
        cleaned: win?.cleaned || '',
        matches: win?.matches || [],
        accepted: !!accepted,
        best: win?.best || null,
      };
      if (accepted) {
        for (const m of nameStage.matches.slice(0, 2)) {
          if (m.score < SCAN_NAME_THRESHOLD) continue;
          for (const card of index.cards) {
            if (norm(card.name) === norm(m.name)) bump(card, 'name', m.score, `name "${m.name}" ${m.score}`);
          }
        }
      }
    } catch (err) {
      nameStage = { error: String(err.message || err), accepted: false, matches: [] };
    }
    report.name = nameStage;

    // ---- 2 ART --------------------------------------------------------------
    let artStage;
    try {
      const queries = [];
      for (const dy of [-0.04, 0, 0.04]) queries.push(await scanEmbedCanvas(cardCanvas, dy));
      const top = scanNearestArt(queries, 60);
      for (const t of top) {
        const card = index.cards[t.row];
        bump(card, 'art', t.score, null);
      }
      artStage = {
        best: top[0] ? { id: index.cards[top[0].row].id, name: index.cards[top[0].row].name, score: Math.round(top[0].score * 1000) / 1000 } : null,
        top: top.slice(0, 10).map(t => ({ id: index.cards[t.row].id, name: index.cards[t.row].name, score: Math.round(t.score * 1000) / 1000 })),
      };
    } catch (err) {
      artStage = { error: String(err.message || err) };
    }
    report.art = artStage;

    const byStrength = (a, b) => (b.total - a.total) || (b.art - a.art);
    let ranked = [...candidates.values()].map(c => ({ ...c, card: index.byId.get(c.id), total: 0 }))
      .filter(c => c.card)
      .map(c => ({ ...c, total: scanTotal(c) }))
      .sort(byStrength);

    // Two printings of the same artwork (e.g. Base Set vs Base Set 2) can tie
    // on art forever; that is exactly when the later stages must run.
    const twinClose = () => {
      if (ranked.length < 2) return false;
      const a = ranked[0], b = ranked[1];
      return norm(a.card.name) === norm(b.card.name) && Math.abs(a.art - b.art) < 0.02;
    };

    const ambiguous = () => {
      const top = ranked[0];
      if (!top) return true;
      if (twinClose()) return true;
      if (top.total < SCAN_CONFIDENT_TOTAL) return true;
      // Art alone is only trusted when it is very strong (no name/text backup).
      if (top.name <= 0 && top.art < 0.8) return true;
      if (ranked[1] && top.total - ranked[1].total < 0.05) return true;
      return false;
    };

    // ---- 3 TEXT (only when name+art do not settle it) -------------------------
    if (ambiguous()) {
      let textStage;
      try {
        const band = cropRegion(cardCanvas, BODY_BAND, 420);
        preprocessForOcr(band, { invert: false });
        const ocr = await scanOcrCanvas(band, { psm: 6 });
        const bodyNorm = norm(ocr.text);
        const shortlist = ranked.slice(0, 12);
        const hitsByCard = new Map();
        await mapLimit(shortlist, 4, async (c) => {
          try {
            const detail = await getCardDetail(c.card.id, 'en');
            const mechNames = [
              ...(detail.abilities || []).map(a => a.name),
              ...(detail.attacks || []).map(a => a.name),
            ].filter(n => n && norm(n).length >= 4);
            const hits = mechNames.filter(n => bodyNorm.includes(norm(n)));
            hitsByCard.set(c.card.id, { hits, score: mechNames.length ? Math.min(1, hits.length / Math.min(3, mechNames.length)) : 0 });
          } catch (_) { /* skip */ }
        });
        for (const [id, h] of hitsByCard) {
          if (h.score <= 0) continue;
          ranked = ranked.map(c => {
            if (c.id !== id) return c;
            const next = { ...c, text: h.score };
            next.reasons = [...c.reasons, `text ${h.hits.length} hit${h.hits.length === 1 ? '' : 's'}${h.hits.length ? ' (' + h.hits.slice(0, 2).join(', ') + ')' : ''}`];
            return next;
          });
        }
        ranked = ranked.map(c => ({ ...c, total: scanTotal(c) })).sort(byStrength);
        textStage = {
          raw: ocr.text,
          hitCards: [...hitsByCard.entries()].filter(([, h]) => h.hits.length).map(([id, h]) => ({ id, hits: h.hits })),
        };
      } catch (err) {
        textStage = { error: String(err.message || err) };
      }
      report.text = textStage;
    } else {
      report.text = { skipped: 'name + art were already decisive' };
    }

    // ---- 4 NUMBER (last resort) ---------------------------------------------
    if (ambiguous()) {
      let numberStage;
      try {
        const setMeta = await scanLoadSetMeta();
        const attempts = [];
        for (const invert of [false, true]) {
          const band = cropRegion(cardCanvas, NUMBER_BAND, 90);
          preprocessForOcr(band, { invert });
          const ocr = await scanOcrCanvas(band, { psm: 7, whitelist: "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz/.- " });
          const parsed = parseNumberReadings(ocr.text);
          attempts.push({ invert, ocr, parsed });
        }
        const fractions = [...new Map(attempts.flatMap(a => a.parsed.fractions).map(f => [f.text, f])).values()];
        const codes = [...new Set(attempts.flatMap(a => a.parsed.codes))];
        const resolved = [];
        const rejected = [];
        for (const f of fractions) {
          const setMatches = [...setMeta.values()].filter(s => (s.official === f.total || s.total === f.total) && f.number <= Math.max(s.total, s.official));
          if (!setMatches.length) { rejected.push(`${f.text}: no TCGdex set is printed with total ${f.total}`); continue; }
          const codeMatch = setMatches.find(s => codes.includes(s.abbr));
          if (codeMatch) resolved.push({ setId: codeMatch.id, setName: codeMatch.name, localId: f.number, why: `${f.text} + code ${codeMatch.abbr}` });
          else resolved.push(...setMatches.slice(0, 4).map(s => ({ setId: s.id, setName: s.name, localId: f.number, why: `${f.text} (total matches ${s.id})` })));
        }
        if (!resolved.length) {
          const knownAbbrs = new Set([...setMeta.values()].map(s => s.abbr).filter(Boolean));
          for (const code of codes) if (!knownAbbrs.has(code)) rejected.push(`set code "${code}" is not a known printed set code`);
        }
        for (const r of resolved) {
          ranked = ranked.map(c => {
            const card = c.card;
            if (!card) return c;
            if (card.setId === r.setId && String(Number(card.localId)) === String(Number(r.localId))) {
              return { ...c, number: Math.max(c.number, 1), reasons: [...c.reasons, `number ${r.localId} matches ${r.setId} (${r.why})`] };
            }
            return c;
          });
        }
        numberStage = {
          raw: attempts.map(a => a.ocr.text).filter(Boolean).join(' | '),
          fractions, codes, resolved, rejected,
          accepted: resolved.length > 0,
        };
      } catch (err) {
        numberStage = { error: String(err.message || err) };
      }
      report.number = numberStage;
      ranked = ranked.map(c => ({ ...c, total: scanTotal(c) })).sort(byStrength);
    } else {
      report.number = { skipped: 'already decisive' };
    }

    const ms = Date.now() - started;
    report.ms = ms;
    if (els.scanOcrText) {
      const debug = [
        report.name?.raw ? 'NAME BAND:\n' + report.name.raw : '',
        report.text?.raw ? 'BODY TEXT:\n' + report.text.raw : '',
        report.number?.raw ? 'NUMBER BAND:\n' + report.number.raw : '',
      ].filter(Boolean).join('\n\n');
      els.scanOcrText.textContent = debug || '(no OCR text read)';
    }
    if (!ranked.length) {
      return { ok: false, kind: 'no-candidates', report, message: 'Nothing in the catalog matched. No stage produced a valid candidate.' };
    }
    const best = ranked[0];
    // Strict acceptance: a real signal must back the top card - a name match,
    // a strong artwork match, matched mechanic text, or a validated number.
    const verified = best.name >= SCAN_NAME_THRESHOLD || best.art >= 0.70 || best.number > 0 || best.text >= 0.34;
    if (!verified || best.total < 0.50) {
      const why = [
        best.name ? `name ${Math.round(best.name * 100)}%` : 'no name match',
        best.art ? `art ${Math.round(best.art * 100)}%` : 'no art match',
        best.text ? `text ${Math.round(best.text * 100)}%` : 'no text match',
        best.number ? 'number matched' : 'no number match',
      ].join(', ');
      return {
        ok: false,
        kind: 'low-confidence',
        report,
        ranked: ranked.slice(0, 8),
        message: `Weak match only: ${best.card.name} (${best.card.setName} #${best.card.localId}) with ${why}. Not confident enough to trust.`
          + (best.art && best.art < 0.65 ? ' The card may be shifted or angled in the frame - line it up with the NAME / ART / # zones and try again.' : ''),
      };
    }
    return { ok: true, report, ranked: ranked.slice(0, 12), best };
  }

  // ---- results rendering --------------------------------------------------------
  function scanEvidenceLine(c) {
    const bits = [];
    if (c.name > 0) bits.push(`NAME ${Math.round(c.name * 100)}%`);
    if (c.art > 0) bits.push(`ART ${Math.round(c.art * 100)}%`);
    else bits.push('NO ART CHECK');
    if (c.text > 0) bits.push(`TEXT ${Math.round(c.text * 100)}%`);
    if (c.number > 0) bits.push('NUMBER ✓');
    return bits.join(' • ') || 'candidate';
  }

  function renderScanReport(report) {
    if (!els.scanStageReport) return;
    if (!report) { els.scanStageReport.innerHTML = ''; return; }
    const rows = [];
    const stageRow = (label, value, tone) => value ? `<div class="scan-stage-row ${tone || ''}"><span class="scan-stage-label">${label}</span><span class="scan-stage-value">${esc(value)}</span></div>` : '';
    if (report.quality) {
      rows.push(stageRow('CAPTURE', report.quality.ok
        ? `ok (brightness ${Math.round(report.quality.mean)}, focus ${report.quality.focus.toFixed(1)}, detail ${(report.quality.edgeDensity * 100).toFixed(1)}%)`
        : report.quality.reasons.join('; '), report.quality.ok ? 'is-ok' : 'is-bad'));
    }
    const n = report.name;
    if (n) {
      const m = n.best ? `closest "${n.best.name}" ${n.best.score}` : 'no name match';
      rows.push(stageRow('NAME', `${n.raw ? '"' + n.raw.replace(/\s+/g, ' ').trim() + '" → ' : ''}${m}${n.accepted ? '' : ' (rejected: below ' + SCAN_NAME_THRESHOLD + ')'}`, n.accepted ? 'is-ok' : 'is-bad'));
    }
    const a = report.art;
    if (a) {
      rows.push(stageRow('ART', a.error ? a.error : a.best ? `best ${a.best.name} (${a.best.id}) ${a.best.score}` : 'no art match', a.best ? 'is-ok' : 'is-bad'));
    }
    const t = report.text;
    if (t) rows.push(stageRow('TEXT', t.skipped ? t.skipped : t.error ? t.error : `${t.hitCards.length} candidate(s) matched attack/ability names`, t.skipped ? 'is-skip' : (t.hitCards?.length ? 'is-ok' : 'is-bad')));
    const nb = report.number;
    if (nb) {
      let val;
      if (nb.skipped) val = nb.skipped;
      else if (nb.error) val = nb.error;
      else if (nb.accepted) val = nb.resolved.slice(0, 2).map(r => `${r.setId} #${r.localId}`).join(', ');
      else val = [nb.raw ? `read "${nb.raw.replace(/\s+/g, ' ').trim()}"` : 'no number read', ...nb.rejected].join('; ') || 'nothing valid';
      rows.push(stageRow('NUMBER', val, nb.skipped ? 'is-skip' : (nb.accepted ? 'is-ok' : 'is-bad')));
    }
    els.scanStageReport.innerHTML = rows.join('');
  }

  // Card thumbnails come in two shapes: catalog entries store an image
  // prefix (append /low.webp); fetched TCGdex details store a full URL.
  function scanCardThumb(card) {
    const img = String(card?.image || '');
    if (!img) return '';
    if (/\.(webp|png|jpe?g)$/i.test(img)) return img;
    return img + '/low.webp';
  }

  // A scan candidate reduced to what the feed/verify modal needs later
  // (the result itself is not kept in memory across scans).
  function scanCandidateEntry(c, isBest) {
    const card = c.card || {};
    return {
      id: card.id,
      name: card.name || 'Unknown',
      setName: card.setName || card.set?.name || '',
      localId: String(card.localId || ''),
      image: scanCardThumb(card),
      evidence: scanEvidenceLine(c),
      total: Math.round((Number(c.total) || 0) * 100),
      isBest: !!isBest,
    };
  }

  async function scanAddMatch(id, btn) {
    if (!id) return;
    if (btn) { btn.disabled = true; btn.textContent = '...'; }
    const lang = els.scanApiLangSelect?.value || 'en';
    try {
      let usedLang = lang;
      let p = null;
      try { p = await addPrintingById(id, lang, 'scan'); }
      catch (err) {
        if (lang !== 'en') { usedLang = 'en'; p = await addPrintingById(id, 'en', 'scan'); }
        else throw err;
      }
      if (btn) btn.textContent = 'ADDED';
      addScanLog({
        status: 'good',
        title: 'Added: ' + (p?.name || id),
        text: `${p?.set?.name || ''} #${p?.localId || ''} (${usedLang.toUpperCase()}, ${id})`,
        imgData: p?.image || '',
        meta: { bestId: id },
      });
      scanSetStatus(`Added ${p?.name || id} to the collection.`);
      refreshAfterChange();
      return true;
    } catch (err) {
      console.error(err);
      if (btn) { btn.textContent = 'ERR'; btn.disabled = false; }
      addScanLog({ status: 'warn', title: 'Add failed', text: `Could not add ${id}: ${err.message || err}`, imgData: '' });
      scanSetStatus(`Could not add ${id}: ${err.message || err}`);
      return false;
    }
  }

  // ---- scan feed ----------------------------------------------------------------
  function getScanLog() {
    try {
      const arr = JSON.parse(localStorage.getItem(SCAN_LOG_KEY) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch { return []; }
  }
  function saveScanLog(list) {
    try { localStorage.setItem(SCAN_LOG_KEY, JSON.stringify(list)); } catch (_) { /* quota */ }
  }
  function clearScanLog() { saveScanLog([]); renderScanLog(); }

  async function addScanLog({ status, title, text, imgData, meta }) {
    const entry = { id: uid(), status: status || 'info', title: title || '', text: text || '', imgData: '', meta: meta || null, ts: now() };
    const list = getScanLog();
    list.unshift(entry);
    while (list.length > 24) list.pop();
    try { entry.imgData = await scanThumbnail(imgData || '', 220); } catch { entry.imgData = ''; }
    saveScanLog(list);
    renderScanLog();
    return entry;
  }

  function renderScanLog() {
    if (!els.scanLogList) return;
    const list = getScanLog();
    if (!list.length) {
      els.scanLogList.innerHTML = '<div class="empty-note small">No scans yet.</div>';
      return;
    }
    els.scanLogList.innerHTML = list.map(e => {
      const status = e.status || 'info';
      const label = status === 'good' ? 'OK' : status === 'warn' ? 'MISS' : 'INFO';
      const cands = Array.isArray(e.meta?.candidates) ? e.meta.candidates : [];
      const best = cands.find(c => c.isBest) || cands[0] || null;
      const name = best ? best.name : (e.title || 'Scan');
      const sub = best
        ? `${best.setName} #${best.localId}${best.evidence ? ' · ' + best.evidence : ''}`
        : (e.text || '');
      const inColl = best && store.printings[best.id] && isOwnedPrinting(store.printings[best.id]);
      return `
        <div class="scan-feed-item is-${status}" data-scan-id="${esc(e.id)}">
          ${e.imgData ? `<img class="scan-feed-thumb" src="${e.imgData}" alt="${esc(name)}" loading="lazy" />` : `<div class="scan-feed-thumb scan-feed-thumb-empty">${label}</div>`}
          <div class="scan-feed-info">
            <div class="scan-feed-title-row">
              <span class="scan-feed-name">${esc(name)}</span>
              <span class="scan-feed-tag is-${status}">${label}</span>
              ${inColl ? '<span class="scan-feed-tag is-owned">OWNED</span>' : ''}
            </div>
            <div class="scan-feed-sub" title="${esc(sub)}">${esc(sub)}</div>
            <div class="scan-feed-actions">
              ${best && status === 'good' ? `<button type="button" class="mini-btn primary" data-scan-add="${esc(best.id)}">ADD${inColl ? ' +1' : ''}</button>` : ''}
              <button type="button" class="mini-btn" data-scan-verify="${esc(e.id)}">VERIFY</button>
            </div>
          </div>
        </div>`;
    }).join('');
    $$('[data-scan-add]', els.scanLogList).forEach(btn => {
      btn.addEventListener('click', () => scanAddMatch(btn.getAttribute('data-scan-add'), btn));
    });
    $$('[data-scan-verify]', els.scanLogList).forEach(btn => {
      btn.addEventListener('click', () => {
        const entry = list.find(x => x.id === btn.getAttribute('data-scan-verify'));
        if (entry) openScanVerify(entry);
      });
    });
  }

  // ---- verify modal ---------------------------------------------------------------
  // Every feed row can open this: pick the right card from the scan's candidates
  // (or search the whole database) and add it.
  function openScanVerify(entry) {
    scanState.verifyEntry = entry || {};
    scanState.verifyExtra = [];
    const cands = Array.isArray(entry?.meta?.candidates) ? entry.meta.candidates : [];
    scanState.verifySelected = entry?.meta?.bestId || cands[0]?.id || '';
    if (els.scanVerifySearchInput) els.scanVerifySearchInput.value = '';
    renderScanVerify();
    els.scanVerifyModal.classList.remove('hidden');
    els.scanVerifyModal.setAttribute('aria-hidden', 'false');
  }
  function closeScanVerify() {
    if (!els.scanVerifyModal) return;
    els.scanVerifyModal.classList.add('hidden');
    els.scanVerifyModal.setAttribute('aria-hidden', 'true');
  }
  function scanVerifyCandidates() {
    const base = Array.isArray(scanState.verifyEntry?.meta?.candidates) ? scanState.verifyEntry.meta.candidates : [];
    const seen = new Set();
    return [...base, ...(scanState.verifyExtra || [])].filter(c => {
      if (!c || !c.id || seen.has(c.id)) return false;
      seen.add(c.id);
      return true;
    });
  }
  function renderScanVerify() {
    if (!els.scanVerifyList) return;
    const entry = scanState.verifyEntry || {};
    if (els.scanVerifyCapture) {
      els.scanVerifyCapture.innerHTML = entry.imgData
        ? `<img src="${entry.imgData}" alt="Captured card" />`
        : '<div class="scan-verify-noimg">No capture stored</div>';
    }
    const cands = scanVerifyCandidates();
    els.scanVerifyList.innerHTML = cands.length ? cands.map(c => {
      const checked = c.id === scanState.verifySelected;
      return `
        <label class="scan-verify-option ${checked ? 'is-selected' : ''}">
          <input type="radio" name="scanVerifyPick" value="${esc(c.id)}" ${checked ? 'checked' : ''} />
          ${c.image ? `<img class="scan-verify-img" src="${esc(c.image)}" alt="${esc(c.name)}" loading="lazy" />` : '<div class="scan-verify-img scan-verify-img-empty">?</div>'}
          <div class="scan-verify-text">
            <div class="scan-verify-name">${esc(c.name)}</div>
            <div class="scan-verify-sub">${esc(c.setName || '')} #${esc(c.localId || '?')} · ${esc(c.evidence || '')}</div>
          </div>
          <div class="scan-verify-conf">${Number.isFinite(c.total) ? c.total + '%' : ''}</div>
        </label>`;
    }).join('') : '<div class="empty-note small">No candidates for this scan. Search below.</div>';
    $$('input[name="scanVerifyPick"]', els.scanVerifyList).forEach(input => {
      input.addEventListener('change', () => {
        scanState.verifySelected = input.value;
        renderScanVerify();
      });
    });
    if (els.scanVerifyAddBtn) {
      els.scanVerifyAddBtn.disabled = !scanState.verifySelected;
      els.scanVerifyAddBtn.textContent = 'ADD SELECTED';
    }
  }

  async function scanVerifySearch() {
    const raw = String(els.scanVerifySearchInput?.value || '').trim();
    if (!raw) return;
    const lang = els.scanApiLangSelect?.value || 'en';
    if (els.scanVerifySearchBtn) { els.scanVerifySearchBtn.disabled = true; els.scanVerifySearchBtn.textContent = '...'; }
    try {
      const extra = [];
      const setNum = raw.match(/^([a-zA-Z0-9]+)[-\s]+(\d+[a-zA-Z]?)$/);
      if (setNum) {
        const setId = setNum[1].toLowerCase(), localId = setNum[2];
        for (const id of cardIdVariants(setId, localId)) {
          for (const l of langFallbackOrder(lang)) {
            try {
              const card = normalizeCard(await getCardDetail(id, l), l);
              extra.push({ id: card.id, name: card.name, setName: card.set?.name || '', localId: card.localId, image: scanCardThumb(card), evidence: 'typed number', total: NaN });
              break;
            } catch (_) { /* try next */ }
          }
          if (extra.length) break;
        }
      } else {
        const results = await searchCardsByName(raw, lang);
        for (const r of (Array.isArray(results) ? results : []).slice(0, 12)) {
          try {
            const card = normalizeCard(await getCardDetail(r.id, lang), lang);
            extra.push({ id: card.id, name: card.name, setName: card.set?.name || '', localId: card.localId, image: scanCardThumb(card), evidence: 'name search', total: NaN });
          } catch (_) { /* skip */ }
        }
      }
      scanState.verifyExtra = [...(scanState.verifyExtra || []), ...extra];
      if (extra.length && !scanState.verifySelected) scanState.verifySelected = extra[0].id;
      if (!extra.length) scanSetStatus(`Nothing in TCGdex matches "${raw}".`);
      renderScanVerify();
      if (els.scanVerifySearchInput) els.scanVerifySearchInput.value = '';
    } catch (err) {
      console.error(err);
      scanSetStatus('Verify search failed: ' + (err.message || err));
    } finally {
      if (els.scanVerifySearchBtn) { els.scanVerifySearchBtn.disabled = false; els.scanVerifySearchBtn.textContent = 'SEARCH'; }
    }
  }

  function openScanSettings() {
    if (!els.scanSettingsModal) return;
    els.scanSettingsModal.classList.remove('hidden');
    els.scanSettingsModal.setAttribute('aria-hidden', 'false');
    refreshScanIndexStatus();
  }
  function closeScanSettings() {
    if (!els.scanSettingsModal) return;
    els.scanSettingsModal.classList.add('hidden');
    els.scanSettingsModal.setAttribute('aria-hidden', 'true');
  }

  async function refreshScanIndexStatus() {
    if (!els.scanIndexStatus) return;
    if (scanState.index) {
      els.scanIndexStatus.textContent = `Art index ready: ${scanState.index.count.toLocaleString()} cards, ${scanState.index.dim}-dim DINOv2 embeddings.`;
      return;
    }
    els.scanIndexStatus.textContent = 'Art index not loaded yet. Open the scanner to load it.';
  }

  // ---- camera -------------------------------------------------------------------
  function isMobileLayout() { return window.matchMedia('(max-width: 700px)').matches; }

  function scanSyncButtons() {
    const on = !!scanState.stream;
    if (els.scanStartBtn) els.scanStartBtn.textContent = on ? 'STOP' : 'START';
    if (els.scanCaptureBtn) els.scanCaptureBtn.textContent = on ? 'SCAN CARD' : 'START + SCAN';
    if (els.scanAutoBtn) {
      els.scanAutoBtn.textContent = `AUTO: ${scanState.auto ? 'ON' : 'OFF'}`;
      els.scanAutoBtn.setAttribute('aria-pressed', String(scanState.auto));
      els.scanAutoBtn.classList.toggle('is-on', scanState.auto);
    }
  }

  async function startCamera() {
    if (scanState.stream) return true;
    if (!navigator.mediaDevices?.getUserMedia) {
      scanSetStatus('This browser has no camera API. Use USE A PHOTO or type the card instead.');
      return false;
    }
    try {
      els.scanStatusBadge.textContent = 'STARTING...';
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
        audio: false,
      });
      scanState.stream = stream;
      els.scanVideo.srcObject = stream;
      await els.scanVideo.play();
      try {
        const track = stream.getVideoTracks()[0];
        const caps = track.getCapabilities ? track.getCapabilities() : {};
        if (caps.width?.max) {
          await track.applyConstraints({ width: { ideal: Math.min(4096, caps.width.max) }, height: { ideal: Math.min(3072, caps.height.max) } });
        }
      } catch (_) { /* keep what we got */ }
      els.scanStatusBadge.textContent = 'CAMERA READY';
      scanSyncButtons();
      const w = els.scanVideo.videoWidth || 0, h = els.scanVideo.videoHeight || 0;
      scanSetStatus(`Camera ready (${w}x${h}). ${w && w < 1000 ? 'LOW RESOLUTION - OCR will struggle; use USE A PHOTO if a scan fails. ' : ''}Fill the frame with the card, then press SCAN CARD (or turn AUTO on).`);
      return true;
    } catch (err) {
      console.error(err);
      els.scanStatusBadge.textContent = 'CAMERA ERROR';
      scanSetStatus('Could not start the camera: ' + (err.message || err) + '. Use USE A PHOTO or type the card instead.');
      return false;
    }
  }

  function stopCamera() {
    if (scanState.stream) {
      scanState.stream.getTracks().forEach(t => t.stop());
      scanState.stream = null;
    }
    if (els.scanVideo) els.scanVideo.srcObject = null;
    if (els.scanStatusBadge) els.scanStatusBadge.textContent = 'CAMERA OFF';
    scanSyncButtons();
  }

  // Map the alignment frame to video pixels through the object-fit: cover
  // transform. Uses the real DOM rects, not hardcoded fractions.
  function guideRectInVideo(video) {
    const vw = video.videoWidth || 0;
    const vh = video.videoHeight || 0;
    if (!vw || !vh || !els.scanOverlayFrame) return { sx: 0, sy: 0, sw: vw, sh: vh };
    const vr = video.getBoundingClientRect();
    const gr = els.scanOverlayFrame.getBoundingClientRect();
    if (!vr.width || !vr.height || !gr.width || !gr.height) return { sx: 0, sy: 0, sw: vw, sh: vh };
    const scale = Math.max(vr.width / vw, vr.height / vh);
    const offX = (vr.width - vw * scale) / 2;
    const offY = (vr.height - vh * scale) / 2;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const sx = clamp((gr.left - vr.left - offX) / scale, 0, vw - 1);
    const sy = clamp((gr.top - vr.top - offY) / scale, 0, vh - 1);
    const ex = clamp((gr.right - vr.left - offX) / scale, sx + 1, vw);
    const ey = clamp((gr.bottom - vr.top - offY) / scale, sy + 1, vh);
    return { sx, sy, sw: ex - sx, sh: ey - sy };
  }

  function captureFromVideo() {
    const video = els.scanVideo;
    if (!video || !video.videoWidth) return null;
    const r = guideRectInVideo(video);
    const scale = Math.min(3, Math.max(1, 900 / Math.max(1, Math.min(r.sw, r.sh))));
    const c = makeCanvas(r.sw * scale, r.sh * scale);
    const ctx = canvasCtx(c);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(video, r.sx, r.sy, r.sw, r.sh, 0, 0, c.width, c.height);
    return c;
  }

  // ---- one scan -------------------------------------------------------------------
  async function scanRunOnCanvas(sourceCanvas, originLabel) {
    if (scanState.busy) return;
    scanState.busy = true;
    if (els.scanCaptureBtn) els.scanCaptureBtn.disabled = true;
    try {
      // Guide captures already contain the card; the detector only tightens
      // the crop when a card-shaped region clearly dominates the frame.
      const tightened = cardCanvasFrom(sourceCanvas);
      const cardCanvas = tightened.canvas;
      const quality = analyzeCapture(cardCanvas);
      if (!quality.ok) {
        renderScanReport({ quality });
        scanSetStatus('Scan rejected: ' + quality.reasons.join('; ') + '.', 'bad');
        await addScanLog({ status: 'warn', title: 'Unusable picture', text: quality.reasons.join('; '), imgData: canvasToDataUrl(cardCanvas, 0.8), meta: { origin: originLabel || 'camera', candidates: [] } });
        return;
      }
      scanSetStatus('Reading the card... (name → art → text → number)', '');
      const result = await scanIdentify(cardCanvas);
      scanState.lastResult = result;
      renderScanReport(result.report);
      const thumb = canvasToDataUrl(cardCanvas, 0.8);
      const candidates = (result.ranked || []).map(c => scanCandidateEntry(c, !!(result.best && c.card.id === result.best.card.id)));
      if (result.ok) {
        const best = result.best;
        const twins = result.ranked.filter(c => norm(c.card.name) === norm(best.card.name) && c.art >= best.art - 0.02).length;
        const status = twins > 1
          ? `Same artwork in ${twins} printings (${best.card.name}). Check the set symbol/number and pick the right one in VERIFY.`
          : `Best match: ${best.card.name} - ${best.card.setName} #${best.card.localId} (${Math.round(best.total * 100)}%). Confirm it in the feed.`;
        scanSetStatus(status, 'good');
        await addScanLog({
          status: 'good',
          title: `Match: ${best.card.name}`,
          text: `${best.card.setName} #${best.card.localId} (${best.card.id}) - ${scanEvidenceLine(best)}`,
          imgData: thumb,
          meta: { bestId: best.card.id, candidates, origin: originLabel || 'camera' },
        });
      } else {
        scanSetStatus(result.message || 'No match.', 'bad');
        await addScanLog({
          status: 'warn',
          title: 'No confident match',
          text: result.message || '',
          imgData: thumb,
          meta: { candidates, origin: originLabel || 'camera' },
        });
      }
    } catch (err) {
      console.error(err);
      scanSetStatus('Scan failed: ' + (err.message || err), 'bad');
      await addScanLog({ status: 'warn', title: 'Scan failed', text: String(err.message || err), imgData: '', meta: { candidates: [] } });
    } finally {
      scanState.busy = false;
      if (els.scanCaptureBtn) els.scanCaptureBtn.disabled = false;
    }
  }

  async function scanCaptureOnce() {
    if (!scanState.stream) {
      const started = await startCamera();
      if (!started) return;
      scanSetStatus('Camera started. Align the card and press SCAN CARD again.');
      return;
    }
    const canvas = captureFromVideo();
    if (!canvas) { scanSetStatus('Camera frame was not ready. Try again.'); return; }
    await scanRunOnCanvas(canvas, 'camera');
  }

  // ---- autoscan ---------------------------------------------------------------------
  function frameSignature() {
    const video = els.scanVideo;
    if (!video || !video.videoWidth) return null;
    const c = makeCanvas(24, 32);
    canvasCtx(c).drawImage(video, 0, 0, 24, 32);
    const d = canvasCtx(c).getImageData(0, 0, 24, 32).data;
    const sig = new Float32Array(24 * 32);
    for (let i = 0; i < 24 * 32; i++) sig[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    return sig;
  }

  function sigDistance(a, b) {
    if (!a || !b || a.length !== b.length) return Infinity;
    let s = 0;
    for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
    return s / a.length;
  }

  function scanAutoTick() {
    if (!scanState.auto || scanState.busy || !scanState.stream) return;
    const sig = frameSignature();
    if (!sig) return;
    if (!scanState.autoSig) { scanState.autoSig = sig; scanState.autoStableSince = now(); return; }
    const dist = sigDistance(sig, scanState.autoSig);
    scanState.autoSig = sig;
    if (dist > 8) {
      // Scene changed: reset stability and release the hold.
      scanState.autoStableSince = now();
      scanState.autoHold = false;
      return;
    }
    if (scanState.autoHold) return;
    if (now() - scanState.autoStableSince > 700) {
      scanState.autoHold = true;
      scanCaptureOnce();
    }
  }

  function setAutoScan(on) {
    scanState.auto = !!on;
    scanState.autoSig = null;
    scanState.autoStableSince = now();
    scanState.autoHold = false;
    if (scanState.autoTimer) { clearInterval(scanState.autoTimer); scanState.autoTimer = null; }
    if (scanState.auto) {
      scanState.autoTimer = setInterval(scanAutoTick, 400);
      scanSetStatus('AUTO is on: hold a card steady in the frame. Each new card is scanned once.');
    } else {
      scanSetStatus('AUTO is off. Press SCAN CARD for each card.');
    }
    scanSyncButtons();
  }

  // ---- manual entry --------------------------------------------------------------------
  async function runScanManual() {
    const raw = String(els.scanManualInput?.value || '').trim();
    if (!raw) { scanSetStatus('Type a card name or a set-number first (e.g. sv2a-001).'); return; }
    const lang = els.scanApiLangSelect?.value || 'en';
    const setNum = raw.match(/^([a-zA-Z0-9]+)[-\s]+(\d+[a-zA-Z]?)$/);
    if (setNum) {
      const setId = setNum[1].toLowerCase();
      const localId = setNum[2];
      scanSetStatus(`Looking up ${setId}-${localId}...`);
      for (const id of cardIdVariants(setId, localId)) {
        for (const l of langFallbackOrder(lang)) {
          try {
            const card = normalizeCard(await getCardDetail(id, l), l);
            renderScanReport({ number: { accepted: true, resolved: [{ setId, localId }], raw: raw } });
            scanSetStatus(`Found ${card.name} (${card.set?.name || setId} #${card.localId}).`);
            if (els.scanManualInput) els.scanManualInput.value = '';
            openScanVerify({
              id: 'manual-' + now(),
              imgData: '',
              meta: {
                bestId: card.id,
                candidates: [{ id: card.id, name: card.name, setName: card.set?.name || '', localId: card.localId, image: scanCardThumb(card), evidence: 'typed number', total: NaN, isBest: true }],
              },
            });
            return;
          } catch (_) { /* try next */ }
        }
      }
      scanSetStatus(`Nothing found for ${setId}-${localId} in any language TCGdex has. Check the set id and number.`, 'bad');
      return;
    }
    scanSetStatus(`Searching the database for "${raw}"...`);
    try {
      const results = await searchCardsByName(raw, lang);
      const list = Array.isArray(results) ? results : [];
      if (!list.length) { scanSetStatus(`No card in TCGdex is named like "${raw}".`, 'bad'); return; }
      const candidates = [];
      for (const r of list.slice(0, 12)) {
        try {
          const card = normalizeCard(await getCardDetail(r.id, lang), lang);
          candidates.push({ id: card.id, name: card.name, setName: card.set?.name || '', localId: card.localId, image: scanCardThumb(card), evidence: 'name search', total: NaN, isBest: candidates.length === 0 });
        } catch (_) { /* skip */ }
      }
      if (!candidates.length) { scanSetStatus(`TCGdex knows "${raw}" but no card details could be loaded.`, 'bad'); return; }
      renderScanReport({ name: { raw, accepted: true, best: { name: list[0].name, score: 1 } } });
      scanSetStatus(`${list.length} cards named like "${raw}". Pick the right one in VERIFY.`);
      openScanVerify({ id: 'manual-' + now(), imgData: '', meta: { bestId: candidates[0].id, candidates } });
    } catch (err) {
      scanSetStatus('Name search failed: ' + (err.message || err), 'bad');
    }
  }

  function openScanner() {
    els.scannerDrawer.classList.remove('hidden');
    els.scannerDrawer.setAttribute('aria-hidden', 'false');
    document.body.classList.add('scanner-open');
    if (isMobileLayout()) els.scannerDrawer.scrollTop = 0;
    else els.scannerDrawer.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    // Warm the art index in the background; it is needed for every scan.
    scanLoadIndex().then(() => {
      if (els.scanIndexStatus) refreshScanIndexStatus();
      scanSetStatus('Art index ready. Frame a card and press SCAN CARD.');
      // Warm the embedder too so the first scan is not stuck loading 24 MB.
      scanEnsureModel().catch(() => {});
    }).catch(err => {
      console.error(err);
      scanSetStatus('Art index failed to load: ' + (err.message || err), 'bad');
    });
  }

  function closeScanner() {
    setAutoScan(false);
    stopCamera();
    closeScanSettings();
    closeScanVerify();
    els.scannerDrawer.classList.add('hidden');
    els.scannerDrawer.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('scanner-open');
  }

  function toggleScanner() {
    if (els.scannerDrawer.classList.contains('hidden')) openScanner();
    else closeScanner();
  }

  // ---- collection detail modal (kept with the UI it belongs to) ---------------------
  function openDetailModal() {
    if (!els.detailModal) return;
    els.detailModal.classList.remove('hidden');
    els.detailModal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  }
  function closeDetailModal() {
    if (!els.detailModal) return;
    els.detailModal.classList.add('hidden');
    els.detailModal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  }

  // ---- wiring ---------------------------------------------------------------------
  function bindScanner() {
    els.cameraScanBtn.addEventListener('click', toggleScanner);
    if (els.scanFabBtn) els.scanFabBtn.addEventListener('click', toggleScanner);
    els.scannerCloseBtn.addEventListener('click', closeScanner);
    els.scanStartBtn.addEventListener('click', () => { if (scanState.stream) stopCamera(); else startCamera(); });
    els.scanCaptureBtn.addEventListener('click', scanCaptureOnce);
    els.scanAutoBtn.addEventListener('click', () => {
      if (scanState.auto) setAutoScan(false);
      else { setAutoScan(true); if (!scanState.stream) startCamera(); }
    });
    els.scanSettingsBtn.addEventListener('click', openScanSettings);
    els.scanSettingsCloseBtn.addEventListener('click', closeScanSettings);
    els.scanSettingsBackdrop.addEventListener('click', closeScanSettings);
    if (els.scanVerifyCloseBtn) els.scanVerifyCloseBtn.addEventListener('click', closeScanVerify);
    if (els.scanVerifyBackdrop) els.scanVerifyBackdrop.addEventListener('click', closeScanVerify);
    if (els.scanVerifySearchBtn) els.scanVerifySearchBtn.addEventListener('click', scanVerifySearch);
    if (els.scanVerifySearchInput) els.scanVerifySearchInput.addEventListener('keydown', e => { if (e.key === 'Enter') scanVerifySearch(); });
    if (els.scanVerifyAddBtn) els.scanVerifyAddBtn.addEventListener('click', async () => {
      const id = scanState.verifySelected;
      if (!id) return;
      const ok = await scanAddMatch(id, els.scanVerifyAddBtn);
      if (ok) closeScanVerify();
    });
    if (els.scanManualShortcutBtn) els.scanManualShortcutBtn.addEventListener('click', () => {
      openScanSettings();
      setTimeout(() => { try { els.scanManualInput?.focus(); } catch (_) {} }, 60);
    });
    els.scanManualBtn.addEventListener('click', runScanManual);
    if (els.scanManualInput) els.scanManualInput.addEventListener('keydown', e => { if (e.key === 'Enter') runScanManual(); });
    els.scanClearBtn.addEventListener('click', clearScanLog);
    els.scanPhotoInput.addEventListener('change', async e => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const dataUrl = await fileToDataUrl(file);
        const img = await loadImageEl(dataUrl);
        const source = makeCanvas(img.naturalWidth, img.naturalHeight);
        canvasCtx(source).drawImage(img, 0, 0);
        scanSetStatus('Scanning photo...');
        await scanRunOnCanvas(source, 'photo');
      } catch (err) {
        console.error(err);
        scanSetStatus('Could not read that photo: ' + (err.message || err), 'bad');
      }
    });
    if (els.detailCloseBtn) els.detailCloseBtn.addEventListener('click', closeDetailModal);
    if (els.detailModalBackdrop) els.detailModalBackdrop.addEventListener('click', closeDetailModal);
    if (els.detailLoadCardsBtn) els.detailLoadCardsBtn.addEventListener('click', () => { loadDetailAllCards(true); });
    if (els.detailCardLangSelect) els.detailCardLangSelect.addEventListener('change', () => { loadDetailAllCards(true); });

    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (els.scanVerifyModal && !els.scanVerifyModal.classList.contains('hidden')) { closeScanVerify(); return; }
      if (els.scanSettingsModal && !els.scanSettingsModal.classList.contains('hidden')) { closeScanSettings(); return; }
      if (els.detailModal && !els.detailModal.classList.contains('hidden')) { closeDetailModal(); return; }
      if (els.scannerDrawer && !els.scannerDrawer.classList.contains('hidden')) { closeScanner(); return; }
    });
  }

  // Debug handle for troubleshooting scans from the console.
  // Open the app with ?scanDebug in the URL to get it.
  if (new URLSearchParams(location.search).has('scanDebug')) {
    window.__scanDebug = {
      state: scanState,
      loadIndex: scanLoadIndex,
      loadModel: scanEnsureModel,
      embed: scanEmbedCanvas,
      nearest: scanNearestArt,
      detectCardBox,
      cardCanvasFrom,
      analyzeCapture,
      cropRegion,
      preprocessForOcr,
      ocr: scanOcrCanvas,
      cleanName: scanCleanName,
      fuzzyNames: scanFuzzyNames,
      parseNumbers: parseNumberReadings,
      identify: scanIdentify,
      loadImage: loadImageEl,
      loadSetMeta: scanLoadSetMeta,
    };
  }

  // -------------------- EXPORT / IMPORT --------------------
  function exportCollection() {
    const payload = {
      exportedAt: new Date().toISOString(),
      app: 'masterdex',
      version: 1,
      store,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pokedex-collection-${new Date().toISOString().slice(0,10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function importCollection(file) {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const incoming = parsed.store || parsed;
      if (!incoming || typeof incoming !== 'object' || !incoming.printings) {
        alert('That file does not look like a Pokédex collection export.');
        return;
      }
      if (!confirm('Import this collection? This will MERGE with your current collection (existing entries kept).')) return;
      // Merge printings
      const current = loadStore();
      for (const [id, p] of Object.entries(incoming.printings || {})) {
        if (!current.printings[id]) {
          current.printings[id] = p;
        } else {
          // merge: keep owned/qty max
          const ex = current.printings[id];
          ex.owned = ex.owned || p.owned;
          ex.qty = Math.max(Number(ex.qty)||0, Number(p.qty)||0);
          if (ex.qty > 0) ex.owned = true;
          ex.ownedVariants = { ...(p.ownedVariants || {}), ...(ex.ownedVariants || {}) };
        }
      }
      // Merge goals
      const existingGoalIds = new Set((current.goals || []).map(g => g.id));
      for (const g of (incoming.goals || [])) {
        if (!g.id || !existingGoalIds.has(g.id)) current.goals.push(g);
      }
      // Merge display choices
      current.displayChoices = { ...(incoming.displayChoices || {}), ...(current.displayChoices || {}) };
      store = current;
      saveStore();
      refreshAfterChange();
      renderGoals();
      alert('Import complete.');
    } catch (err) {
      console.error(err);
      alert('Import failed: ' + (err.message || err));
    } finally {
      els.importInput.value = '';
    }
  }

  // -------------------- EVO PRELOAD --------------------
  async function preloadOwnedEvolution() {
    const groups = buildPokemonGroups().filter(g => g.ownedPrintingCount > 0 && g.dex !== 99999);
    const missing = groups.filter(g => !evoCache.byDex[g.dex]).slice(0, 60);
    if (!missing.length) return;
    // fetch in small batches to be polite
    await mapLimit(missing, 3, async (g) => {
      try { await fetchEvolutionForDex(g.dex); } catch { /* ignore */ }
    });
    // Refresh if on collection view with evo sort
    if (ui.tab === 'collection' && ui.collectionSort === 'evo-az') {
      renderCollection();
    }
  }

  // -------------------- INIT --------------------
  function bind() {
    els.loginForm.addEventListener('submit', handleLogin);
    els.logoutBtn.addEventListener('click', handleLogout);
    els.loginLensBtn.addEventListener('click', () => {
      els.loginError.textContent = 'Scanner available after login. Open the Pokédex first.';
    });

    bindTabs();
    bindCollectionControls();
    bindDetailActions();
    bindLibrary();
    bindGoals();
    bindScanner();

    if (els.gameModeToggle) {
      els.gameModeToggle.addEventListener('click', () => {
        gameModeOn = !gameModeOn;
        prefs.gameMode = gameModeOn;
        savePrefs();
        applyGameMode();
      });
    }

    els.exportBtn.addEventListener('click', exportCollection);
    els.importInput.addEventListener('change', (e) => importCollection(e.target.files?.[0]));
  }

  function init() {
    bind();
    renderScanLog();
    applyGameMode();
    setupHelpToggles();
    scanSyncButtons();

    if (isLoggedIn()) {
      showApp();
    } else {
      showLogin();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

})();





