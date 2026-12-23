const test = require('node:test'), assert = require('node:assert'), zlib = require('zlib');
const E = require('../site/engine.js'), G = require('../site/game-data.js'), P = require('./fixtures/patch-1.0.1.json');
const gemId = n => { const g = G.gems.find(g => g[2] === n); assert(g, n); return 'Metadata/Items/Gems/' + g[0]; };
const pas = n => { const p = G.passives.find(p => p[2] === n && p[3]); assert(p, n); return p; };
const file = o => JSON.stringify({ name: 't', ascendancy: 'Monk1', passives: [], skills: [], ...o });
const run = async (input, lines) => E.analyze(await E.readBuild(input, G), lines ? { lines: lines.map(l => ({ section: 'Skill Changes', sub: '', depth: 0, parent: null, ...l })) } : P, G);
const hit = (ls, s) => ls.find(l => l.text.includes(s));
const code = xml => zlib.deflateSync(xml).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
const XML = `<?xml version="1.0"?><PathOfBuilding2><Build level="90" className="Sorceress" ascendClassName="Stormweaver"/>
<Tree activeSpec="2"><Spec nodes="${pas('Burnout')[1]}"/><Spec nodes="${pas('Potent Incantation')[1]},999999"><Sockets><Socket nodeId="1" itemId="4"/></Sockets></Spec></Tree>
<Skills activeSkillSet="2"><SkillSet id="1"><Skill enabled="true"><Gem nameSpec="Cyclone" enabled="true"/></Skill></SkillSet>
<SkillSet id="2"><Skill enabled="true"><Gem nameSpec="Contagion" gemId="${gemId('Contagion')}" enabled="true"/></Skill><Skill enabled="false"><Gem nameSpec="Cobra Lash" enabled="true"/></Skill></SkillSet></Skills>
<Items activeItemSet="1"><Item id="1">Rarity: RARE\nDoom Loop\nGold Ring\nImplicits: 0\n{range:0.5}11% increased Fire Damage</Item>
<Item id="2">Rarity: UNIQUE\nIdle Hands\nSome Gloves\nImplicits: 0<ModRange id="1" range="0.5"/></Item>
<Item id="3">Rarity: RARE\nDoom Charm\nGold Amulet\nImplicits: 1\nAllocates Firestarter</Item>
<Item id="4">Rarity: UNIQUE\nPale Sovereign&apos;s Demand\nRuby</Item><Item id="5">Rarity: UNIQUE\nRedbeak\nSword</Item>
<ItemSet id="1"><Slot name="Ring 1" itemId="1"/><Slot name="Gloves" itemId="2"/><Slot name="Amulet" itemId="3"/></ItemSet></Items></PathOfBuilding2>`;

test('PoB code: only the active tree, skills and worn gear count', async () => {
  const b = await E.readBuild(code(XML), G), ls = E.analyze(b, P, G);
  assert.equal(b.ascendancy, 'Stormweaver');
  for (const s of ['Contagion now', 'Potent Incantation', 'Firestarter', 'Idle Hands could', "Pale Sovereign's Demand"]) assert.equal(hit(ls, s).level, 'direct', s);
  for (const s of ['Cyclone now', 'Cobra Lash no', '"Burnout"', 'Redbeak']) assert.equal(hit(ls, s).level, '', s);
  assert.equal(hit(ls, 'Shaper of Winter').level, 'possible');
});
test('ring roll is matched to its modifier tier', async () => {
  const ls = await run(XML);
  assert.equal(hit(ls, 'Searing').level, 'direct');
  assert.equal(hit(ls, 'Sizzling').level, '');
  assert.equal(hit(ls, 'Bitter Modifier').level, '');
});
test('ring roll stored as a range picks one exact tier and shows the roll', async () => {
  const ls = await run(XML.replace('{range:0.5}11% increased Fire Damage', '{tags:fire}{prefix}{range:0.8}(18-22)% increased Fire Damage'));
  assert.equal(hit(ls, 'Blistering').level, 'direct');
  assert.equal(hit(ls, 'Blistering').hits[0].note, 'has 21% increased Fire Damage');
  for (const s of ['Searing', 'Sizzling', 'Cauterising']) assert.equal(hit(ls, s).level, '', s);
});
test('Molten Fissure changes do not match other fissures', async () => {
  const at = async n => hit(await run(file({ skills: [{ id: gemId(n) }] })), 'Skills that create Molten Fissures').level;
  assert.equal(await at('Storm Wave'), ''); assert.equal(await at('Molten Crash'), 'possible');
});
test("coin modifiers do not match other classes' passives", async () => {
  const ls = await run(file({ passives: [{ id: pas('Way of the Stonefist')[0] }] }));
  assert(ls.filter(l => l.text.includes('Way of the Stonefist')).every(l => !l.level));
});
test('general trap changes reach trap builds, other traps\' changes do not', async () => {
  const ls = await run(file({ skills: [{ id: gemId('Fire Trap') }] }));
  assert.equal(hit(ls, 'Throwing multiple traps').level, 'possible');
  assert.equal(hit(ls, 'base limit for active traps').level, 'possible');
  assert.equal(hit(ls, 'Fire Trap now').level, 'direct');
  assert.equal(hit(ls, 'Concussive Trap now').level, '');
});
test('names: whole words, longest first, support tiers, string ids', async () => {
  const ls = await run(file({ skills: [{ id: gemId('Cyclone'), support_skills: [gemId('Poison II')] }] }), [
    { text: 'Contagion now Spreads Poison.' }, { text: 'Poison II Support changed.' }, { text: 'Poison III Support changed.' }, { text: 'Cyclones are bad.' }, { text: 'Cyclone’s radius changed.' }]);
  assert.deepEqual(ls.map(l => l.level), ['', 'direct', '', '', 'direct']);
});
test('buff and nerf labels', () => {
  const k = s => E.classify(hit(P.lines, s));
  for (const s of ['Fire Trap now', "Shadow Extraction's", 'Sand Disks', 'Movement Speed Penalty while channeling', 'Cyclone now deals', 'Aftershocks deal 40%']) assert.equal(k(s), 'buff', s);
  assert.equal(k('Potent Incantation'), 'change');
  assert.equal(k('MTX versions'), 'visual');
  assert.equal(k("Incinerate's movement"), 'fix');
  assert.equal(E.classify({ section: 'Skill Changes', text: 'Spark now deals 10-20 damage (previously 20-30).' }), 'nerf');
  assert.equal(E.classify({ section: 'Skill Changes', text: 'Spark now costs 20 Mana (from 10).' }), 'nerf');
});
test('bad input gives a useful message', async () => {
  const bad = async (s, re) => assert.rejects(E.readBuild(s, G), re);
  await bad('', /Paste a build code/); await bad('https://pobb.in/abc', /cannot open links/);
  await bad('{oops', /damaged/); await bad('{"a":1}', /not a Path of Exile 2/);
  await bad('not a code!!', /does not look like/); await bad(code(XML).slice(0, 200), /damaged or cut off/);
  await bad(code('<x/>'), /not a Path of Building/); await bad(code(Buffer.alloc(21e6, 32)), /too large/);
});

test('ascendancy sections apply only to that ascendancy, at any heading level', async () => {
  const L = ['Gemling Legionnaire', 'Martial Artist'].map(section => ({ section, text: 'Falling Thunder: Now has 20% more Damage.' }));
  assert.deepEqual((await run(file({ skills: [{ id: gemId('Falling Thunder') }] }), L)).map(l => l.level), ['', 'direct']);
});
test('a line is about the name before its colon', async () => {
  const ls = await run(file({ skills: [{ id: gemId('Cyclone') }] }), [{ text: 'Contagion: Can now be used with Cyclone.' }, { text: 'Cyclone: Now better than Contagion.' }]);
  assert.deepEqual(ls.map(l => l.level), ['', 'direct']);
});
test('shipped patches are complete and sorted newest first', () => {
  const all = require('../site/patches.js');
  assert(all.length >= 21);
  assert.equal(new Set(all.map(p => p.id)).size, all.length);
  assert(all.some(p => p.title.includes('Content Update 1.0.0')));
  for (const [i, p] of all.entries()) { assert(p.id && p.title && p.lines.length, p.title); if (i) assert(all[i - 1].date >= p.date); }
});
test('supports named like a stat need the tier, "Support" or a leading name', async () => {
  const ls = await run(file({ skills: [{ id: gemId('Cyclone'), support_skills: [gemId('Cooldown Recovery II'), gemId('Heft')] }] }), [
    { text: 'Quality is now 0-20% Increased Cooldown Recovery Rate.' }, { text: 'Cooldown Recovery II: Now better.' }, { text: 'Heft: Now better.' }]);
  assert.deepEqual(ls.map(l => l.level), ['', 'direct', 'direct']);
});
