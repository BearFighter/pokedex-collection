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

  // Cached set-id lists, so OCR guesses like "ba" can be checked against real sets.
  const setListCache = new Map(); // lang -> Set<string> | null (null = could not fetch)
  async function getSetIds(lang) {
    const l = String(lang || 'en').toLowerCase();
    if (setListCache.has(l)) return setListCache.get(l);
    try {
      const sets = await fetchJson(`${API_BASE}/${encodeURIComponent(l)}/sets`);
      const ids = new Set((Array.isArray(sets) ? sets : []).map(s => String(s.id || '').toLowerCase()).filter(Boolean));
      setListCache.set(l, ids);
      return ids;
    } catch {
      setListCache.set(l, null);
      return null;
    }
  }

  // true = real set, false = definitely not a set, null = could not check (offline)
  async function isKnownSetId(setId, dbLang) {
    const id = String(setId || '').toLowerCase();
    if (!id) return false;
    let checked = false;
    for (const lang of langFallbackOrder(dbLang)) {
      const ids = await getSetIds(lang);
      if (!ids) continue;
      checked = true;
      if (ids.has(id)) return true;
    }
    return checked ? false : null;
  }

  // Set Context accepts the TCGdex set id (sv2a) or the set name
  // ("Paldea Evolved", "151"), because nobody should need to know TCGdex ids
  // to scan a card. Names come from the same /sets endpoint used elsewhere.
  async function resolveSetToken(token, dbLang) {
    const t = String(token || '').trim().toLowerCase();
    if (!t) return '';
    if (await isKnownSetId(t, dbLang) === true) return t;
    let prefixHit = '';
    for (const lang of langFallbackOrder(dbLang)) {
      const meta = await getSetMeta(lang);
      if (!meta) continue;
      const exact = meta.find(s => s.name && s.name.toLowerCase() === t);
      if (exact) return exact.id;
      // "paldea" should work when only one set name starts with it.
      if (!prefixHit) {
        const pref = meta.filter(s => s.name && s.name.toLowerCase().startsWith(t));
        if (pref.length === 1) prefixHit = pref[0].id;
      }
    }
    return prefixHit;
  }

  // Set metadata (id, name, card count) cached per language.
  const setMetaCache = new Map(); // lang -> [{id,name,total}] | null
  async function getSetMeta(lang) {
    const l = String(lang || 'en').toLowerCase();
    if (setMetaCache.has(l)) return setMetaCache.get(l);
    try {
      const sets = await fetchJson(`${API_BASE}/${encodeURIComponent(l)}/sets`);
      const meta = (Array.isArray(sets) ? sets : []).map(s => ({
        id: String(s.id || '').toLowerCase(),
        name: s.name || '',
        // The printed total on a card ("062/193") is the official count;
        // "total" also counts secret rares (Paldea Evolved: 193 vs 279).
        total: Number(s.cardCount?.total) || 0,
        official: Number(s.cardCount?.official) || 0,
      })).filter(s => s.id);
      setMetaCache.set(l, meta);
      return meta;
    } catch { setMetaCache.set(l, null); return null; }
  }

  // The printed total on a card ("58/102" -> 102) identifies sets by their
  // card count, even when the set code itself is unreadable. Check both the
  // official count (what is printed) and the total (secrets included).
  async function findSetsByCardTotal(total, dbLang) {
    const n = Number(total);
    if (!n) return [];
    const seen = new Map();
    for (const lang of langFallbackOrder(dbLang)) {
      const meta = await getSetMeta(lang);
      if (!meta) continue;
      for (const s of meta) {
        const officialMatch = s.official === n;
        if (!officialMatch && s.total !== n) continue;
        const prev = seen.get(s.id);
        if (!prev) seen.set(s.id, { ...s, lang, officialMatch });
        else if (officialMatch && !prev.officialMatch) seen.set(s.id, { ...prev, officialMatch: true });
      }
    }
    // A printed-total match outranks a total-with-secrets match.
    return [...seen.values()].sort((a, b) => (b.officialMatch ? 1 : 0) - (a.officialMatch ? 1 : 0));
  }

  // Cheap exact-number lookup across a short list of candidate sets.
  async function resolveNumberAcrossSets(sets, localId, dbLang) {
    const found = [];
    for (const s of sets.slice(0, 8)) {
      let hit = null;
      // The set may not exist in the selected database language; fall back to
      // the language the set was discovered in.
      for (const lang of [...new Set([dbLang, s.lang].filter(Boolean))]) {
        for (const id of cardIdVariants(s.id, localId).slice(0, 3)) {
          try { hit = { detail: await getCardDetail(id, lang), id, set: s }; break; }
          catch (_) { /* try next form */ }
        }
        if (hit) break;
      }
      if (hit) found.push(hit);
    }
    return found;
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
    scanStream: null,
    scanBusy: false,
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
    scanLangSelect: $('scanLangSelect'),
    scanApiLangSelect: $('scanApiLangSelect'),
    scanSetContext: $('scanSetContext'),
    scanCropSelect: $('scanCropSelect'),
    scanStartBtn: $('scanStartBtn'),
    scanCaptureBtn: $('scanCaptureBtn'),
    scanOcrBtn: $('scanOcrBtn'),
    scanVideo: $('scanVideo'),
    scanCanvas: $('scanCanvas'),
    scanStatusBadge: $('scanStatusBadge'),
    scanManualInput: $('scanManualInput'),
    scanManualBtn: $('scanManualBtn'),
    scanPhotoInput: $('scanPhotoInput'),
    scanStatus: $('scanStatus'),
    scanLogList: $('scanLogList'),
    scanClearBtn: $('scanClearBtn'),
    scanMatchStatus: $('scanMatchStatus'),
    scanMatches: $('scanMatches'),
    scanSettingsBtn: $('scanSettingsBtn'),
    scanSettingsModal: $('scanSettingsModal'),
    scanSettingsBackdrop: $('scanSettingsBackdrop'),
    scanSettingsCloseBtn: $('scanSettingsCloseBtn'),
    scanDetailModal: $('scanDetailModal'),
    scanDetailBackdrop: $('scanDetailBackdrop'),
    scanDetailCloseBtn: $('scanDetailCloseBtn'),
    scanDetailBody: $('scanDetailBody'),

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

  // -------------------- VISUAL MATCH (no OCR) --------------------
  // Art descriptor: 6x6 RGB block averages with the per-channel mean removed,
  // contrast normalised and quantised to int8 (108 values). Compared by mean
  // absolute difference. Measured far more robust to framing/lighting than
  // dHash-style bit hashes, which collapse on badly-framed captures.
  const matchCache = new Map(); // key: lang|setId -> { cards: [{id,localId,name,image,desc}] }
  const ART_WINDOWS = [
    [0.06, 0.06], // centre
    [0.00, 0.06], // shifted left
    [0.12, 0.06], // shifted right
    [0.06, 0.00], // shifted up
    [0.06, 0.12], // shifted down
  ];
  const ART_WINDOW_SIZE = 0.88;

  function artDescriptorFromImageData(imgData, w, h) {
    const grid = 6;
    const sums = new Float64Array(grid * grid * 3);
    const counts = new Float64Array(grid * grid);
    for (let y = 0; y < h; y++) {
      const gy = Math.min(grid - 1, Math.floor(y * grid / h));
      for (let x = 0; x < w; x++) {
        const gx = Math.min(grid - 1, Math.floor(x * grid / w));
        const i = (y * w + x) * 4;
        const b = gy * grid + gx;
        sums[b * 3] += imgData.data[i];
        sums[b * 3 + 1] += imgData.data[i + 1];
        sums[b * 3 + 2] += imgData.data[i + 2];
        counts[b]++;
      }
    }
    const blocks = grid * grid;
    const vals = new Float64Array(blocks * 3);
    for (let b = 0; b < blocks; b++) {
      const n = Math.max(1, counts[b]);
      vals[b * 3] = sums[b * 3] / n;
      vals[b * 3 + 1] = sums[b * 3 + 1] / n;
      vals[b * 3 + 2] = sums[b * 3 + 2] / n;
    }
    // remove per-channel mean
    const means = [0, 0, 0];
    for (let b = 0; b < blocks; b++) {
      means[0] += vals[b * 3]; means[1] += vals[b * 3 + 1]; means[2] += vals[b * 3 + 2];
    }
    means[0] /= blocks; means[1] /= blocks; means[2] /= blocks;
    let maxAbs = 0;
    for (let b = 0; b < blocks; b++) {
      for (let c = 0; c < 3; c++) {
        vals[b * 3 + c] -= means[c];
        maxAbs = Math.max(maxAbs, Math.abs(vals[b * 3 + c]));
      }
    }
    // contrast normalise and quantise
    const out = new Int8Array(blocks * 3);
    const scale = maxAbs > 0 ? 127 / maxAbs : 0;
    for (let i = 0; i < vals.length; i++) out[i] = Math.max(-127, Math.min(127, Math.round(vals[i] * scale)));
    return out;
  }

  function artDescriptorsFromSource(source, sw, sh) {
    const size = 48;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, sw, sh, 0, 0, size, size);
    const full = ctx.getImageData(0, 0, size, size);
    const ws = Math.round(size * ART_WINDOW_SIZE);
    return ART_WINDOWS.map(([fx, fy]) => {
      const sx = Math.min(size - ws, Math.round(size * fx));
      const sy = Math.min(size - ws, Math.round(size * fy));
      if (sx === 0 && sy === 0 && ws === size) return artDescriptorFromImageData(full, size, size);
      const win = ctx.getImageData(sx, sy, ws, ws);
      return artDescriptorFromImageData(win, ws, ws);
    });
  }

  function artDistance(a, b) {
    if (!a || !b || a.length !== b.length) return Infinity;
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
    return sum / a.length;
  }

  // Capture has several jittered windows; a reference has one. Keep the best.
  function artDistanceMin(captureDescs, refDesc) {
    if (!Array.isArray(captureDescs) || !captureDescs.length) return Infinity;
    let best = Infinity;
    for (const d of captureDescs) best = Math.min(best, artDistance(d, refDesc));
    return best;
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Image load failed: ' + url));
      img.src = url;
    });
  }

  async function loadSetForMatching(setId, lang) {
    const key = String(lang || 'en').toLowerCase() + '|' + String(setId || '').toLowerCase();
    if (matchCache.has(key)) return matchCache.get(key);

    const langs = langFallbackOrder(lang);
    let setData = null;
    let usedLang = lang;
    let cards = [];
    for (const l of langs) {
      try {
        const sd = await getSet(setId, l);
        const arr = Array.isArray(sd.cards) ? sd.cards : [];
        if (arr.length) { setData = sd; cards = arr; usedLang = l; break; }
      } catch (_) { /* try next */ }
    }
    if (!cards.length) throw new Error('No cards found for set ' + setId);

    const entry = { setId, lang: usedLang, name: setData?.name || setId, cards: [], ready: false };
    matchCache.set(key, entry);

    // Build card list with image URLs
    entry.cards = cards.map(c => {
      const img = c.image ? (c.image + '/low.webp') : '';
      return { id: c.id, localId: c.localId || '', name: c.name || '', image: img, desc: null };
    }).filter(c => c.image);

    return entry;
  }

  async function computeSetHashes(entry, onProgress) {
    if (entry.ready) return entry;
    const total = entry.cards.length;
    let done = 0;
    await mapLimit(entry.cards, 4, async (card) => {
      if (card.desc) { done++; return; }
      try {
        const img = await loadImage(card.image);
        card.desc = artDescriptorsFromSource(img, img.naturalWidth, img.naturalHeight)[0];
      } catch (e) {
        card.desc = null;
      }
      done++;
      if (onProgress) onProgress(done, total);
    });
    entry.ready = entry.cards.some(c => c.desc);
    return entry;
  }

  async function matchCaptureToSetContext(imgDataUrl, setId, lang) {
    const statusEl = els.scanMatchStatus;
    const matchesEl = els.scanMatches;
    if (!setId) {
      if (statusEl) statusEl.textContent = 'Pick a set in Set Context (name or ID) to use visual matching.';
      if (matchesEl) matchesEl.innerHTML = '';
      return null;
    }
    if (statusEl) statusEl.textContent = 'Loading set ' + setId + '...';
    const entry = await loadSetForMatching(setId, lang);
    if (statusEl) statusEl.textContent = 'Indexing ' + entry.name + ' (' + entry.cards.length + ' cards)...';
    await computeSetHashes(entry, (done, total) => {
      if (statusEl) statusEl.textContent = 'Indexing ' + entry.name + ': ' + done + '/' + total;
    });

    const hashedCount = entry.cards.filter(c => c.desc).length;
    if (!hashedCount) {
      throw new Error('Could not read set card images (possible image/CORS issue). Try OCR/manual number instead.');
    }

    // describe captured image (jittered windows)
    const capImg = await loadImage(imgDataUrl);
    const capDescs = artDescriptorsFromSource(capImg, capImg.naturalWidth, capImg.naturalHeight);

    const ranked = entry.cards
      .filter(c => c.desc)
      .map(c => ({ ...c, dist: Math.round(artDistanceMin(capDescs, c.desc) * 10) / 10 }))
      .sort((a,b) => a.dist - b.dist)
      .slice(0, 6);

    if (statusEl) statusEl.textContent = `Top visual matches from ${entry.name} (${entry.lang.toUpperCase()}). Confirm the right one (no auto-add).`;
    renderScanMatches(ranked, entry.lang);
    return ranked;
  }

  function renderScanMatches(matches, lang) {
    const el = els.scanMatches;
    if (!el) return;
    if (!matches || !matches.length) {
      el.innerHTML = '<div class="empty-note">No matches.</div>';
      return;
    }
    // Confidence comes from the margin over the runner-up, not the absolute
    // distance: correct picks separate cleanly, wrong ones barely do.
    const bestDist = matches[0] ? matches[0].dist : Infinity;
    const secondDist = matches[1] ? matches[1].dist : Infinity;
    const margin = Number.isFinite(secondDist) && bestDist > 0 ? secondDist / bestDist : Infinity;
    const uncertain = margin < 1.2;
    el.innerHTML = (uncertain ? '<div class="empty-note small" style="grid-column:1/-1;color:#8a4a10;">Low confidence match. Check the card/set before adding.</div>' : '') + matches.map((m, i) => {
      const inColl = !!(store.printings[m.id] && isOwnedPrinting(store.printings[m.id]));
      return `
        <div class="scan-match-card ${i === 0 ? 'is-best' : ''}">
          <img class="scan-match-img" src="${esc(m.image)}" alt="${esc(m.name)}" loading="lazy" />
          <div class="scan-match-name">${esc(m.name)}</div>
          <div class="scan-match-sub">#${esc(m.localId)} • ${esc(m.id)}</div>
          <div class="scan-match-score">${i === 0 && uncertain ? 'LOW CONFIDENCE • ' : ''}match dist: ${m.dist}</div>
          <div class="scan-match-actions">
            <button class="mini-btn primary scan-match-add" data-id="${esc(m.id)}" data-lang="${esc(lang || 'en')}">${inColl ? 'ADD +1' : 'ADD'}</button>
            ${inColl ? '<span class="badge badge-owned">OWNED</span>' : ''}
          </div>
        </div>`;
    }).join('');

    $$('.scan-match-add', el).forEach(btn => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-id');
        const lang = btn.getAttribute('data-lang') || 'en';
        btn.disabled = true;
        btn.textContent = '...';
        try {
          const p = await addPrintingById(id, lang, 'visual-match');
          btn.textContent = 'ADDED';
          addScanLog({ status: 'good', title: 'Added: ' + (p?.name || id), text: `${p?.set?.name || ''} #${p?.localId || ''} (${String(lang).toUpperCase()}, ${id})`, imgData: p?.image || '' });
          refreshAfterChange();
        } catch (err) {
          console.error(err);
          btn.textContent = 'ERR';
          btn.disabled = false;
          addScanLog({ status: 'warn', title: 'Add failed', text: `Could not add ${id}: ${err.message || err}`, imgData: '' });
        }
      });
    });
  }

  // -------------------- SCANNER --------------------
  function isMobileLayout() { return window.matchMedia('(max-width: 700px)').matches; }

  function openScanner() {
    els.scannerDrawer.classList.remove('hidden');
    els.scannerDrawer.setAttribute('aria-hidden', 'false');
    document.body.classList.add('scanner-open');
    populateSetContextList().catch(() => {});
    if (isMobileLayout()) {
      // Full-screen overlay on phones: start at the top, don't move the page.
      els.scannerDrawer.scrollTop = 0;
    } else {
      els.scannerDrawer.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  // The Set Context datalist lists real set names, so the field is usable
  // without knowing TCGdex IDs. Populated lazily per database language.
  async function populateSetContextList() {
    const list = document.getElementById('scanSetContextList');
    if (!list) return;
    const lang = els.scanApiLangSelect?.value || 'en';
    if (list.dataset.lang === lang) return;
    const meta = await getSetMeta(lang);
    if (!meta) return;
    list.innerHTML = meta.map(s => `<option value="${esc(s.name)}">${esc(s.id.toUpperCase())}</option>`).join('');
    list.dataset.lang = lang;
  }
  function closeScanner() {
    stopCamera();
    closeScanSettings();
    closeScanDetail();
    els.scannerDrawer.classList.add('hidden');
    els.scannerDrawer.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('scanner-open');
  }
  function toggleScanner() {
    if (els.scannerDrawer.classList.contains('hidden')) openScanner();
    else closeScanner();
  }

  // START doubles as STOP once the camera runs, and the main button says what
  // it will actually do (first tap starts the camera, second one captures).
  function syncScannerButtons() {
    const on = !!ui.scanStream;
    if (els.scanStartBtn) els.scanStartBtn.textContent = on ? 'STOP' : 'START';
    if (els.scanCaptureBtn) els.scanCaptureBtn.textContent = on ? 'CAPTURE' : 'START CAMERA';
  }

  async function startCamera() {
    if (ui.scanStream) return;
    try {
      els.scanStatusBadge.textContent = 'STARTING...';
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 2560, min: 1280 },
          height: { ideal: 1920, min: 720 }
        },
        audio: false
      });
      ui.scanStream = stream;
      els.scanVideo.srcObject = stream;
      await els.scanVideo.play();
      // OCR lives or dies on capture resolution: ask for the best the camera offers.
      try {
        const track = stream.getVideoTracks()[0];
        const caps = track.getCapabilities ? track.getCapabilities() : {};
        const wantW = Math.min(4096, Number(caps.width?.max) || 2560);
        const wantH = Math.min(3072, Number(caps.height?.max) || 1920);
        await track.applyConstraints({ width: { ideal: wantW }, height: { ideal: wantH } });
        await new Promise(r => setTimeout(r, 300));
      } catch (_) { /* keep the stream we got */ }
      const actualW = els.scanVideo.videoWidth || 0;
      const actualH = els.scanVideo.videoHeight || 0;
      els.scanStatusBadge.textContent = 'CAMERA READY';
      els.scanCaptureBtn.disabled = false;
      if (els.scanOcrBtn) els.scanOcrBtn.disabled = false;
      syncScannerButtons();
      const lowRes = actualW > 0 && actualW < 1000;
      setScanStatus(`Camera ready (${actualW}x${actualH}). ` + (lowRes
        ? 'LOW RESOLUTION - OCR will struggle. Use a full-resolution photo instead.'
        : 'Set context, align card, then press CAPTURE.'));
    } catch (err) {
      console.error(err);
      els.scanStatusBadge.textContent = 'CAMERA ERROR';
      setScanStatus('Could not access camera: ' + (err.message || err) + '. You can still use manual entry.');
    }
  }

  function stopCamera() {
    if (ui.scanStream) {
      ui.scanStream.getTracks().forEach(t => t.stop());
      ui.scanStream = null;
    }
    if (els.scanVideo) els.scanVideo.srcObject = null;
    if (els.scanStatusBadge) els.scanStatusBadge.textContent = 'CAMERA OFF';
    // Keep capture/OCR clickable so they can auto-start the camera and guide the user.
    if (els.scanCaptureBtn) els.scanCaptureBtn.disabled = false;
    if (els.scanOcrBtn) els.scanOcrBtn.disabled = false;
    syncScannerButtons();
  }

  function setScanStatus(msg) { els.scanStatus.textContent = msg || ''; }

  // Map the on-screen overlay rectangle to video pixels. The preview is drawn
  // with object-fit: cover, so it shows a centre crop of the video - applying
  // the on-screen fractions directly to the raw frame (the old behaviour)
  // crops a completely different area than the user aligns the card in.
  function mapOverlayToVideo(vw, vh, Wv, Hv) {
    const s = Math.max(Wv / vw, Hv / vh);
    const ox = (vw * s - Wv) / 2;
    const oy = (vh * s - Hv) / 2;
    // Matches .scan-overlay-frame insets: 8% left/right, 6% top/bottom.
    const left = 0.08 * Wv, right = 0.92 * Wv, top = 0.06 * Hv, bottom = 0.94 * Hv;
    const sx = Math.max(0, Math.min(vw, (left + ox) / s));
    const sy = Math.max(0, Math.min(vh, (top + oy) / s));
    const ex = Math.max(0, Math.min(vw, (right + ox) / s));
    const ey = Math.max(0, Math.min(vh, (bottom + oy) / s));
    return { sx, sy, sw: Math.max(1, ex - sx), sh: Math.max(1, ey - sy) };
  }

  function captureFrame(modeOverride) {
    const video = els.scanVideo;
    if (!video || !video.videoWidth) return null;
    const canvas = els.scanCanvas;
    const vw = video.videoWidth;
    const vh = video.videoHeight;

    const mode = modeOverride || (els.scanCropSelect ? els.scanCropSelect.value : 'frame');
    let sx = 0, sy = 0, sw = vw, sh = vh;
    if (mode !== 'full') {
      const box = video.getBoundingClientRect();
      const rect = mapOverlayToVideo(vw, vh, Math.max(1, box.width), Math.max(1, box.height));
      sx = Math.round(rect.sx); sy = Math.round(rect.sy);
      sw = Math.round(rect.sw); sh = Math.round(rect.sh);
    }

    // Scale up for OCR clarity. OCR on card numbers needs a large, sharp image.
    // Target ~2200px on the long side, allow generous upscale for low-res cameras, but never downscale.
    const longSide = Math.max(sw, sh);
    const targetLong = 2200;
    const minLong = 1600;
    let scale = targetLong / Math.max(1, longSide);
    if (longSide * scale < minLong) scale = minLong / Math.max(1, longSide);
    scale = Math.max(1, Math.min(4, scale));
    canvas.width = Math.round(sw * scale);
    canvas.height = Math.round(sh * scale);
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);

    // Slight contrast/sharpness boost for OCR
    try {
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = img.data;
      const contrast = 1.18;
      const intercept = 128 * (1 - contrast);
      for (let i = 0; i < d.length; i += 4) {
        d[i] = Math.min(255, Math.max(0, d[i] * contrast + intercept));
        d[i+1] = Math.min(255, Math.max(0, d[i+1] * contrast + intercept));
        d[i+2] = Math.min(255, Math.max(0, d[i+2] * contrast + intercept));
      }
      ctx.putImageData(img, 0, 0);
    } catch (_) { /* ignore */ }

    return canvas.toDataURL('image/jpeg', 0.96);
  }

  // Crop a region (fractions of width/height) out of an already-captured image.
  async function cropRegionFromDataUrl(dataUrl, rel) {
    const img = await loadImage(dataUrl);
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    const sx = Math.round(iw * rel.left);
    const sy = Math.round(ih * rel.top);
    const sw = Math.max(1, Math.round(iw * (1 - rel.left - rel.right)));
    const sh = Math.max(1, Math.round(ih * (1 - rel.top - rel.bottom)));
    const c = document.createElement('canvas');
    c.width = sw; c.height = sh;
    c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    return c.toDataURL('image/jpeg', 0.96);
  }

  // The name sits at the top of a Pokémon card and the set/number line at the
  // bottom; OCRing those bands separately reads them far more reliably than
  // the whole card in one pass.
  const TITLE_BAND = { left: 0.02, top: 0.01, right: 0.02, bottom: 0.85 };
  const NUMBER_BAND = { left: 0.02, top: 0.88, right: 0.02, bottom: 0.005 };

  function extractCardHints(text) {
    const raw = String(text || '');
    const cleaned = raw.replace(/\r/g, '\n');
    const lines = cleaned.split('\n').map(s => s.trim()).filter(Boolean);
    const joined = lines.join(' ');

    // Collect every "code number" candidate instead of trusting the first match.
    // OCR happily reads ordinary card text ("HP 60", "Basic 20") as a set code,
    // so candidates are ordered by reliability and checked against the real
    // set list later (isKnownSetId) before any lookup happens.
    const candidates = [];
    const pushCandidate = (setToken, numToken) => {
      const s = String(setToken || '').toLowerCase();
      const n = String(numToken || '').trim();
      if (!s || !n) return;
      if (!/^[a-z]{1,8}\d{0,3}[a-z]{0,2}$/.test(s)) return;
      if (candidates.some(c => c.setId === s && c.localId === n)) return;
      candidates.push({ setId: s, localId: n });
    };

    // Most reliable: a set code right next to a collector number.
    for (const m of joined.matchAll(/\b([a-zA-Z]{1,5}\d{0,3}[a-zA-Z]?)\s*[- ]\s*(\d{1,3})\s*\/\s*(\d{1,3})\b/g)) pushCandidate(m[1], m[2]);
    // "58/102 SVI" - only when the code is on the same line as the number;
    // across lines it just grabs the first word of the next line.
    for (const line of lines) {
      const m = line.match(/\b(\d{1,3})\s*\/\s*(\d{1,3})\s*([A-Za-z]{1,5})\b/);
      if (m) pushCandidate(m[3], m[1]);
    }
    // Least reliable: any word followed by a number.
    for (const m of joined.matchAll(/\b([a-zA-Z]{1,5}\d{0,3}[a-zA-Z]?)\s*[- ]\s*(\d{1,3})\b/g)) pushCandidate(m[1], m[2]);

    const first = candidates[0] || null;
    const setId = first ? first.setId : null;
    let localId = first ? first.localId : null;

    // Fallback: number-only like 002/165 (no set id) - keep as localId hint
    let numberOnly = null;
    if (!localId) {
      const numOnly = joined.match(/\b(\d{1,3})\s*\/\s*(\d{1,3})\b/);
      if (numOnly) { localId = numOnly[1]; numberOnly = { localId: numOnly[1], total: numOnly[2] }; }
    } else {
      const numOnly = joined.match(/\b(\d{1,3})\s*\/\s*(\d{1,3})\b/);
      if (numOnly) numberOnly = { localId: numOnly[1], total: numOnly[2] };
    }

    // Try to find a name-like line (latin letters, reasonable length)
    const banned = /^(hp|stage|basic|evolves|trainer|energy|supporter|item|stadium|ability|attack|weakness|resistance|retreat|illus|illustrator|promo|pokemon|pok.mon|tm|ex|gx|vmax|vstar)$/i;
    let nameGuess = null;
    lines.forEach((line, index) => {
      let clean = line.replace(/[^A-Za-z0-9' .\-]/g, ' ').replace(/\s+/g, ' ').trim();
      clean = clean.replace(/\bhp\s*\d+\b/ig, '').replace(/\b\d+\s*hp\b/ig, '').replace(/\s+/g, ' ').trim();
      if (!clean) return;
      if (/\d{2,}\s*\/\s*\d+/.test(clean)) return; // set number line
      if (/^[^A-Za-z]*$/.test(clean)) return;
      if (/^(basic|stage\s*\d?|evolves\s+from)\b/i.test(clean)) return;
      const words = clean.split(' ').filter(Boolean);
      const letters = clean.replace(/[^A-Za-z]/g, '');
      if (letters.length < 3 || letters.length > 24) return;
      if (words.length > 4) return;
      if (banned.test(clean)) return;
      // Prefer a line that looks like a name (starts uppercase, few digits) and
      // appears early: the card name sits at the top of a Pokémon card.
      const digitPenalty = /\d/.test(clean) ? 2 : 0;
      const positionBonus = Math.max(0, 3 - index * 0.5);
      const score = ( /^[A-Z]/.test(clean) ? 2 : 0 ) + (words.length <= 2 ? 2 : 0) + Math.min(letters.length, 12) / 12 + positionBonus - digitPenalty;
      if (!nameGuess || score > (nameGuess._score || 0)) nameGuess = { text: clean, _score: score };
    });

    return { raw, lines, setId, localId, candidates, numberOnly, nameGuess: nameGuess ? nameGuess.text : '' };
  }

  function showOcrText(text) {
    const el = document.getElementById('scanOcrText');
    if (el) el.textContent = text && String(text).trim() ? String(text) : '(none)';
  }

  async function makeThumbnail(dataUrl, maxW = 160, quality = 0.72) {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image')) return dataUrl || '';
    try {
      const img = await loadImage(dataUrl);
      const scale = Math.min(1, maxW / Math.max(img.naturalWidth || maxW, 1));
      const w = Math.max(1, Math.round((img.naturalWidth || maxW) * scale));
      const h = Math.max(1, Math.round((img.naturalHeight || maxW) * scale));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      return c.toDataURL('image/jpeg', quality);
    } catch {
      return dataUrl;
    }
  }

  function pulseSetContext() {
    const input = els.scanSetContext;
    if (!input) return;
    input.focus({ preventScroll: false });
    input.style.outline = '2px solid #e05a4a';
    input.style.boxShadow = '0 0 0 3px rgba(224,90,74,0.2)';
    setTimeout(() => { input.style.outline = ''; input.style.boxShadow = ''; }, 1200);
  }

  function openScanSettings() {
    if (!els.scanSettingsModal) return;
    els.scanSettingsModal.classList.remove('hidden');
    els.scanSettingsModal.setAttribute('aria-hidden', 'false');
  }
  function closeScanSettings() {
    if (!els.scanSettingsModal) return;
    els.scanSettingsModal.classList.add('hidden');
    els.scanSettingsModal.setAttribute('aria-hidden', 'true');
  }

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

  function openScanDetail(entry) {
    if (!els.scanDetailModal || !els.scanDetailBody) return;
    const e = entry || {};
    const img = e.imgData ? `<img class="scan-detail-shot" src="${e.imgData}" alt="Captured card" />` : `<div class="scan-detail-shot" style="display:flex;align-items:center;justify-content:center;color:#8a2020;font-family:'Press Start 2P',monospace;font-size:24px;">!</div>`;
    const statusLabel = e.status === 'good' ? 'SUCCESS' : e.status === 'warn' ? 'ERROR / NEEDS REVIEW' : 'INFO';
    const metaLines = [
      `Status: ${statusLabel}`,
      e.title ? `Title: ${e.title}` : '',
      e.text ? `Details: ${e.text}` : '',
      e.ts ? `Time: ${new Date(e.ts).toLocaleString()}` : ''
    ].filter(Boolean).join('\n');
    els.scanDetailBody.innerHTML = `
      <div class="scan-detail-layout">
        ${img}
        <div>
          <div class="scan-detail-title">${esc(e.title || 'Scan')}</div>
          <div class="scan-detail-meta">${esc(metaLines)}</div>
          <div class="scan-detail-actions">
            ${e.meta && e.meta.bestId ? `<button class="pd-btn pd-btn-small pd-btn-primary" id="scanDetailAddBest" data-id="${esc(e.meta.bestId)}" data-lang="${esc(els.scanApiLangSelect?.value || 'en')}">ADD BEST MATCH</button>` : ''}
            ${e.status === 'warn' ? `<button class="pd-btn pd-btn-small" id="scanDetailOpenSettings" type="button">OPEN SETTINGS</button>` : ''}
          </div>
        </div>
      </div>`;
    const addBtn = document.getElementById('scanDetailAddBest');
    if (addBtn) addBtn.addEventListener('click', async () => {
      const id = addBtn.getAttribute('data-id');
      const lang = addBtn.getAttribute('data-lang') || 'en';
      addBtn.disabled = true; addBtn.textContent = '...';
      try { await addPrintingById(id, lang, 'visual-match'); addBtn.textContent = 'ADDED'; refreshAfterChange(); }
      catch (err) { console.error(err); addBtn.textContent = 'ERR'; addBtn.disabled = false; }
    });
    const openSettingsBtn = document.getElementById('scanDetailOpenSettings');
    if (openSettingsBtn) openSettingsBtn.addEventListener('click', () => { closeScanDetail(); openScanSettings(); });
    els.scanDetailModal.classList.remove('hidden');
    els.scanDetailModal.setAttribute('aria-hidden', 'false');
  }
  function closeScanDetail() {
    if (!els.scanDetailModal) return;
    els.scanDetailModal.classList.add('hidden');
    els.scanDetailModal.setAttribute('aria-hidden', 'true');
  }

  // One worker per language, reused across passes and scans. Creating a worker
  // per pass (the old Tesseract.recognize shortcut) re-loads the language data
  // every time - slow, and much more likely to fail on a phone.
  let ocrWorker = null;
  let ocrWorkerLang = '';
  async function getOcrWorker(lang) {
    const l = String(lang || 'eng');
    if (ocrWorker && ocrWorkerLang === l) return ocrWorker;
    if (ocrWorker) { try { await ocrWorker.terminate(); } catch (_) { /* ignore */ } ocrWorker = null; }
    ocrWorker = await Tesseract.createWorker(l, 1, {
      logger: m => { if (m.status) setScanStatus(`OCR (${l}): ${m.status} ${m.progress ? Math.round(m.progress*100)+'%' : ''}`); }
    });
    ocrWorkerLang = l;
    return ocrWorker;
  }

  async function recognizeText(imgData, lang, opts = {}) {
    if (!window.Tesseract) throw new Error('Tesseract not loaded.');
    const worker = await getOcrWorker(lang);
    try {
      await worker.setParameters({
        // PSM 7 = single line (title band); PSM 6 = uniform block (the number
        // band is several stacked lines); PSM 3 = auto layout (full card).
        tessedit_pageseg_mode: opts.singleLine ? '7' : (opts.block ? '6' : '3'),
        preserve_interword_spaces: '1',
      });
    } catch (_) { /* parameters unsupported - keep defaults */ }
    const result = await worker.recognize(imgData);
    const data = result?.data;
    // Drop low-confidence lines: they are mostly glare/background noise that the
    // set/name heuristics would otherwise treat as text.
    const lines = Array.isArray(data?.lines) ? data.lines : [];
    const good = lines.filter(l => (Number(l.confidence) || 0) >= 55);
    const kept = good.length ? good : lines;
    if (kept.length) return kept.map(l => String(l.text || '').trim()).filter(Boolean).join('\n');
    return data?.text || '';
  }

  async function runVisualMatchCapture() {
    if (ui.scanBusy) return;
    if (!ui.scanStream) {
      setScanStatus('Starting camera...');
      await startCamera();
      if (ui.scanStream) setScanStatus('Camera ready. Align the card, then press CAPTURE again.');
      return;
    }
    const contextRaw = String(els.scanSetContext?.value || '').trim();
    const dbLangForContext = els.scanApiLangSelect?.value || 'en';
    const contextSet = contextRaw ? await resolveSetToken(contextRaw, dbLangForContext) : '';
    const imgData = captureFrame((els.scanCropSelect ? els.scanCropSelect.value : 'frame'));
    if (!imgData) {
      setScanStatus('Camera not ready yet. Tap START and try again.');
      addScanLog({ status: 'warn', title: 'Camera not ready', text: 'The camera frame was not available yet.', imgData: '' });
      return;
    }
    // Mixed-bulk friendly fallback: no set context => try OCR number/set lookup (confirm before add).
    if (!contextSet) {
      if (contextRaw) {
        addScanLog({ status: 'info', title: 'Unknown set context: ' + contextRaw, text: 'That is not a set name or ID TCGdex knows. Scanning by OCR instead (number + name).', imgData });
      }
      setScanStatus('No set context set. Trying to read the card number/set from the photo (confirm before adding)...');
      if (els.scanMatchStatus) els.scanMatchStatus.textContent = 'No set context: using OCR to read number/set. For best results, pick a set in Set Context.';
      await runScanCapture(imgData);
      return;
    }
    ui.scanBusy = true;
    els.scanCaptureBtn.disabled = true;
    if (els.scanOcrBtn) els.scanOcrBtn.disabled = true;
    const dbLang = els.scanApiLangSelect.value || 'en';
    setScanStatus('Matching card visually against ' + contextSet + '...');
    if (els.scanMatchStatus) els.scanMatchStatus.textContent = 'Loading/indexing set and comparing capture...';
    try {
      const ranked = await matchCaptureToSetContext(imgData, contextSet, dbLang);
      const best = ranked && ranked[0];
      if (best) {
        addScanLog({
          status: 'info',
          title: 'Visual match: ' + best.name,
          text: `Top match from ${contextSet.toUpperCase()}: ${best.name} (#${best.localId}, ${best.id}, dist ${best.dist}). Pick the correct card in Matches.`,
          imgData,
          meta: { type: 'visual-match', setId: contextSet, bestId: best.id, bestName: best.name }
        });
        setScanStatus('Visual match complete. Confirm the correct card in Matches (no auto-add).');
      } else {
        addScanLog({ status: 'warn', title: 'No visual matches', text: `No matches returned for ${contextSet}. Check the set ID and photo framing.`, imgData });
        setScanStatus('No visual matches found. Check the set context and try again.');
      }
    } catch (err) {
      console.error(err);
      setScanStatus('Visual match failed: ' + (err.message || err));
      if (els.scanMatchStatus) els.scanMatchStatus.textContent = 'Match failed: ' + (err.message || err);
      addScanLog({ status: 'warn', title: 'Visual match failed', text: String(err.message || err), imgData });
    } finally {
      ui.scanBusy = false;
      els.scanCaptureBtn.disabled = false;
      if (els.scanOcrBtn) els.scanOcrBtn.disabled = false;
    }
  }

  async function runScanCapture(existingImgData) {
    if (typeof existingImgData !== 'string') existingImgData = null;
    if (ui.scanBusy) return;
    if (!ui.scanStream && !existingImgData) {
      setScanStatus('Starting camera...');
      await startCamera();
      if (ui.scanStream) setScanStatus('Camera ready. Align the card, then press OCR again.');
      return;
    }
    const cropMode = (els.scanCropSelect ? els.scanCropSelect.value : 'frame');
    const imgData = existingImgData || captureFrame(cropMode);
    if (!imgData) { setScanStatus('Camera not ready.'); addScanLog({ status:'warn', title:'Camera not ready', text:'No frame captured.', imgData:'' }); return; }
    ui.scanBusy = true;
    els.scanCaptureBtn.disabled = true;
    if (els.scanOcrBtn) els.scanOcrBtn.disabled = true;
    const ocrLang = els.scanLangSelect.value || 'eng';
    const dbLang = els.scanApiLangSelect.value || 'en';
    setScanStatus('Reading card number/set from photo (OCR)...');
    let text = '';
    try {
      text = await recognizeText(imgData, ocrLang);
      let hints = extractCardHints(text);

      // If no set+number found and we used a non-latin OCR, try an english pass for the numbers
      if (!hints.setId && !hints.localId && !/eng/.test(ocrLang)) {
        setScanStatus('Trying English OCR pass for set/number...');
        try {
          const text2 = await recognizeText(imgData, 'eng');
          const hints2 = extractCardHints(text2);
          if (hints2.setId && hints2.localId) {
            hints = { ...hints, setId: hints2.setId, localId: hints2.localId, numberOnly: hints2.numberOnly || hints.numberOnly };
            text = text + '\n--- eng pass ---\n' + text2;
          } else if (hints2.localId && !hints.localId) {
            hints = { ...hints, localId: hints2.localId, numberOnly: hints2.numberOnly || hints.numberOnly };
            text = text + '\n--- eng pass ---\n' + text2;
          } else if (!hints.nameGuess && hints2.nameGuess) {
            hints.nameGuess = hints2.nameGuess;
            text = text + '\n--- eng pass ---\n' + text2;
          }
        } catch (e) { console.warn('eng fallback OCR failed', e); }
      }

      // Second pass on the number band: the set/number line is tiny and is the
      // first thing OCR loses. Only run when the full pass did not produce a
      // plausible set+number.
      const bestSet = hints.candidates?.[0]?.setId;
      const plausibleSet = bestSet ? await isKnownSetId(bestSet, dbLang) !== false : false;
      if ((!plausibleSet || !hints.localId) && cropMode !== 'full') {
        setScanStatus('Reading the number band...');
        try {
          const numberImg = await cropRegionFromDataUrl(imgData, NUMBER_BAND);
          const numberText = await recognizeText(numberImg, ocrLang, { block: true });
          const numberHints = extractCardHints(numberText);
          if (numberHints.setId || numberHints.localId) {
            hints = {
              ...hints,
              setId: numberHints.setId || hints.setId,
              localId: numberHints.localId || hints.localId,
              candidates: [...(numberHints.candidates || []), ...(hints.candidates || [])],
              numberOnly: numberHints.numberOnly || hints.numberOnly,
            };
            text = text + '\n--- number band ---\n' + numberText;
          }
        } catch (e) { console.warn('number band OCR failed', e); }
      }

      // Title band: a second read of the name area. It only replaces the full
      // pass name when the full pass produced something unusable (digits, too
      // short) - either pass can win on any given card.
      try {
        const titleImg = await cropRegionFromDataUrl(imgData, TITLE_BAND);
        const titleText = await recognizeText(titleImg, ocrLang, { singleLine: true });
        const titleHints = extractCardHints(titleText);
        const usableName = (n) => !!n && n.length >= 3 && !/\d/.test(n) && /^[A-Za-z][A-Za-z' .-]+$/.test(n);
        if (!usableName(hints.nameGuess) && usableName(titleHints.nameGuess)) hints.nameGuess = titleHints.nameGuess;
        text = text + '\n--- title band ---\n' + titleText;
      } catch (e) { console.warn('title band OCR failed', e); }

      // If still nothing useful and we cropped, retry once with full frame
      if (!hints.setId && !hints.localId && !hints.nameGuess && cropMode !== 'full') {
        setScanStatus('Retrying with full frame...');
        const imgData2 = captureFrame('full');
        if (imgData2) {
          const text3 = await recognizeText(imgData2, ocrLang);
          const hints3 = extractCardHints(text3);
          if (hints3.setId || hints3.localId || hints3.nameGuess) {
            text = text + '\n--- full frame ---\n' + text3;
            hints = { ...hints, ...hints3, numberOnly: hints.numberOnly || hints3.numberOnly };
          } else {
            text = text + '\n--- full frame ---\n' + text3;
          }
        }
      }

      showOcrText(text);
      await handleScanResult({ imgData, text, hints, dbLang, ocrLang });
    } catch (err) {
      console.error(err);
      setScanStatus('OCR failed: ' + (err.message || err));
      addScanLog({ status: 'warn', title: 'OCR failed', text: String(err.message || err) + (text ? ' | OCR read: ' + text.slice(0, 160) : ''), imgData });
    } finally {
      ui.scanBusy = false;
      els.scanCaptureBtn.disabled = false;
      if (els.scanOcrBtn) els.scanOcrBtn.disabled = false;
    }
  }

  function normalizeCardId(setId, localId) {
    const s = String(setId || '').trim().toLowerCase();
    let n = String(localId || '').trim();
    // keep leading zeros as-is but also generate variants
    return { setId: s, localId: n };
  }

  function cardIdVariants(setId, localId) {
    const s = String(setId || '').trim().toLowerCase();
    const raw = String(localId || '').trim();
    const variants = new Set();
    if (!s || !raw) return [];
    variants.add(`${s}-${raw}`);
    // numeric padding variants
    const numMatch = raw.match(/^(\d+)([a-zA-Z]*)$/);
    if (numMatch) {
      const num = numMatch[1];
      const suffix = numMatch[2] || '';
      variants.add(`${s}-${String(Number(num))}${suffix}`); // no padding
      variants.add(`${s}-${String(Number(num)).padStart(3, '0')}${suffix}`);
      variants.add(`${s}-${String(Number(num)).padStart(2, '0')}${suffix}`);
      variants.add(`${s}-${num}${suffix}`); // original
    }
    return [...variants];
  }

  function langFallbackOrder(preferredLang) {
    const pref = String(preferredLang || 'en').toLowerCase();
    // Korean releases match Japanese releases more closely than English.
    const base = pref === 'ko'
      ? ['ko', 'ja', 'en', 'zh-tw']
      : pref === 'ja'
        ? ['ja', 'ko', 'en', 'zh-tw']
        : pref === 'zh-tw'
          ? ['zh-tw', 'ja', 'ko', 'en']
          : ['en', 'ja', 'ko', 'zh-tw'];
    return base.filter((v, i, a) => v && a.indexOf(v) === i);
  }

  async function lookupCardAcrossLangs(setId, localId, preferredLang) {
    const ids = cardIdVariants(setId, localId);
    const langs = langFallbackOrder(preferredLang);
    let lastErr = null;
    for (const id of ids) {
      for (const lang of langs) {
        try {
          const detail = await getCardDetail(id, lang);
          return { detail, id, lang };
        } catch (err) {
          lastErr = err;
        }
      }
    }
    throw lastErr || new Error('Card not found');
  }

  async function resolveCardIdAcrossLangs(setId, localId, preferredLang, source = 'scan') {
    const { detail, id, lang } = await lookupCardAcrossLangs(setId, localId, preferredLang);
    const p = ensurePrintingFromDetail(detail, source, { markOwned: true, lang });
    return { printing: p, id, lang };
  }

  function renderCandidateCard(card, lang, sourceLabel) {
    const inColl = !!(store.printings[card.id] && isOwnedPrinting(store.printings[card.id]));
    const img = cardImage(card);
    return `
      <div class="scan-match-card is-best">
        ${img ? `<img class="scan-match-img" src="${esc(img)}" alt="${esc(card.name)}" loading="lazy" />` : ''}
        <div class="scan-match-name">${esc(card.name || 'Unknown')}</div>
        <div class="scan-match-sub">${esc(card.set?.name || card.set?.id || '')} #${esc(card.localId || '?')}</div>
        <div class="scan-match-score">${esc(sourceLabel || 'candidate')}</div>
        <div class="scan-match-actions">
          <button class="mini-btn primary" id="scanConfirmAddBtn" data-id="${esc(card.id)}" data-lang="${esc(lang || 'en')}">${inColl ? 'ADD +1' : 'ADD THIS CARD'}</button>
          ${inColl ? '<span class="badge badge-owned">OWNED</span>' : ''}
        </div>
      </div>`;
  }

  async function showLookupCandidate(detail, lang, sourceLabel, imgData) {
    const card = normalizeCard(detail, lang);
    if (els.scanMatches) {
      els.scanMatches.innerHTML = renderCandidateCard(card, lang, sourceLabel);
      const btn = document.getElementById('scanConfirmAddBtn');
      if (btn) btn.addEventListener('click', async () => {
        btn.disabled = true; btn.textContent = '...';
        try {
          const p = await addPrintingById(card.id, lang, 'scan-confirmed');
          btn.textContent = 'ADDED';
          addScanLog({ status: 'good', title: 'Added: ' + (p?.name || card.name), text: `${p?.set?.name || card.set?.name || ''} #${p?.localId || card.localId} (${String(lang).toUpperCase()}, ${card.id})`, imgData: p?.image || imgData || '' });
          setScanStatus('Added ' + (p?.name || card.name) + '.');
          refreshAfterChange();
        } catch (err) {
          console.error(err);
          btn.textContent = 'ERR';
          btn.disabled = false;
          addScanLog({ status: 'warn', title: 'Add failed', text: String(err.message || err), imgData: imgData || '' });
        }
      });
    }
    setScanStatus(`Found ${card.name} (${card.set?.name || card.set?.id || ''} #${card.localId}). Confirm before adding.`);
    addScanLog({ status: 'info', title: 'Match found: ' + card.name, text: `${card.set?.name || ''} #${card.localId} (${String(lang).toUpperCase()}, ${card.id}) — confirm to add.`, imgData: imgData || '' , meta: { type: 'candidate', bestId: card.id, bestName: card.name }});
  }

  function looksLikeSetId(s) {
    const v = String(s || '').trim().toLowerCase();
    // TCGdex-ish set ids: base1, sv2a, swsh10, ex15, dp1, hgss1, etc.
    return /^[a-z]{1,5}[0-9]{0,3}[a-z]{0,2}$/.test(v);
  }

  // Rank name-search candidates by what the OCR actually read: attack/ability
  // names that appear in the text, then artwork similarity to the capture.
  async function rankScanCandidates(cards, ocrText, imgData) {
    const textKey = norm(ocrText);
    let captureDescs = null;
    if (imgData) {
      try {
        const cap = await loadImage(imgData);
        captureDescs = artDescriptorsFromSource(cap, cap.naturalWidth, cap.naturalHeight);
      } catch (_) { /* no art ranking */ }
    }
    const out = [];
    for (const card of cards) {
      const mechNames = [
        ...(card.abilities || []).map(a => a.name),
        ...(card.attacks || []).map(a => a.name),
      ].map(norm).filter(n => n.length >= 4);
      const mechHits = mechNames.filter(n => textKey.includes(n)).length;
      let art = null;
      if (captureDescs && card.image) {
        try {
          const url = String(card.image).replace('/high.webp', '/low.webp');
          const im = await loadImage(url);
          const d = artDescriptorsFromSource(im, im.naturalWidth, im.naturalHeight)[0];
          art = artDistanceMin(captureDescs, d);
        } catch (_) { /* image/CORS issue - keep mechanics only */ }
      }
      out.push({ card, mechHits, art });
    }
    out.sort((a, b) => (b.mechHits - a.mechHits)
      || ((a.art ?? Infinity) - (b.art ?? Infinity))
      || String(a.card.set?.releaseDate || '').localeCompare(String(b.card.set?.releaseDate || '')));
    return out.map(o => ({
      card: o.card,
      reason: [
        o.mechHits ? `${o.mechHits} mechanic hit${o.mechHits === 1 ? '' : 's'}` : '',
        Number.isFinite(o.art) ? `art ${Math.round(o.art * 10) / 10}` : '',
      ].filter(Boolean).join(' • ') || 'name match',
    }));
  }

  // Shared candidate grid (name matches, number matches) with confirm-to-add.
  function renderCandidateList(cards, lang, label, reasonById = {}) {
    if (!els.scanMatches || !cards.length) return;
    els.scanMatches.innerHTML = cards.map((card, i) => {
      const inColl = !!(store.printings[card.id] && isOwnedPrinting(store.printings[card.id]));
      const img = cardImage(card);
      return `
        <div class="scan-match-card ${i === 0 ? 'is-best' : ''}">
          ${img ? `<img class="scan-match-img" src="${esc(img)}" alt="${esc(card.name)}" loading="lazy" />` : ''}
          <div class="scan-match-name">${esc(card.name || 'Unknown')}</div>
          <div class="scan-match-sub">${esc(card.set?.name || '')} #${esc(card.localId || '?')}</div>
          <div class="scan-match-score">${esc(reasonById[card.id] || label || 'match')}</div>
          <div class="scan-match-actions">
            <button class="mini-btn primary scan-name-add" data-id="${esc(card.id)}" data-lang="${esc(lang)}">${inColl ? 'ADD +1' : 'ADD'}</button>
          </div>
        </div>`;
    }).join('');
    $$('.scan-name-add', els.scanMatches).forEach(btn => btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-id');
      const l = btn.getAttribute('data-lang') || lang;
      btn.disabled = true;
      btn.textContent = '...';
      try {
        const p = await addPrintingById(id, l, 'scan-name-confirmed');
        btn.textContent = 'ADDED';
        addScanLog({ status: 'good', title: 'Added: ' + (p?.name || id), text: `${p?.set?.name || ''} #${p?.localId || ''} (${l.toUpperCase()})`, imgData: p?.image || '' });
        refreshAfterChange();
      } catch (err) { console.error(err); btn.textContent = 'ERR'; btn.disabled = false; }
    }));
  }

  async function handleScanResult({ imgData, text, hints, dbLang }) {
    const contextRaw = String(els.scanSetContext?.value || '').trim();
    const contextSet = contextRaw ? await resolveSetToken(contextRaw, dbLang) : '';

    // Trust only set codes that actually exist. OCR reads ordinary card text
    // ("HP 60", "Basic 20", "ba 2a") as set codes, and the old code looked
    // those up blindly. Walk the candidates in reliability order and keep the
    // first one that is a real set ID.
    if (Array.isArray(hints.candidates) && hints.candidates.length) {
      let chosen = null;
      for (const c of hints.candidates) {
        const known = await isKnownSetId(c.setId, dbLang);
        if (known !== false) { chosen = c; break; }
      }
      if (chosen) {
        hints.setId = chosen.setId;
        hints.localId = chosen.localId;
      } else {
        const bad = hints.candidates[0];
        hints.setId = null;
        hints.localId = hints.numberOnly ? hints.numberOnly.localId : null;
        setScanStatus('Ignored OCR set code "' + bad.setId + '". Using the printed card number instead.');
        addScanLog({ status: 'info', title: 'Ignored uncertain set code "' + bad.setId + '-' + bad.localId + '"', text: 'That code is not a real set ID. Falling back to the printed card number.', imgData });
      }
    }

    // Printed set size ("58/102") identifies the set when the set code is unreadable.
    if (!hints.setId && hints.numberOnly && hints.numberOnly.total) {
      const byTotal = await findSetsByCardTotal(hints.numberOnly.total, dbLang);
      if (byTotal.length === 1) {
        hints.setId = byTotal[0].id;
        hints.localId = hints.numberOnly.localId;
        addScanLog({ status: 'info', title: 'Set from card count: ' + byTotal[0].name, text: `The printed total (${hints.numberOnly.total}) matches set ${byTotal[0].id}. Confirm the card before adding.`, imgData });
      } else if (byTotal.length > 1) {
        const resolved = await resolveNumberAcrossSets(byTotal, hints.numberOnly.localId, dbLang);
        // If the card name was readable, prefer the set whose card has that name.
        const guessKey = norm(hints.nameGuess).split(' ')[0] || '';
        const named = guessKey.length >= 3
          ? resolved.filter(r => norm(r.detail.name).startsWith(guessKey) || guessKey.startsWith(norm(r.detail.name).split(' ')[0]))
          : [];
        if (named.length === 1) {
          await showLookupCandidate(named[0].detail, dbLang, `Printed ${hints.numberOnly.localId}/${hints.numberOnly.total} + name → ${named[0].id}`, imgData);
          return;
        }
        if (resolved.length === 1) {
          await showLookupCandidate(resolved[0].detail, dbLang, `Printed ${hints.numberOnly.localId}/${hints.numberOnly.total} → ${resolved[0].id}`, imgData);
          return;
        }
        if (resolved.length > 1) {
          renderCandidateList(resolved.map(r => normalizeCard(r.detail, dbLang)), dbLang, 'number match');
          setScanStatus(`Number ${hints.numberOnly.localId} exists in ${resolved.length} sets. Pick the right card (no auto-add).`);
          addScanLog({ status: 'info', title: `Ambiguous number ${hints.numberOnly.localId}/${hints.numberOnly.total}`, text: `Found in: ${resolved.map(r => r.id).join(', ')}`, imgData });
          return;
        }
        setScanStatus(`Printed total ${hints.numberOnly.total} matches ${byTotal.length} sets (${byTotal.slice(0, 4).map(s => s.id).join(', ')}). Add a Set Context to pick one.`);
        addScanLog({ status: 'info', title: 'Ambiguous set size', text: `Sets with ${hints.numberOnly.total} cards: ${byTotal.slice(0, 6).map(s => s.id).join(', ')}`, imgData });
      }
    }

    // If we got a number but no set, use the scan context set
    if (!hints.setId && hints.localId && contextSet) {
      hints.setId = contextSet;
    }
    // Also try to extract a bare number if context set is provided and nothing found
    if (!hints.setId && !hints.localId && contextSet) {
      const m = String(text || '').match(/\b(\d{1,3})\s*\/\s*(\d{1,3})\b/) || String(text || '').match(/\b(\d{2,3})\b/);
      if (m) { hints.setId = contextSet; hints.localId = m[1]; }
    }

    // 1) Number but no set: ask user (no guessing)
    if (!hints.setId && hints.localId) {
      setScanStatus('Found card number ' + hints.localId + ' but no set. Type the set name or ID in Set Context, or enter "set-number" in Settings.');
      addScanLog({ status: 'info', title: 'Number found: ' + hints.localId, text: 'No set ID detected. Pick the set in Set Context or type set-number manually, then scan again.', imgData });
      pulseSetContext();
      return;
    }

    // 2) If we found set+number, LOOK UP (do not auto-add) and require confirmation
    if (hints.setId && hints.localId) {
      if (!looksLikeSetId(hints.setId)) {
        setScanStatus('Ignored uncertain set code "' + hints.setId + '". Type set+number manually (e.g. sv2a-25).');
        addScanLog({ status: 'warn', title: 'Uncertain set code', text: `OCR guessed "${hints.setId}-${hints.localId}" but that doesn't look like a real set ID. Enter set+number manually.`, imgData });
        return;
      }
      setScanStatus('Found ' + hints.setId + '-' + hints.localId + '. Looking up (confirm before adding)...');
      try {
        const { detail, id, lang } = await lookupCardAcrossLangs(hints.setId, hints.localId, dbLang);
        await showLookupCandidate(detail, lang, `OCR ${hints.setId}-${hints.localId} → ${id}`, imgData);
        return;
      } catch (err) {
        // Expected miss, not a crash: keep it as INFO and fall through to
        // name/art matching instead of showing a scary ERROR tile.
        addScanLog({ status: 'info', title: 'Set lookup missed: ' + hints.setId + '-' + hints.localId, text: 'That set+number does not resolve. Falling back to name/art matching.', imgData });
        setScanStatus('Could not resolve ' + hints.setId + '-' + hints.localId + '. Trying name and art matching...');
        // fall through to name guess
      }
    }

    // 3) Try name guess search (never auto-add)
    if (hints.nameGuess) {
      setScanStatus(`Searching by name: "${hints.nameGuess}" (confirm before adding)...`);
      const langsToTry = langFallbackOrder(dbLang);
      for (const lang of langsToTry) {
        try {
          const results = await searchCardsByName(hints.nameGuess, lang);
          const list = Array.isArray(results) ? results : [];
          if (list.length === 1) {
            const detail = await getCardDetail(list[0].id, lang);
            await showLookupCandidate(detail, lang, `Name match "${hints.nameGuess}"`, imgData);
            return;
          } else if (list.length > 1) {
            // Show top candidates as visual-match-style choices (no auto-add)
            const top = list.slice(0, 8);
            const details = [];
            for (const r of top) {
              try { details.push(normalizeCard(await getCardDetail(r.id, lang), lang)); } catch (_) { /* skip */ }
            }
            if (details.length) {
              const ranked = await rankScanCandidates(details, text, imgData);
              renderCandidateList(ranked.map(r => r.card), lang, 'name match', Object.fromEntries(ranked.map(r => [r.card.id, r.reason])));
            }
            addScanLog({ status: 'info', title: `Name candidates: "${hints.nameGuess}"`, text: `${list.length} candidates (${lang.toUpperCase()}). Pick the right one from Matches.`, imgData });
            setScanStatus(`Found ${list.length} candidates for "${hints.nameGuess}". Pick the correct one (no auto-add).`);
            return;
          }
        } catch (err) {
          console.warn('name search failed', lang, err);
        }
      }
    }

    // 4) Nothing resolved
    addScanLog({ status: 'warn', title: 'Could not identify card', text: hints.raw ? `OCR: ${hints.raw.slice(0, 140)}` : 'No text detected. Try manual set+number.', imgData });
    setScanStatus('Could not identify card. Try TYPE SET + NUMBER, or pick the set in SET CONTEXT and scan again.');
  }

  async function addScanLog({ status, title, text, imgData, meta }) {
    const entry = { id: uid(), status: status || 'info', title: title || '', text: text || '', imgData: '', meta: meta || null, ts: now() };
    const list = getScanLog();
    list.unshift(entry);
    while (list.length > 24) list.pop();
    // Store a small thumbnail to avoid localStorage quota bloat on phones.
    try { entry.imgData = await makeThumbnail(imgData || '', 240, 0.78); } catch { entry.imgData = ''; }
    // update stored entry (it’s the same object reference in list)
    saveScanLog(list);
    renderScanLog();
    return entry;
  }

  function getScanLog() {
    try {
      const raw = localStorage.getItem('pokedexScanLogV1');
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch { return []; }
  }
  function saveScanLog(list) {
    try { localStorage.setItem('pokedexScanLogV1', JSON.stringify(list)); } catch { /* quota */ }
  }
  function clearScanLog() { saveScanLog([]); renderScanLog(); }
  function renderScanLog() {
    const list = getScanLog();
    if (!els.scanLogList) return;
    if (!list.length) {
      els.scanLogList.innerHTML = '<div class="empty-note small">No scans yet.</div>';
      return;
    }
    els.scanLogList.innerHTML = list.map(e => {
      const status = e.status || 'info';
      const label = status === 'good' ? 'OK' : status === 'warn' ? 'ERR' : 'INFO';
      const safeTitle = esc(e.title || 'Scan');
      if (status === 'warn' && !e.imgData) {
        return `
          <button type="button" class="scan-feed-item is-warn" data-scan-id="${esc(e.id)}" title="${safeTitle}">
            <div class="scan-feed-error">
              <div class="scan-feed-error-icon">!</div>
              <div class="scan-feed-error-label">ERROR</div>
            </div>
            <span class="scan-feed-badge">${label}</span>
          </button>`;
      }
      if (e.imgData) {
        return `
          <button type="button" class="scan-feed-item ${status === 'good' ? 'is-good' : status === 'warn' ? 'is-warn' : 'is-info'}" data-scan-id="${esc(e.id)}" title="${safeTitle}">
            <img src="${e.imgData}" alt="${safeTitle}" loading="lazy" />
            <span class="scan-feed-badge">${label}</span>
          </button>`;
      }
      return `
        <button type="button" class="scan-feed-item ${status === 'good' ? 'is-good' : status === 'warn' ? 'is-warn' : 'is-info'}" data-scan-id="${esc(e.id)}" title="${safeTitle}">
          <div class="scan-feed-error" style="background:#ece8d8;color:#5a5a4a;">
            <div class="scan-feed-error-icon" style="background:#6078a0;border-color:#3a4a70;">i</div>
            <div class="scan-feed-error-label" style="color:#4a5a6a;">INFO</div>
          </div>
          <span class="scan-feed-badge">${label}</span>
        </button>`;
    }).join('');

    els.scanLogList.querySelectorAll('[data-scan-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-scan-id');
        const entry = list.find(x => x.id === id);
        if (entry) openScanDetail(entry);
      });
    });
  }

  async function runScanManual() {
    const raw = String(els.scanManualInput.value || '').trim();
    if (!raw) { setScanStatus('Enter a name or set-number (e.g. sv2a-001).'); return; }
    const dbLang = els.scanApiLangSelect.value || 'en';
    const contextRaw = String(els.scanSetContext?.value || '').trim();
    const contextSet = contextRaw ? await resolveSetToken(contextRaw, dbLang) : '';
    // Number-only with context set
    const numOnly = raw.match(/^(\d+[a-zA-Z]?)$/);
    if (numOnly && contextSet) {
      setScanStatus('Resolving ' + contextSet + '-' + numOnly[1] + '...');
      try {
        const { printing: p, id, lang } = await resolveCardIdAcrossLangs(contextSet, numOnly[1], dbLang);
        addScanLog({ status: 'good', title: 'Added: ' + p.name, text: (p.set?.name || '') + ' #' + p.localId + ' (' + lang.toUpperCase() + ', ' + id + ')', imgData: '' });
        setScanStatus('Added ' + p.name + ' (' + id + ', ' + lang.toUpperCase() + ').');
        els.scanManualInput.value = '';
        refreshAfterChange();
        return;
      } catch (err) {
        setScanStatus('Could not resolve "' + contextSet + '-' + numOnly[1] + '".');
        return;
      }
    }
    // Try parse as set-number
    const m = raw.match(/^([a-zA-Z0-9]+)[-\s]+(\d+[a-zA-Z]?)$/);
    if (m) {
      setScanStatus(`Resolving ${m[1].toLowerCase()}-${m[2]}...`);
      try {
        const { printing: p, id, lang } = await resolveCardIdAcrossLangs(m[1], m[2], dbLang);
        addScanLog({ status: 'good', title: `Added: ${p.name}`, text: `${p.set?.name || ''} #${p.localId} (${lang.toUpperCase()}, ${id})`, imgData: '' });
        setScanStatus(`Added ${p.name} (${id}, ${lang.toUpperCase()}).`);
        els.scanManualInput.value = '';
        refreshAfterChange();
        return;
      } catch (err) {
        setScanStatus(`Could not resolve "${m[1].toLowerCase()}-${m[2]}". Try a different set ID/number or DB language.`);
        return;
      }
    }
    // Treat as name search
    setLibraryMode('pokemon');
    els.libraryQueryInput.value = raw;
    showTab('library');
    runLibrarySearch();
    setScanStatus(`Sent "${raw}" to Library search.`);
  }

  function bindScanner() {
    els.cameraScanBtn.addEventListener('click', toggleScanner);
    if (els.scanFabBtn) els.scanFabBtn.addEventListener('click', toggleScanner);
    els.scannerCloseBtn.addEventListener('click', closeScanner);
    els.scanStartBtn.addEventListener('click', () => { if (ui.scanStream) stopCamera(); else startCamera(); });
    els.scanCaptureBtn.addEventListener('click', runVisualMatchCapture);
    if (els.scanOcrBtn) els.scanOcrBtn.addEventListener('click', runScanCapture);
    if (els.scanApiLangSelect) els.scanApiLangSelect.addEventListener('change', () => {
      const list = document.getElementById('scanSetContextList');
      if (list) list.dataset.lang = '';
      populateSetContextList().catch(() => {});
    });
    els.scanManualBtn.addEventListener('click', runScanManual);
    els.scanManualInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') runScanManual(); });
    if (els.scanPhotoInput) els.scanPhotoInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const dataUrl = await new Promise((res, rej) => {
          const r = new FileReader();
          r.onload = () => res(String(r.result || ''));
          r.onerror = () => rej(r.error);
          r.readAsDataURL(file);
        });
        if (!dataUrl) return;
        setScanStatus('Scanning photo at full resolution...');
        await runScanCapture(dataUrl);
      } catch (err) {
        console.error(err);
        setScanStatus('Could not read that photo: ' + (err.message || err));
      }
    });
    els.scanClearBtn.addEventListener('click', clearScanLog);

    if (els.scanSettingsBtn) els.scanSettingsBtn.addEventListener('click', openScanSettings);
    if (els.scanSettingsCloseBtn) els.scanSettingsCloseBtn.addEventListener('click', closeScanSettings);
    if (els.scanSettingsBackdrop) els.scanSettingsBackdrop.addEventListener('click', closeScanSettings);
    const manualShortcut = document.getElementById('scanManualShortcutBtn');
    if (manualShortcut) manualShortcut.addEventListener('click', () => { openScanSettings(); setTimeout(() => { try { els.scanManualInput?.focus(); } catch(_){} }, 60); });
    if (els.scanDetailCloseBtn) els.scanDetailCloseBtn.addEventListener('click', closeScanDetail);
    if (els.scanDetailBackdrop) els.scanDetailBackdrop.addEventListener('click', closeScanDetail);
    if (els.detailCloseBtn) els.detailCloseBtn.addEventListener('click', closeDetailModal);
    if (els.detailModalBackdrop) els.detailModalBackdrop.addEventListener('click', closeDetailModal);
    if (els.detailLoadCardsBtn) els.detailLoadCardsBtn.addEventListener('click', () => { loadDetailAllCards(true); });
    if (els.detailCardLangSelect) els.detailCardLangSelect.addEventListener('change', () => { loadDetailAllCards(true); });

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (els.scanDetailModal && !els.scanDetailModal.classList.contains('hidden')) { closeScanDetail(); return; }
      if (els.scanSettingsModal && !els.scanSettingsModal.classList.contains('hidden')) { closeScanSettings(); return; }
      if (els.detailModal && !els.detailModal.classList.contains('hidden')) { closeDetailModal(); return; }
      if (els.scannerDrawer && !els.scannerDrawer.classList.contains('hidden')) { closeScanner(); return; }
    });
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
    syncScannerButtons();

    if (isLoggedIn()) {
      showApp();
    } else {
      showLogin();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

})();





