(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const KIND = { buff: 'Buff', nerf: 'Nerf', fix: 'Bug fix', change: 'Changed', visual: 'Text or visual only' };
  const ORDER = ['nerf', 'change', 'buff', 'fix', 'visual'];
  // All text goes in through textContent, so nothing in a build can run as HTML.
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  const day = p => new Date(p.date).toLocaleDateString(undefined, { dateStyle: 'medium' });
  const short = p => p.title.replace(/^Content Update ([\d.]+).*$/, '$1 Full Release').replace(/ Patch Notes/, '');
  const ISSUE = 'https://github.com/HPerssn/poepatch/issues/new';
  const report = (title, body) => `${ISSUE}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
  let current = null;

  $('post').textContent = PATCHES[0].title; $('post').href = PATCHES[0].url;
  $('date').textContent = `, ${day(PATCHES[0])}`;
  for (const id of ['from', 'to']) PATCHES.forEach((p, i) => { const o = el('option', '', `${short(p)} (${day(p)})`); o.value = i; $(id).append(o); });
  // Start from the latest main patch, so a one-line hotfix does not hide it.
  $('from').value = Math.max(0, PATCHES.findIndex(p => !/hotfix/i.test(p.title)));
  const link = (text, href, cls) => { const a = el('a', cls, text); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; };
  $('source').textContent = GAME.source;

  function row(l, full) {
    const li = el('li');
    if (full) {
      const meta = el('p', 'meta');
      meta.append(el('span', `tag ${l.kind}`, KIND[l.kind]));
      if (l.many) meta.append(`${short(l.patch)} \u00b7 `);
      if (l.theme) meta.append(el('b', '', l.theme), l.hits.length ? ': ' : '');
      // A gem and a passive can share a name; list it once.
      const hits = l.hits.filter((h, i) => l.hits.findIndex(x => x.name === h.name && x.note === h.note) === i);
      hits.slice(0, 6).forEach((h, i) => { meta.append(i ? ', ' : '', l.theme ? h.name : el('b', '', h.name), h.note ? ` (${h.note})` : ''); });
      if (hits.length > 6) meta.append(` and ${hits.length - 6} more`);
      li.append(meta);
      if (l.parent != null) li.append(el('p', 'parent', l.patch.lines[l.parent].text));
    }
    li.append(el('p', '', l.text));
    if (full) li.append(link('Wrong match?', report('Wrong match', `Patch: ${l.patch.title}\nLine: ${l.text}\n\nWhy is this wrong for your build? You can add the skill, passive or item involved.\n`), 'report'));
    return li;
  }
  function group(title, sub, lines) {
    if (!lines.length) return;
    const ul = el('ul', 'lines');
    lines.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || b.patch.date.localeCompare(a.patch.date) || a.index - b.index).forEach(l => ul.append(row(l, true)));
    $('groups').append(el('h3', '', `${title} (${lines.length})`), el('p', '', sub), ul);
  }

  function render(b) {
    current = b;
    // Newest patch is first in the list, so "from" is the larger index.
    const picked = PATCHES.slice(+$('to').value, +$('from').value + 1);
    const lines = picked.flatMap(p => Engine.analyze(b, p, GAME).map(l => ({ ...l, patch: p, many: picked.length > 1 })));
    const direct = lines.filter(l => l.level === 'direct'), possible = lines.filter(l => l.level === 'possible');
    $('groups').replaceChildren();
    const real = direct.filter(l => l.kind !== 'visual').length;
    $('summary').textContent = real ? `${plural(real, 'change')} to things you use`
      : direct.length ? 'Only text or visual changes to things you use'
      : possible.length ? 'Nothing you use is named, but a few changes may matter' : 'No changes found for this build';
    const skills = b.gems.filter(g => !g.support).length;
    $('build').textContent = [picked.length > 1 ? `${picked.length} patches` : short(picked[0]), b.ascendancy || b.className, b.level && `level ${b.level}`, plural(b.passives.length, 'passive'), plural(skills, 'skill'), plural(b.gems.length - skills, 'support'), b.hasItems && plural(b.items.length, 'item')].filter(Boolean).join(', ');
    const w = [];
    if (!b.hasItems) {
      // Say which gear this patch touches, so it can be checked by eye.
      const text = lines.filter(l => /^(unique )?item changes/i.test(l.section)).map(l => l.text);
      const uniques = GAME.uniques.filter(u => text.some(t => t.includes(u)));
      const slots = ['Ring', 'Amulet'].filter(s => text.some(t => t.includes(`Modifier on ${s}s now grants`))).map(s => s.toLowerCase() + 's');
      const parts = [slots.length && `damage modifiers on ${slots.join(' and ')}`, uniques.length && (uniques.length > 15 ? `${uniques.length} uniques` : `these uniques: ${uniques.join(', ')}`)].filter(Boolean);
      w.push('This file has no gear details, so your items were not checked. A Path of Building code includes them.' + (parts.length ? ` The main item changes here are to ${parts.join(', and ')}.` : ''));
    }
    if (b.unknown.length) w.push(`Not recognised, so possibly missed: ${[...new Set(b.unknown)].slice(0, 8).join(', ')}.`);
    $('warn').textContent = w.join(' '); $('warn').hidden = !w.length;
    group('Affects your build', 'These lines name a skill, passive or item you have.', direct);
    group('May affect your build', 'These change a mechanic, ascendancy or basic attack you have access to.', possible);

    const rest = lines.filter(l => !l.level), box = $('all').lastElementChild;
    $('all').firstElementChild.textContent = `Show the other ${rest.length} lines`;
    $('all').open = false; box.replaceChildren();
    let sec, ul;
    for (const l of rest) {
      const key = (l.many ? `${short(l.patch)}: ` : '') + l.section;
      if (key !== sec) { sec = key; ul = el('ul', 'lines'); box.append(el('h3', '', sec), ul); }
      ul.append(row(l, false));
    }
    $('missing').href = report('Missing match', `Patch: ${picked.map(p => p.title).join(', ')}\nLine that should have matched:\n\nSkill, passive or item it affects:\n`);
    $('result').hidden = false; $('summary').focus({ preventScroll: true });
  }

  async function check(input) {
    $('error').hidden = true;
    try { render(await Engine.readBuild(input, GAME)); }
    catch (e) { $('result').hidden = true; $('error').textContent = e.message; $('error').hidden = false; }
  }
  async function open(f) {
    if (!f) return;
    if (f.size > 5e6) { $('result').hidden = true; $('error').textContent = 'That file is too large to be a build.'; $('error').hidden = false; return; }
    $('code').value = ''; check(await f.text());
  }
 // Keep the range valid, and update a result that is already showing.
  function range(e) {
    if (+$('from').value < +$('to').value) $(e.target.id === 'from' ? 'to' : 'from').value = e.target.value;
    if (current && !$('result').hidden) render(current);
  }
  $('from').addEventListener('change', range); $('to').addEventListener('change', range);
  $('check').addEventListener('click', () => check($('code').value));
  $('file').addEventListener('change', e => { open(e.target.files[0]); e.target.value = ''; });
  addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drag'); });
  addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drag'); });
  addEventListener('drop', e => {
    document.body.classList.remove('drag');
    if (e.dataTransfer.files.length) { e.preventDefault(); open(e.dataTransfer.files[0]); }
  });
})();
