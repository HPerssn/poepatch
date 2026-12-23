(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const KIND = { buff: 'Buff', nerf: 'Nerf', fix: 'Bug fix', change: 'Changed', visual: 'Text or visual only' };
  const ORDER = ['nerf', 'change', 'buff', 'fix', 'visual'];
  // All text goes in through textContent, so nothing in a build can run as HTML.
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  $('post').textContent = PATCH.title; $('post').href = PATCH.url;
  $('date').textContent = ` from ${new Date(PATCH.date).toLocaleDateString(undefined, { dateStyle: 'long' })}`;
  $('source').textContent = GAME.source;

  function row(l, full) {
    const li = el('li');
    if (full) {
      const meta = el('p', 'meta');
      meta.append(el('span', `tag ${l.kind}`, KIND[l.kind]));
      if (l.theme) meta.append(el('b', '', l.theme), l.hits.length ? ': ' : '');
      // A gem and a passive can share a name; list it once.
      const hits = l.hits.filter((h, i) => l.hits.findIndex(x => x.name === h.name && x.note === h.note) === i);
      hits.slice(0, 6).forEach((h, i) => { meta.append(i ? ', ' : '', l.theme ? h.name : el('b', '', h.name), h.note ? ` (${h.note})` : ''); });
      if (hits.length > 6) meta.append(` and ${hits.length - 6} more`);
      li.append(meta);
      if (l.parent != null) li.append(el('p', 'parent', PATCH.lines[l.parent].text));
    }
    li.append(el('p', '', l.text));
    return li;
  }
  function group(title, sub, lines) {
    if (!lines.length) return;
    const ul = el('ul', 'lines');
    lines.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.index - b.index).forEach(l => ul.append(row(l, true)));
    $('groups').append(el('h3', '', `${title} (${lines.length})`), el('p', '', sub), ul);
  }

  function render(b) {
    const lines = Engine.analyze(b, PATCH, GAME);
    const direct = lines.filter(l => l.level === 'direct'), possible = lines.filter(l => l.level === 'possible');
    $('groups').replaceChildren();
    const real = direct.filter(l => l.kind !== 'visual').length;
    $('summary').textContent = real ? `${plural(real, 'change')} to things you use`
      : direct.length ? 'Only text or visual changes to things you use'
      : possible.length ? 'Nothing you use is named, but a few changes may matter' : 'No changes found for this build';
    const skills = b.gems.filter(g => !g.support).length;
    $('build').textContent = [b.ascendancy || b.className, b.level && `level ${b.level}`, plural(b.passives.length, 'passive'), plural(skills, 'skill'), plural(b.gems.length - skills, 'support'), b.hasItems && plural(b.items.length, 'item')].filter(Boolean).join(', ');
    const w = [];
    if (!b.hasItems) {
      // Say which gear this patch touches, so it can be checked by eye.
      const text = PATCH.lines.filter(l => /^(unique )?item changes/i.test(l.section)).map(l => l.text);
      const uniques = GAME.uniques.filter(u => text.some(t => t.includes(u)));
      const slots = ['Ring', 'Amulet'].filter(s => text.some(t => t.includes(`Modifier on ${s}s now grants`))).map(s => s.toLowerCase() + 's');
      const parts = [slots.length && `damage modifiers on ${slots.join(' and ')}`, uniques.length && `these uniques: ${uniques.join(', ')}`].filter(Boolean);
      w.push('This file has no gear details, so your items were not checked. A Path of Building code includes them.' + (parts.length ? ` The main item changes in this patch are to ${parts.join(', and ')}.` : ''));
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
      if (l.section !== sec) { sec = l.section; ul = el('ul', 'lines'); box.append(el('h3', '', sec), ul); }
      ul.append(row(l, false));
    }
    $('result').hidden = false; $('summary').focus();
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
  $('check').addEventListener('click', () => check($('code').value));
  $('file').addEventListener('change', e => { open(e.target.files[0]); e.target.value = ''; });
  addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drag'); });
  addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drag'); });
  addEventListener('drop', e => {
    document.body.classList.remove('drag');
    if (e.dataTransfer.files.length) { e.preventDefault(); open(e.dataTransfer.files[0]); }
  });
})();
