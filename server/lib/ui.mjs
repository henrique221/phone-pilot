// Turns a `uiautomator dump` into the numbered list the snapshot tool returns.
// Pure: no adb here, so the tests feed it saved dumps.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

export function parseBounds(b) {
  const m = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(b || '');
  if (!m) return null;
  const [x1, y1, x2, y2] = m.slice(1).map(Number);
  return { x1, y1, x2, y2 };
}

export function parseDump(xml) {
  const nodes = [];
  const stack = [];
  const tag = /<node\b([^>]*?)(\/?)>|<\/node>/g;
  let m;
  while ((m = tag.exec(xml))) {
    if (m[0] === '</node>') {
      stack.pop();
      continue;
    }
    const a = {};
    for (const attr of m[1].matchAll(/([\w:-]+)="([^"]*)"/g)) a[attr[1]] = decodeEntities(attr[2]);
    const node = {
      index: nodes.length,
      parent: stack.length ? stack[stack.length - 1] : -1,
      children: [],
      text: a.text || '',
      desc: a['content-desc'] || '',
      hint: a.hint || '',
      id: a['resource-id'] || '',
      cls: a.class || '',
      pkg: a.package || '',
      clickable: a.clickable === 'true',
      longClickable: a['long-clickable'] === 'true',
      scrollable: a.scrollable === 'true',
      checkable: a.checkable === 'true',
      checked: a.checked === 'true',
      focused: a.focused === 'true',
      enabled: a.enabled !== 'false',
      selected: a.selected === 'true',
      password: a.password === 'true',
      bounds: parseBounds(a.bounds),
    };
    if (node.parent >= 0) nodes[node.parent].children.push(node.index);
    nodes.push(node);
    if (m[2] !== '/') stack.push(node.index);
  }
  return nodes;
}

export const shortClass = (cls) => cls.split('.').pop() || cls;

export function shortId(id) {
  const i = id.indexOf(':id/');
  return i >= 0 ? id.slice(i + 4) : id;
}

export const isEditable = (n) => /EditText|AutoCompleteTextView|SearchView/.test(n.cls);

export const isInteractive = (n) => n.clickable || n.longClickable || n.scrollable || n.checkable || isEditable(n);

const ownLabel = (n) => n.text || n.desc || n.hint || '';

export function clip(s, max) {
  const flat = s.replace(/\s*\n\s*/g, ' ⏎ ');
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

export function innerText(nodes, index, limit = 3) {
  const out = [];
  const walk = (i) => {
    for (const c of nodes[i].children) {
      if (out.length >= limit) return;
      const t = ownLabel(nodes[c]);
      if (t) out.push(t);
      walk(c);
    }
  };
  walk(index);
  return out;
}

export function label(nodes, n) {
  const own = ownLabel(n);
  if (own || !isInteractive(n)) return own;
  return innerText(nodes, n.index).join(' · ');
}

const visible = (b, screen) =>
  b && b.x2 > b.x1 && b.y2 > b.y1 && (!screen || (b.x2 > 0 && b.y2 > 0 && b.x1 < screen.w && b.y1 < screen.h));

export function center(b) {
  return { x: Math.round((b.x1 + b.x2) / 2), y: Math.round((b.y1 + b.y2) / 2) };
}

// Listed nodes: everything a person could act on, plus every node that shows text.
// A text node whose words are already the label of the clickable item around it is left out.
export function selectNodes(nodes, { interactiveOnly = false, screen } = {}) {
  const shownBy = new Set();
  const out = [];
  for (const n of nodes) {
    if (!visible(n.bounds, screen)) continue;
    const interactive = isInteractive(n);
    if (interactiveOnly ? !interactive : !interactive && !ownLabel(n)) continue;
    if (!interactive && hasListedAncestorShowing(nodes, n, shownBy)) continue;
    out.push(n);
    if (interactive && !ownLabel(n)) {
      for (const t of innerText(nodes, n.index)) shownBy.add(`${n.index}:${t}`);
    }
  }
  return out;
}

function hasListedAncestorShowing(nodes, n, shownBy) {
  const t = ownLabel(n);
  for (let p = n.parent; p >= 0; p = nodes[p].parent) {
    if (shownBy.has(`${p}:${t}`)) return true;
  }
  return false;
}

export function formatLine(ref, n, nodes, depth = 0) {
  const parts = [`[${ref}]`, shortClass(n.cls)];
  const text = label(nodes, n);
  if (text) parts.push(JSON.stringify(clip(text, 140)));
  if (n.desc && n.text && n.desc !== n.text) parts.push(`desc=${JSON.stringify(clip(n.desc, 80))}`);
  if (n.id) parts.push(`id=${shortId(n.id)}`);
  const flags = [];
  if (n.clickable || n.longClickable) flags.push('tap');
  if (n.scrollable) flags.push('scroll');
  if (isEditable(n)) flags.push('edit');
  if (n.checkable) flags.push(n.checked ? 'checked' : 'unchecked');
  if (n.selected) flags.push('selected');
  if (n.focused) flags.push('focused');
  if (!n.enabled) flags.push('disabled');
  if (n.password) flags.push('password');
  if (flags.length) parts.push(`(${flags.join(', ')})`);
  const c = center(n.bounds);
  parts.push(`@${c.x},${c.y}`);
  return '  '.repeat(Math.min(depth, 6)) + parts.join(' ');
}

// Depth counts only listed ancestors, so the indentation shows grouping without empty layouts.
export function render(nodes, listed) {
  const listedSet = new Set(listed.map((n) => n.index));
  return listed.map((n, i) => {
    let depth = 0;
    for (let p = n.parent; p >= 0; p = nodes[p].parent) if (listedSet.has(p)) depth += 1;
    return formatLine(i + 1, n, nodes, depth);
  });
}

export function matches(nodes, n, query) {
  const q = query.toLowerCase();
  return [label(nodes, n), n.desc, n.id].some((s) => s && s.toLowerCase().includes(q));
}
