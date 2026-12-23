// Builds site/game-data.js and site/patch-data.js.
// Usage: node tools/build-data.js [postId] [pobTag]
const fs = require('fs'), path = require('path');
const POST = process.argv[2] || '24252';
const TAG = process.argv[3] || 'v0.27.0';
const TREE = '1_0';
const root = path.join(__dirname, '..'), cache = path.join(root, '.cache', TAG);
const POB = `https://raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/${TAG}/src/`;

async function get(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (poepatch data build)' } });
  if (!r.ok) throw new Error(`${r.status} from ${url}` + (r.status === 503 ? ' (site may be in maintenance, try again)' : ''));
  return r.text();
}
async function pob(file) {
  const f = path.join(cache, file.replace(/\//g, '_'));
  if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8');
  const s = await get(POB + file);
  fs.mkdirSync(cache, { recursive: true });
  fs.writeFileSync(f, s);
  return s;
}
const field = (s, k) => (s.match(new RegExp(`\\n\\t+${k} = "((?:[^"\\\\]|\\\\.)*)"`)) || [])[1];
const unlua = s => s && s.replace(/\\n/g, ' ').replace(/\\(.)/g, '$1');
const text = n => n.type === 'text' ? n.text : n.type === 'hardBreak' ? ' ' : (n.content || []).map(text).join('');

function patchLines(doc) {
  const out = []; let section = '', sub = '';
  const add = (t, depth, parent) => {
    t = t.replace(/\s+/g, ' ').trim();
    if (!t) return parent;
    out.push({ section, sub, depth, parent, text: t });
    return out.length - 1;
  };
  const walk = (n, depth, parent) => {
    if (n.type === 'heading') {
      const t = text(n).trim();
      if (n.attrs.level <= 3) { section = t; sub = ''; } else sub = t;
    } else if (n.type === 'listItem') {
      let me = parent;
      for (const c of n.content || []) {
        if (c.type === 'paragraph') me = add(text(c), depth, parent);
        else walk(c, depth + 1, me);
      }
    } else if (n.type === 'paragraph') add(text(n), depth, parent);
    else for (const c of n.content || []) walk(c, depth, parent);
  };
  walk(doc, 0, null);
  return out;
}

(async () => {
  const skillFiles = ['act_dex', 'act_int', 'act_str', 'other', 'sup_dex', 'sup_int', 'sup_str'];
  const uniqueFiles = 'amulet belt body boots bow crossbow dagger flask focus gloves helmet jewel mace quiver ring sceptre shield spear staff sword talisman wand'.split(' ');
  const [post, treeRaw, gemsLua, skills, uniques] = await Promise.all([
    get(`https://pathofexile2.com/internal-api/community/posts/${POST}`),
    pob(`TreeData/${TREE}/tree.json`), pob('Data/Gems.lua'),
    Promise.all(skillFiles.map(f => pob(`Data/Skills/${f}.lua`))),
    Promise.all(uniqueFiles.map(f => pob(`Data/Uniques/${f}.lua`))),
  ]);

  const desc = {};
  for (const s of skills) for (const m of s.matchAll(/\nskills\["([^"]+)"\] = \{([\s\S]*?)(?=\nskills\[|$)/g)) desc[m[1]] = unlua(field(m[2], 'description'));
  const gems = [];
  for (const m of gemsLua.matchAll(/\n\t\["[^"]+"\] = \{([\s\S]*?)\n\t\},/g)) {
    const b = m[1], tags = [...((b.match(/tags = \{([\s\S]*?)\}/) || [])[1] || '').matchAll(/(\w+) = true/g)].map(x => x[1]);
    gems.push([field(b, 'gameId').split('/').pop(), field(b, 'variantId'), unlua(field(b, 'name')),
      tags.filter(t => !/^(strength|dexterity|intelligence|grants_active_skill)$/.test(t)).join(' '), desc[field(b, 'grantedEffectId')] || '']);
  }

  const tree = JSON.parse(treeRaw), passives = [], ascendancies = {};
  for (const c of tree.classes) for (const a of c.ascendancies) ascendancies[a.internalId] = a.name;
  for (const n of Object.values(tree.nodes)) {
    if (!n.stringId || !n.name) continue;
    const big = n.isNotable || n.isKeystone;
    const opts = Object.entries(n.options || {}).filter(([, o]) => o.name || o.stats).map(([k, o]) => [k, o.name || n.name, o.stats || n.stats || []]);
    passives.push([n.stringId, n.skill, n.name, big ? 1 : 0, n.ascendancyName || '', n.stats || [], ...(opts.length ? [opts] : [])]);
  }

  const names = new Set();
  for (const s of uniques) for (const m of s.matchAll(/\[\[\r?\n([^\r\n]+)/g)) names.add(m[1].trim());

  if (gems.length < 1000 || passives.length < 4000 || names.size < 400) throw new Error('PoB data format changed: too few entries parsed');
  const p = JSON.parse(post).data, lines = patchLines(p.content);
  if (lines.length < 5) throw new Error('No patch lines parsed');
  const write = (f, g, o) => fs.writeFileSync(path.join(root, 'site', f), `var ${g} = ${JSON.stringify(o)};\nif (typeof module !== 'undefined') module.exports = ${g};\n`);
  write('game-data.js', 'GAME', { source: `Path of Building PoE2 ${TAG}`, ascendancies, gems, passives, uniques: [...names].sort() });
  write('patch-data.js', 'PATCH', { id: p.id, title: p.title, date: p.createTime, url: `https://pathofexile2.com/community/post/${p.id}`, lines });
  console.log(`${p.title}: ${lines.length} lines, ${gems.length} gems, ${passives.length} passives, ${names.size} uniques`);
})().catch(e => { console.error(e.message); process.exit(1); });
