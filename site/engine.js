// Reads a build and matches it against patch notes. No DOM or network access in this file.
(function (root) {
  'use strict';
  const norm = s => String(s).replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"');
  const lastSeg = id => String(id).split('/').pop().toLowerCase();
  const family = name => norm(name).replace(/ (I|II|III|IV|V)$/, '');
  const MAX_XML = 20e6, STALL_MS = 5000;

  // ---------- reading builds ----------
  const unxml = s => s.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (_, e) => {
    const named = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[e.toLowerCase()];
    if (named) return named;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });
  const attrs = s => {
    const o = {};
    for (const m of s.matchAll(/([\w:]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) o[m[1]] = unxml(m[2] ?? m[3]);
    return o;
  };
  // PoB files are flat and regular, so a small reader is enough.
  function elements(xml, tag) {
    const out = [], re = new RegExp(`<${tag}(\\s(?:[^>"']|"[^"]*"|'[^']*')*?)?(?:/>|>([\\s\\S]*?)</${tag}>)`, 'g');
    for (const m of xml.matchAll(re)) out.push({ a: attrs(m[1] || ''), body: m[2] || '' });
    return out;
  }

  function resolver(game) {
    if (game._r) return game._r;
    const r = { gem: new Map(), gemName: new Map(), pid: new Map(), pnum: new Map(), pname: new Map() };
    for (const g of game.gems) {
      const e = { type: 'gem', name: g[2], tags: g[3].split(' '), desc: g[4] };
      e.support = e.tags.includes('support');
      e.basic = /playerdefault/i.test(g[0]);
      r.gem.set(g[0].toLowerCase(), e); if (g[1]) r.gem.set(g[1].toLowerCase(), e);
      r.gemName.set(norm(g[2]).toLowerCase(), e);
    }
    for (const p of game.passives) {
      r.pid.set(p[0], p); r.pnum.set(String(p[1]), p);
      if (p[3]) r.pname.set(norm(p[2]).toLowerCase(), p);
    }
    return (game._r = r);
  }

  function newBuild(source) {
    return { source, name: '', ascendancy: '', className: '', level: '', gems: [], passives: [], items: [], unknown: [], hasItems: false };
  }
  function addGem(b, r, id, fallbackName, parent) {
    const e = r.gem.get(lastSeg(id || '')) || r.gemName.get(norm(fallbackName || '').toLowerCase());
    if (!e) {
      const name = fallbackName || String(id || '').split('/').pop();
      if (name) { b.unknown.push(name); if (fallbackName) b.gems.push({ type: 'gem', name, tags: [], desc: '', parent }); }
      return null;
    }
    b.gems.push({ ...e, parent });
    return e.name;
  }
  function addPassive(b, p, id) {
    if (!p) { b.unknown.push(String(id)); return; }
    let name = p[2], stats = p[5];
    // Some nodes change for certain classes or ascendancies.
    const o = (p[6] || []).find(x => x[0] === b.ascendancy || x[0] === b.className);
    if (o) { name = o[1]; stats = o[2]; }
    b.passives.push({ type: 'passive', name, big: !!p[3], asc: p[4], stats });
  }
  // PoB writes a rolled modifier as "{range:0.5}(8-12)% increased Fire Damage".
  const rolled = s => {
    const r = (s.match(/\{range:([\d.]+)\}/) || [])[1];
    return r == null ? s : s.replace(/\((\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\)/g, (_, a, b) => {
      const dp = Math.max(...[a, b].map(x => (x.split('.')[1] || '').length));
      return String(+(+a + r * (b - a)).toFixed(dp));
    });
  };
  function parseItem(raw) {
    const lines = norm(raw).split(/\r?\n/), strip = s => s.replace(/\{[^}]*\}/g, '').trim();
    const L = lines.map(strip).filter(Boolean), V = lines.filter(strip).map(s => strip(rolled(s)));
    const i = L.findIndex(l => /^Rarity:/i.test(l));
    if (i < 0) return null;
    const rarity = L[i].slice(7).trim().toUpperCase();
    const two = rarity === 'UNIQUE' || rarity === 'RARE' || rarity === 'RELIC';
    return { type: 'item', rarity, unique: rarity === 'UNIQUE' || rarity === 'RELIC', name: L[i + 1] || '', base: (two ? L[i + 2] : L[i + 1]) || '', mods: V.slice(i + (two ? 3 : 2)), ranges: L.slice(i + (two ? 3 : 2)) };
  }
  function addItem(b, r, raw) {
    const it = parseItem(raw);
    if (!it) return;
    b.items.push(it); b.hasItems = true;
    for (const m of it.mods) {
      const a = m.match(/^Allocates (.+?)(?: \(.*\))?$/);
      const p = a && r.pname.get(a[1].toLowerCase());
      if (p) addPassive(b, p);
    }
  }

  function fromBuildFile(json, game) {
    const r = resolver(game), b = newBuild('.build file');
    if (!Array.isArray(json.passives) && !Array.isArray(json.skills)) throw new Error('That JSON is not a Path of Exile 2 .build file.');
    b.name = typeof json.name === 'string' ? json.name : '';
    b.ascendancy = game.ascendancies[json.ascendancy] || '';
    const idOf = x => typeof x === 'string' ? x : x && x.id;
    for (const p of json.passives || []) addPassive(b, r.pid.get(idOf(p)), idOf(p));
    for (const s of json.skills || []) {
      const n = addGem(b, r, idOf(s));
      for (const x of (s && s.support_skills) || []) addGem(b, r, idOf(x), '', n);
    }
    // Only uniques are named in .build files; other gear is free text.
    for (const s of json.inventory_slots || []) if (s && s.unique_name) {
      b.items.push({ type: 'item', rarity: 'UNIQUE', unique: true, name: norm(s.unique_name), base: '', mods: [] });
    }
    return b;
  }

  function fromXml(xml, game) {
    const r = resolver(game), b = newBuild('Path of Building');
    if (!/<PathOfBuilding2?[\s>]/.test(xml)) throw new Error('That code decoded, but it is not a Path of Building build.');
    const open = tag => attrs((xml.match(new RegExp(`<${tag}(\\s(?:[^>"']|"[^"]*"|'[^']*')*)>`)) || [])[1] || '');
    const B = open('Build');
    b.level = B.level || ''; b.className = B.className || '';
    b.ascendancy = B.ascendClassName && B.ascendClassName !== 'None' ? B.ascendClassName : '';

    const specs = elements(xml, 'Spec'), spec = specs[(+open('Tree').activeSpec || 1) - 1] || specs[0];
    const jewelIds = [];
    if (spec) {
      if (!b.ascendancy) b.ascendancy = game.ascendancies[spec.a.ascendancyInternalId] || '';
      for (const id of (spec.a.nodes || '').split(',').filter(Boolean)) {
        const p = r.pnum.get(id.trim());
        if (p) addPassive(b, p); // unlisted ids are class starts and similar
      }
      for (const s of elements(spec.body, 'Socket')) jewelIds.push(s.a.itemId);
    }
    const sets = elements(xml, 'SkillSet');
    const set = sets.find(s => s.a.id === open('Skills').activeSkillSet) || sets[0] || { body: (elements(xml, 'Skills')[0] || {}).body || '' };
    for (const s of elements(set.body, 'Skill')) {
      if (s.a.enabled === 'false' || s.a.removed === 'true') continue;
      let active = null;
      for (const g of elements(s.body, 'Gem')) {
        if (g.a.enabled === 'false') continue;
        const n = addGem(b, r, g.a.gemId || g.a.variantId, g.a.nameSpec, active);
        if (!active) active = n;
      }
    }
    const items = new Map(elements(xml, 'Item').map(i => [i.a.id, unxml(i.body.replace(/<[^>]*>/g, ''))]));
    const isets = elements(xml, 'ItemSet');
    const iset = isets.find(s => s.a.id === open('Items').activeItemSet) || isets[0];
    const worn = iset ? elements(iset.body, 'Slot').map(s => s.a.itemId).concat(jewelIds) : [...items.keys()];
    for (const id of new Set(worn)) if (items.has(id)) addItem(b, r, items.get(id));
    if (!b.passives.length && !b.gems.length && !b.items.length) throw new Error('That Path of Building build is empty.');
    return b;
  }

  async function decodePob(code) {
    let bytes;
    try { bytes = Uint8Array.from(atob(code.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)); }
    catch { throw new Error('That does not look like a build code. Copy the whole code and try again.'); }
    const chunks = []; let n = 0;
    try {
      const rd = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
      for (;;) {
        // Some engines never settle this read when the data is cut off.
        let timer;
        const stalled = new Promise((_, no) => { timer = setTimeout(() => no(new Error('stalled')), STALL_MS); });
        const { done, value } = await Promise.race([rd.read(), stalled]).finally(() => clearTimeout(timer));
        if (done) break;
        n += value.length;
        if (n > MAX_XML) { rd.cancel().catch(() => {}); throw new RangeError(); }
        chunks.push(value);
      }
    } catch (e) {
      throw new Error(e instanceof RangeError ? 'That build is too large to read.' : 'That build code is damaged or cut off. Copy the whole code and try again.');
    }
    return new TextDecoder().decode(await new Blob(chunks).arrayBuffer());
  }

  async function readBuild(input, game) {
    const s = String(input).trim();
    if (!s) throw new Error('Paste a build code or drop a .build file first.');
    if (/^https?:\/\/\S+$/i.test(s)) throw new Error('This page cannot open links, because it is blocked from using the network. Open the link yourself, copy the Path of Building code, and paste that here.');
    if (s[0] === '{') {
      let j; try { j = JSON.parse(s); } catch { throw new Error('That .build file is damaged: it is not valid JSON.'); }
      return fromBuildFile(j, game);
    }
    return fromXml(s[0] === '<' ? s : await decodePob(s), game);
  }

  // ---------- matching ----------
  // Themes catch lines that change a mechanic without naming a gem or passive.
  const THEMES = [
    ['Traps', /\btraps?\b/i, g => g.tags.includes('trap'), /\btraps?\b/i],
    ['Crossbow skills', /\bcrossbow\b/i, g => g.tags.includes('crossbow'), /\bcrossbow/i],
    ['Totems', /\btotems?\b/i, g => g.tags.includes('totem'), /\btotems?\b/i],
    ['Shapeshifting', /\b(feral|shapeshift\w*)\b/i, g => g.tags.includes('shapeshift'), /\bshapeshift/i],
    ['Minions', /\bminions?\b/i, g => g.tags.includes('minion'), /\bminions?\b/i],
    ['Ice Fragments', /\bice fragments?\b/i, g => /\bice fragments?\b/i.test(g.desc), /\bice fragments?\b/i],
    ['Molten Fissures', /\bmolten fissures?\b/i, g => /\bmolten fissures?\b/i.test(g.desc), /\bmolten fissures?\b/i],
    ['Flammability', /\bflammability magnitude\b/i, () => false, /\bflammability magnitude\b/i],
    ['Banners', /\bbanners?\b/i, g => g.tags.includes('banner'), /\bbanners?\b/i],
  ];
  const IGNORED = /^(Atlas Passive|New Items|Conquerors)/i;

  const plain = s => s.toLowerCase().replace(/\s/g, '');

  function scope(section, asc) {
    if (asc) return ['passive', 'gem'];
    if (/passive skill tree/i.test(section)) return ['passive'];
    if (/ascendancy/i.test(section)) return ['passive', 'gem'];
    if (/^(new )?unique item/i.test(section)) return ['item'];
    if (/^item changes/i.test(section)) return ['item'];
    if (/skill changes|support gem/i.test(section)) return ['gem', 'passive'];
    return ['gem', 'passive', 'item'];
  }

  function dictionary(game, build) {
    const d = new Map(), add = (type, name) => {
      const k = family(name); if (k.length < 3) return;
      if (!d.has(k)) d.set(k, new Set());
      d.get(k).add(type);
    };
    for (const g of game.gems) add('gem', g[2]);
    for (const p of game.passives) if (p[3]) add('passive', p[2]);
    for (const u of game.uniques) add('item', u);
    for (const g of build.gems) add('gem', g.name);
    for (const i of build.items) if (i.unique) add('item', i.name);
    // Some supports are also everyday game terms ("Poison", "Cooldown Recovery"), so a bare mention is not enough.
    const stats = game.passives.map(p => p[5].join('\n')).join('\n').toLowerCase();
    const vague = new Set(game.gems.filter(g => /\bsupport\b/.test(g[3])).map(g => family(g[2])).filter(n => !n.includes(' ') || stats.includes(n.toLowerCase())));
    // Names are indexed by their first letters: testing thousands of them at every position froze the page.
    const index = new Map();
    for (const k of [...d.keys()].sort((a, b) => b.length - a.length)) {
      const key = k.slice(0, 3);
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(k);
    }
    const tail = /(?: (I{1,3}|IV|V)(?!\w))?( Support)?(?![\w-])/y;
    // Finds whole-word names, longest first, with an optional support tier after them.
    const find = text => {
      const out = [];
      for (let i = 0; i < text.length; i++) {
        if (i && /[\w'-]/.test(text[i - 1])) continue;
        for (const name of index.get(text.substr(i, 3)) || []) {
          if (!text.startsWith(name, i)) continue;
          tail.lastIndex = i + name.length;
          const t = tail.exec(text);
          if (!t) continue;
          out.push({ name, tier: t[1], support: t[2], index: i });
          i = tail.lastIndex - 1;
          break;
        }
      }
      return out;
    };
    return { d, vague, find };
  }
  // "Breath of Fire/Ice/Lightning" -> three names. Offsets are not reused after this.
  const expand = t => t.replace(/\b((?:[A-Z]\w+ (?:of )?)+)(\w+)((?:\/[A-Z]\w+)+)/g, (m, pre, a, rest) => m + ' ' + rest.slice(1).split('/').map(x => `(${pre}${x})`).join(' '));

  function numbers(s) { return [...s.matchAll(/\d+(?:\.\d+)?/g)].map(x => +x[0]); }
  function classify(line, parentText = '') {
    const t = line.text.replace(/\b(?:at|from) (?:gem )?levels? \d+(?:\s*-\s*\d+)?/gi, '');
    if (/not a functional change|purely a description|only a display bug|Skill description|show on the Skill bar|visual effects correctly/i.test(t)) return 'visual';
    if (/bug fixes/i.test(line.section) || /^Fixed\b/.test(t)) return 'fix';
    if (/^Improved |have been buffed/.test(parentText)) return 'buff';
    if (/^Milestone\b|\bno longer\b/.test(t)) return 'change';
    if (/costs? of .* reduced:/i.test(parentText) && /reduced by/.test(t)) return 'buff';
    if (/^[^(]*now deals ~?\d+% more\b/.test(t) && !/previously|from/.test(t)) return 'buff';
    const m = t.match(/(-?\d[\d.,%~\-–+ ]*)([^()\d]*)\((?:previously|from|was)\s*([^)]*\d[^)]*)\)/i);
    if (m && (t.match(/\((?:previously|from|was)/gi) || []).length === 1) {
      const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
      const a = numbers(m[1]), b = numbers(m[3]);
      if (a.length && b.length && avg(a) !== avg(b)) {
        const before = t.slice(0, m.index + m[0].length);
        const bad = /penalty|\bcosts?\b(?! efficiency)|less damage|reservation(?! efficiency)|requirement/i.test(before) && !/reduced [\w ]*penalty/i.test(before);
        return (avg(a) > avg(b)) !== bad ? 'buff' : 'nerf';
      }
    }
    return 'change';
  }

  // "The Searing Modifier on Rings now grants 12-14% increased Fire Damage (from 8-12)"
  function affix(line, build) {
    const m = line.text.match(/Modifier on (Ring|Amulet)s now grants (\d+)-(\d+)% (increased .+?) \(from (\d+)-(\d+)\)/);
    if (!m) return null;
    const hits = [];
    for (const it of build.items) {
      if (it.unique || !new RegExp(`\\b${m[1]}\\b`).test(it.base)) continue;
      it.mods.forEach((mod, i) => {
        const v = mod.match(/^(\d+)% (increased .+?)(?: \(.*\))?$/);
        if (!v || v[2] !== m[4]) return;
        // A stored range names the tier exactly. A bare number can fit two overlapping tiers.
        const range = (it.ranges || [])[i].match(/^\((\d+)-(\d+)\)/);
        if (range ? range[1] === m[5] && range[2] === m[6] : +v[1] >= +m[5] && +v[1] <= +m[6]) hits.push({ type: 'item', name: it.name || it.base, note: `has ${v[0]}` });
      });
    }
    return hits;
  }

  function analyze(build, patch, game) {
    if (!build._names) build._names = dictionary(game, build); // same for every patch
    const { d, vague, find } = build._names;
    const own = new Map(), put = (k, e) => { if (!own.has(k)) own.set(k, []); own.get(k).push(e); };
    for (const g of build.gems) put('gem:' + family(g.name), g);
    for (const p of build.passives) if (p.big) put('passive:' + family(p.name), p);
    for (const i of build.items) if (i.unique) put('item:' + family(i.name), i);
    const ascNames = new Set(Object.values(game.ascendancies));
    const uniq = a => { const s = new Set(); return a.filter(x => { const k = x.type + x.name; return !s.has(k) && s.add(k); }); };

    const lines = patch.lines.map((L, i) => {
      const parent = L.parent != null ? norm(patch.lines[L.parent].text) : '';
      const res = { ...L, index: i, level: '', hits: [], theme: '', kind: classify(L, parent) };
      const text = norm(L.text)
        .replace(/adjacent to "[^"]+"/g, 'adjacent') // a location, not a change to that passive
        .replace(/\bAncestrally Boosted\b/g, 'Ancestral Boost');

      // Text in quotes can be an exact item modifier.
      const quoted = [...text.matchAll(/"([^"]{15,})"/g)].map(m => m[1]);
      for (const it of build.items) for (const q of quoted) if (it.mods.some(m => m.includes(q))) res.hits.push({ type: 'item', name: it.name || it.base, note: 'has this modifier' });
      if (res.hits.length) { res.level = 'direct'; return res; }
      if (IGNORED.test(L.section)) return res;

      const ascSection = [...ascNames].find(n => plain(n) === plain(L.sub) || plain(n) === plain(L.section)) || '';
      if (ascSection && ascSection !== build.ascendancy) return res;
      // Coin modifiers share names with other classes' passives, so names in that list prove nothing.
      if (/Prospero's Coin/.test(parent)) return res;

      const aff = affix({ text }, build);
      if (aff) { res.hits = uniq(aff); if (aff.length) res.level = 'direct'; return res; }

      const types = scope(L.section, ascSection); let named = Infinity;
      // "Falling Thunder: now gains..." is about the name before the colon, whatever else it mentions.
      const subject = (text.match(/^([^:"]{3,40}): /) || [])[1];
      const about = subject && d.has(family(subject)) ? subject : text;
      const names = find(expand(about));
      const namesUnique = find(text).some(m => d.get(m.name).has('item'));
      for (const m of names) {
        if (about !== subject && vague.has(m.name) && !m.tier && !m.support && !d.get(m.name).has('item') && !d.get(m.name).has('passive')) continue;
        for (const type of types) {
          if (!d.get(m.name).has(type)) continue;
          named = Math.min(named, m.index);
          for (const e of own.get(type + ':' + m.name) || []) {
            if (m.tier && norm(e.name) !== `${m.name} ${m.tier}`) continue;
            res.hits.push({ type, name: e.name, note: e.parent ? `on ${e.parent}` : '', basic: e.basic && !build.gems.some(g => g.parent === e.name) });
          }
        }
      }
      // A unique's own line can mention its base type; that says nothing about other items on that base.
      if (types.includes('item') && !namesUnique && !/unique item/i.test(L.section)) for (const it of build.items) {
        const base = it.base && it.base.length > 5 && it.base;
        if (base && !it.unique && text.includes(base)) res.hits.push({ type: 'item', name: it.name || base, note: base });
      }
      if (res.hits.length) {
        res.hits = uniq(res.hits);
        // Every character has these attacks, so having one is weak evidence of using it.
        const basic = res.hits.every(h => h.basic);
        res.level = basic ? 'possible' : 'direct'; if (basic) res.theme = 'Basic attack';
        return res;
      }

      if (ascSection) { res.level = 'possible'; res.theme = ascSection; return res; }
      const asc = [...ascNames].find(n => new RegExp(`\\b${n}'s\\b`).test(text));
      if (asc) { if (asc === build.ascendancy) { res.level = 'possible'; res.theme = asc; } return res; }
      if (types.length === 1 && types[0] === 'item') return res;

      for (const [theme, inLine, gemTest, inText] of THEMES) {
        // "Fire Trap now deals..." is about Fire Trap, not about traps in general.
        const at = text.search(inLine);
        if (at < 0 || at >= named) continue;
        const ev = [];
        if (types.includes('gem')) for (const g of build.gems) if (!g.support && gemTest(g)) ev.push({ type: 'gem', name: g.name, note: '' });
        if (types.includes('passive') && !/bug fixes/i.test(L.section)) for (const p of build.passives) if (p.stats.some(s => inText.test(s))) ev.push({ type: 'passive', name: p.name, note: '' });
        if (ev.length) { res.level = 'possible'; res.theme = theme; res.hits = uniq(ev); break; }
      }
      return res;
    });
    // A child bullet of a matching line belongs with it ("X now does:" / "- 20% more ...").
    for (const l of lines) if (!l.level && l.parent != null && !/Prospero's Coin/.test(norm(lines[l.parent].text))) {
      const p = lines[l.parent];
      if (p.level === 'direct') Object.assign(l, { level: 'direct', hits: p.hits });
      else if (p.level === 'possible' && (p.theme === l.sub || plain(p.theme) === plain(l.section))) Object.assign(l, { level: 'possible', theme: p.theme });
    }
    return lines;
  }

  const api = { readBuild, analyze, fromXml, fromBuildFile, classify, dictionary, family };
  if (typeof module !== 'undefined') module.exports = api; else root.Engine = api;
})(typeof self !== 'undefined' ? self : this);
