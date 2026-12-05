'use strict';

/* =========================================================
   Desktop — a Windows-style desktop for ChromeOS (New Tab page)
   ========================================================= */

const CELL_W = 92, CELL_H = 104, MARGIN = 6;
const isExt = typeof chrome !== 'undefined' && !!(chrome.runtime && chrome.runtime.id);
const hasManagement = isExt && !!(chrome.management && chrome.management.getAll);

const desk = document.getElementById('desktop');
const menuRoot = document.getElementById('menus');
const windowsRoot = document.getElementById('windows');
const emptyHint = document.getElementById('empty-hint');

let items = [];               // {id, type: 'url'|'file'|'folder'|'app', name, col, row, url?, appId?, icon?}
const selected = new Set();
let lastMenuPoint = { x: 0, y: 0 };

/* ---------------- storage ---------------- */
const store = {
  async get(key, fallback) {
    if (isExt) { const r = await chrome.storage.local.get(key); return r[key] ?? fallback; }
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  },
  async set(key, value) {
    if (isExt) return chrome.storage.local.set({ [key]: value });
    localStorage.setItem(key, JSON.stringify(value));
  },
};
const save = () => store.set('items', items);

// File/folder handles and the wallpaper blob can't go in chrome.storage, so they live in IndexedDB.
const dbReady = new Promise((resolve, reject) => {
  const req = indexedDB.open('desktop', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('blobs');
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
async function idb(mode, fn) {
  const db = await dbReady;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('blobs', mode);
    const req = fn(tx.objectStore('blobs'));
    tx.oncomplete = () => resolve(req && req.result);
    tx.onerror = () => reject(tx.error);
  });
}
const idbPut = (key, val) => idb('readwrite', s => s.put(val, key));
const idbGet = key => idb('readonly', s => s.get(key));
const idbDel = key => idb('readwrite', s => s.delete(key));

/* ---------------- small helpers ---------------- */
const byId = id => items.find(i => i.id === id);
const iconEl = id => desk.querySelector(`.icon[data-id="${CSS.escape(id)}"]`);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const isAbort = err => err && err.name === 'AbortError';

function svg(str) {
  const t = document.createElement('template');
  t.innerHTML = str.trim();
  return t.content.firstElementChild;
}

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

/* ---------------- grid ---------------- */
function gridSize() {
  return {
    cols: Math.max(1, Math.floor((innerWidth - MARGIN * 2) / CELL_W)),
    rows: Math.max(1, Math.floor((innerHeight - MARGIN * 2) / CELL_H)),
  };
}
const key = (c, r) => c + ',' + r;
function occupied(except = new Set()) {
  const s = new Set();
  for (const it of items) if (!except.has(it.id)) s.add(key(it.col, it.row));
  return s;
}
// Nearest free cell to `near`, or (like Windows) the first free cell going down each column.
function findCell(occ, near) {
  const { cols, rows } = gridSize();
  let best = null, bestD = Infinity;
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      if (occ.has(key(c, r))) continue;
      if (!near) return { col: c, row: r };
      const d = (c - near.col) ** 2 + (r - near.row) ** 2;
      if (d < bestD) { bestD = d; best = { col: c, row: r }; }
    }
  }
  return best;
}
function cellAt(x, y) {
  const { cols, rows } = gridSize();
  return {
    col: clamp(Math.floor((x - MARGIN) / CELL_W), 0, cols - 1),
    row: clamp(Math.floor((y - MARGIN) / CELL_H), 0, rows - 1),
  };
}
function addItem(data, near) {
  const cell = findCell(occupied(), near) || { col: gridSize().cols, row: 0 };
  const item = { id: crypto.randomUUID(), ...data, ...cell };
  items.push(item);
  return item;
}

/* ---------------- glyphs ---------------- */
const FOLDER_SVG = `<svg viewBox="0 0 48 48"><path d="M4 12a3 3 0 0 1 3-3h11l4 4h19a3 3 0 0 1 3 3v3H4z" fill="#e0a526"/><path d="M4 17h40v20a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z" fill="#ffc83d"/><path d="M4 17h40v2H4z" fill="#ffd970"/></svg>`;
const SHORTCUT_SVG = `<svg class="shortcut" viewBox="0 0 16 16"><rect x=".5" y=".5" width="15" height="15" rx="2" fill="#fff" stroke="#9a9a9a"/><path d="M4.5 11.5c0-3.2 2-5.2 5-5.2h.8V4.3l3.2 3.2-3.2 3.2V8.6h-.8c-2.1 0-3.6 1-5 2.9z" fill="#0067c0"/></svg>`;

const EXT_COLORS = [
  [['pdf'], '#d13438'],
  [['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'heic', 'avif'], '#0f7b0f'],
  [['doc', 'docx', 'odt', 'rtf', 'gdoc'], '#185abd'],
  [['xls', 'xlsx', 'csv', 'ods', 'gsheet'], '#107c41'],
  [['ppt', 'pptx', 'odp', 'gslides'], '#c43e1c'],
  [['mp3', 'wav', 'm4a', 'ogg', 'flac', 'aac'], '#8764b8'],
  [['mp4', 'mov', 'webm', 'mkv', 'avi'], '#b4009e'],
  [['zip', 'rar', '7z', 'tar', 'gz'], '#a0730e'],
  [['js', 'ts', 'py', 'html', 'css', 'json', 'java', 'c', 'cpp', 'sh'], '#3b3b9e'],
  [['txt', 'md', 'log'], '#5c5c5c'],
];
function fileGlyph(name) {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  const color = (EXT_COLORS.find(([exts]) => exts.includes(ext)) || [0, '#6b6b6b'])[1];
  const el = svg(`<svg viewBox="0 0 48 48">
    <path d="M10 4h20l10 10v30H10z" fill="#fff" stroke="#bdbdbd"/>
    <path d="M30 4v10h10" fill="#ececec" stroke="#bdbdbd" stroke-linejoin="round"/>
    ${ext ? `<rect x="5" y="26" width="32" height="13" rx="2" fill="${color}"/>
    <text x="21" y="35.6" text-anchor="middle" font-size="8.5" font-weight="700" fill="#fff" font-family="Segoe UI, Roboto, sans-serif"></text>` : ''}
  </svg>`);
  const text = el.querySelector('text');
  if (text) text.textContent = ext.slice(0, 4).toUpperCase();
  return el;
}
function letterTile(name) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  const d = document.createElement('div');
  d.className = 'tile';
  d.style.background = `hsl(${h} 55% 45%)`;
  d.textContent = (name.trim()[0] || '?').toUpperCase();
  return d;
}
function faviconUrl(pageUrl) {
  if (!isExt) {
    // As a website there's no Chrome icon cache, so ask Google's icon service (sends only the site's domain).
    try { return `https://www.google.com/s2/favicons?sz=64&domain=${encodeURIComponent(new URL(pageUrl).hostname)}`; }
    catch { return null; }
  }
  const u = new URL(chrome.runtime.getURL('/_favicon/'));
  u.searchParams.set('pageUrl', pageUrl);
  u.searchParams.set('size', '64');
  return u.href;
}
function imageOr(src, name, wrapClass) {
  if (!src) return letterTile(name);
  const img = document.createElement('img');
  img.src = src;
  img.alt = '';
  img.draggable = false;
  img.onerror = () => (wrap || img).replaceWith(letterTile(name));
  let wrap = null;
  if (wrapClass) { wrap = document.createElement('div'); wrap.className = wrapClass; wrap.append(img); return wrap; }
  return img;
}
function glyphFor(it) {
  switch (it.type) {
    case 'folder': return svg(FOLDER_SVG);
    case 'file': return fileGlyph(it.name);
    case 'url': return imageOr(faviconUrl(it.url), it.name, 'tile fav');
    case 'app': return imageOr(it.icon, it.name);
  }
  return letterTile(it.name);
}

/* ---------------- render ---------------- */
function render() {
  desk.querySelectorAll('.icon').forEach(n => n.remove());
  for (const it of items) desk.append(makeIcon(it));
  emptyHint.hidden = items.length > 0;
}
function makeIcon(it) {
  const el = document.createElement('div');
  el.className = 'icon' + (selected.has(it.id) ? ' selected' : '');
  el.dataset.id = it.id;
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.style.left = MARGIN + it.col * CELL_W + 'px';
  el.style.top = MARGIN + it.row * CELL_H + 'px';
  el.title = it.type === 'url' ? `${it.name}\n${it.url}` : it.name;

  const g = document.createElement('div');
  g.className = 'glyph';
  g.append(glyphFor(it));
  if (it.type === 'url') g.append(svg(SHORTCUT_SVG));

  const label = document.createElement('div');
  label.className = 'label';
  label.textContent = it.name;

  el.append(g, label);
  return el;
}
function refreshSelection() {
  desk.querySelectorAll('.icon').forEach(el => el.classList.toggle('selected', selected.has(el.dataset.id)));
}

/* ---------------- opening things ---------------- */
// From the desktop window, open pages in a normal Chrome window rather than inside the desktop.
function openUrl(url) {
  if (isExt && chrome.tabs) chrome.tabs.create({ url });
  else window.open(url, '_blank');
}
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => toast('Full screen isn’t available here.'));
}
async function ensurePermission(handle) {
  const opts = { mode: 'read' };
  if ((await handle.queryPermission(opts)) === 'granted') return true;
  return (await handle.requestPermission(opts)) === 'granted';
}
async function openFileHandle(handle) {
  if (!(await ensurePermission(handle))) return toast('Permission to open the file was denied.');
  const file = await handle.getFile();
  const url = URL.createObjectURL(file);
  openUrl(url);
  setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
}
async function openItem(it) {
  try {
    if (it.type === 'url') return void openUrl(it.url);
    if (it.type === 'app') {
      if (hasManagement) {
        chrome.management.launchApp(it.appId, () => {
          if (chrome.runtime.lastError) {
            if (it.url) openUrl(it.url);
            else toast(`Couldn't open ${it.name}. Is it still installed?`);
          }
        });
      } else if (it.url) openUrl(it.url);
      return;
    }
    const handle = await idbGet(it.id);
    if (!handle) return toast(`"${it.name}" can't be found anymore. Remove it and add it again.`);
    if (it.type === 'file') await openFileHandle(handle);
    else if (it.type === 'folder') openExplorer(handle);
  } catch (err) {
    if (err && err.name === 'NotFoundError') toast(`"${it.name}" was moved or deleted.`);
    else { console.error(err); toast(`Couldn't open "${it.name}".`); }
  }
}

/* ---------------- Add Object actions ---------------- */
async function addHandles(handles, near) {
  for (const h of handles) {
    const it = addItem({ type: h.kind === 'directory' ? 'folder' : 'file', name: h.name }, near);
    await idbPut(it.id, h);
    selected.add(it.id);
  }
  await save();
  render();
}
function nearFromMenu() { return cellAt(lastMenuPoint.x, lastMenuPoint.y); }

async function addFiles() {
  if (!window.showOpenFilePicker) return toast('This browser can’t pick files.');
  try {
    const near = nearFromMenu();
    const handles = await showOpenFilePicker({ multiple: true });
    selected.clear();
    await addHandles(handles, near);
  } catch (err) { if (!isAbort(err)) { console.error(err); toast('Couldn’t add that file.'); } }
}
async function addFolder() {
  if (!window.showDirectoryPicker) return toast('This browser can’t pick folders.');
  try {
    const near = nearFromMenu();
    const handle = await showDirectoryPicker();
    selected.clear();
    await addHandles([handle], near);
  } catch (err) { if (!isAbort(err)) { console.error(err); toast('Couldn’t add that folder.'); } }
}

function normalizeUrl(raw) {
  let s = raw.trim();
  if (!s) return null;
  if (!/^[a-z][\w+.-]*:/i.test(s)) s = 'https://' + s;
  try { return new URL(s).href; } catch { return null; }
}
function siteName(url) {
  const host = new URL(url).hostname.replace(/^www\./, '');
  const base = host.split('.')[0] || host;
  return base.charAt(0).toUpperCase() + base.slice(1);
}
function addUrlDialog() {
  const near = nearFromMenu();
  const dlg = document.getElementById('dlg-url');
  const form = dlg.querySelector('form');
  form.reset();
  dlg.returnValue = '';
  dlg.showModal();
  dlg.onclose = async () => {
    if (dlg.returnValue !== 'ok') return;
    const url = normalizeUrl(form.url.value);
    if (!url) return toast('That doesn’t look like a web address.');
    selected.clear();
    const it = addItem({ type: 'url', url, name: form.name.value.trim() || siteName(url) }, near);
    selected.add(it.id);
    await save();
    render();
  };
}

function addAppDialog() {
  const near = nearFromMenu();
  const dlg = document.getElementById('dlg-apps');
  const list = document.getElementById('app-list');
  const filter = document.getElementById('app-filter');
  filter.value = '';
  list.replaceChildren();
  dlg.showModal();

  chrome.management.getAll(all => {
    const apps = all.filter(e => e.isApp && e.enabled).sort((a, b) => a.name.localeCompare(b.name));
    const draw = () => {
      const q = filter.value.trim().toLowerCase();
      list.replaceChildren();
      const shown = apps.filter(a => a.name.toLowerCase().includes(q));
      if (!shown.length) {
        const p = document.createElement('div');
        p.className = 'none';
        p.textContent = apps.length
          ? 'No apps match your search.'
          : 'No Chrome apps were found. For web apps like YouTube or Docs, use “Website or web app” instead.';
        list.append(p);
        return;
      }
      for (const a of shown) {
        const icon = (a.icons || []).slice().sort((x, y) => y.size - x.size)[0];
        const b = document.createElement('button');
        b.type = 'button';
        b.title = a.name;
        const span = document.createElement('span');
        span.textContent = a.name;
        b.append(imageOr(icon && icon.url, a.name), span);
        b.onclick = async () => {
          dlg.close();
          selected.clear();
          const it = addItem({ type: 'app', appId: a.id, name: a.name, icon: icon && icon.url, url: a.appLaunchUrl || null }, near);
          selected.add(it.id);
          await save();
          render();
        };
        list.append(b);
      }
    };
    filter.oninput = draw;
    draw();
  });
}

/* ---------------- other desktop actions ---------------- */
async function removeItems(ids) {
  items = items.filter(i => !ids.includes(i.id));
  for (const id of ids) { selected.delete(id); idbDel(id); }
  await save();
  render();
}
async function sortByName() {
  const { rows } = gridSize();
  const order = { folder: 0, app: 1, url: 2, file: 3 };
  items.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  items.sort((a, b) => order[a.type] - order[b.type]);
  items.forEach((it, i) => { it.col = Math.floor(i / rows); it.row = i % rows; });
  await save();
  render();
}
function renameItem(id) {
  const el = iconEl(id), it = byId(id);
  if (!el || !it) return;
  const label = el.querySelector('.label');
  const ta = document.createElement('textarea');
  ta.className = 'rename';
  ta.rows = 2;
  ta.value = it.name;
  label.replaceWith(ta);
  ta.focus();
  const dot = it.type === 'file' ? it.name.lastIndexOf('.') : -1;
  ta.setSelectionRange(0, dot > 0 ? dot : it.name.length);

  let done = false;
  const finish = async commit => {
    if (done) return;
    done = true;
    if (commit) {
      const v = ta.value.replace(/\s+/g, ' ').trim();
      if (v) it.name = v;
      await save();
    }
    render();
    const n = iconEl(id);
    if (n) n.focus();
  };
  ta.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') finish(false);
  });
  ta.addEventListener('blur', () => finish(true));
  for (const t of ['pointerdown', 'dblclick', 'contextmenu']) ta.addEventListener(t, e => e.stopPropagation());
}

async function changeWallpaper() {
  try {
    const [h] = await showOpenFilePicker({
      types: [{ description: 'Images', accept: { 'image/*': ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.avif'] } }],
    });
    const file = await h.getFile();
    await idbPut('__wallpaper', file);
    applyWallpaper(file);
  } catch (err) { if (!isAbort(err)) toast('Couldn’t use that picture.'); }
}
let wallpaperUrl = null;
function applyWallpaper(blob) {
  if (wallpaperUrl) URL.revokeObjectURL(wallpaperUrl);
  wallpaperUrl = blob ? URL.createObjectURL(blob) : null;
  document.body.style.background = blob ? `#000 url("${wallpaperUrl}") center / cover no-repeat` : '';
}
async function resetWallpaper() { await idbDel('__wallpaper'); applyWallpaper(null); }

/* ---------------- context menus ---------------- */
const I = p => `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const ICONS = {
  add: I('<path d="M8 3v10M3 8h10"/>'),
  globe: I('<circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c2.2 2 2.2 10 0 12M8 2c-2.2 2-2.2 10 0 12"/>'),
  file: I('<path d="M4 1.5h5l3 3v10H4z"/><path d="M9 1.5v3h3"/>'),
  folder: I('<path d="M1.5 4v8.5h13V5.5H7.5L6 4z"/>'),
  apps: I('<rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/>'),
  sort: I('<path d="M4 3v10M2 11l2 2 2-2M9 4h5M9 8h4M9 12h3"/>'),
  refresh: I('<path d="M13 8a5 5 0 1 1-1.5-3.5M13 2.5v3h-3"/>'),
  image: I('<rect x="2" y="3" width="12" height="10" rx="1"/><circle cx="6" cy="6.5" r="1.2"/><path d="M2.5 12l4-4 3 3 2-2 2.5 2.5"/>'),
  open: I('<path d="M9 2h5v5M14 2L7 9M12 9.5V14H2V4h4.5"/>'),
  rename: I('<path d="M10.5 2.5l3 3-8 8H2.5v-3z"/>'),
  trash: I('<path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4"/>'),
  select: I('<rect x="2" y="2" width="12" height="12" rx="1" stroke-dasharray="2 2"/>'),
};

function closeMenus(fromLevel = 0) {
  menuRoot.querySelectorAll('.menu').forEach(m => { if (+m.dataset.level >= fromLevel) m.remove(); });
  menuRoot.querySelectorAll('.menu-item.open').forEach(r => {
    if (+r.closest('.menu').dataset.level >= fromLevel - 1) r.classList.remove('open');
  });
}
function placeMenu(m, x, y, altRight) {
  m.style.left = x + 'px';
  m.style.top = y + 'px';
  const r = m.getBoundingClientRect();
  if (r.right > innerWidth - 4) {
    let left = altRight !== undefined ? altRight - r.width : innerWidth - r.width - 4;
    if (left < 4) left = Math.max(4, innerWidth - r.width - 4);
    m.style.left = left + 'px';
  }
  if (r.bottom > innerHeight - 4) m.style.top = Math.max(4, innerHeight - r.height - 4) + 'px';
}
function buildMenu(entries, level) {
  const m = document.createElement('div');
  m.className = 'menu';
  m.dataset.level = level;
  m.setAttribute('role', 'menu');
  for (const en of entries) {
    if (!en || en.hidden) continue;
    if (en === '-') { const s = document.createElement('div'); s.className = 'menu-sep'; m.append(s); continue; }
    const row = document.createElement('div');
    row.className = 'menu-item' + (en.disabled ? ' disabled' : '');
    row.setAttribute('role', 'menuitem');
    row.innerHTML = `<span class="mi-icon">${en.icon ? ICONS[en.icon] : ''}</span><span class="mi-label"></span><span class="mi-hint"></span>`;
    row.querySelector('.mi-label').textContent = en.label;
    row.querySelector('.mi-hint').textContent = en.submenu ? '›' : (en.hint || '');
    if (en.submenu) {
      const openSub = () => {
        if (row.classList.contains('open')) return;
        closeMenus(level + 1);
        row.classList.add('open');
        const sub = buildMenu(en.submenu, level + 1);
        menuRoot.append(sub);
        const r = row.getBoundingClientRect();
        placeMenu(sub, r.right - 2, r.top - 5, r.left + 2);
      };
      row.addEventListener('pointerenter', openSub);
      row.addEventListener('click', openSub);
    } else {
      row.addEventListener('pointerenter', () => closeMenus(level + 1));
      row.addEventListener('click', () => { closeMenus(); en.action(); });
    }
    m.append(row);
  }
  return m;
}
function showMenu(x, y, entries) {
  closeMenus();
  lastMenuPoint = { x, y };
  const m = buildMenu(entries, 0);
  menuRoot.append(m);
  placeMenu(m, x, y);
}

function desktopMenu() {
  return [
    { label: 'Add Object', icon: 'add', submenu: [
      { label: 'App…', icon: 'apps', action: addAppDialog, hidden: !hasManagement },
      { label: 'Website or web app…', icon: 'globe', action: addUrlDialog },
      { label: 'File…', icon: 'file', action: addFiles },
      { label: 'Folder…', icon: 'folder', action: addFolder },
    ] },
    '-',
    { label: 'Sort by name', icon: 'sort', action: sortByName, disabled: !items.length },
    { label: 'Select all', icon: 'select', hint: 'Ctrl+A', action: selectAll, disabled: !items.length },
    { label: 'Refresh', icon: 'refresh', action: () => location.reload() },
    { label: document.fullscreenElement ? 'Exit full screen' : 'Full screen', icon: 'select', hint: 'F11', action: toggleFullscreen },
    '-',
    { label: 'Personalize', icon: 'image', submenu: [
      { label: 'Change wallpaper…', icon: 'image', action: changeWallpaper },
      { label: 'Reset wallpaper', icon: 'refresh', action: resetWallpaper },
    ] },
  ];
}
function iconMenu() {
  const ids = [...selected];
  const one = ids.length === 1;
  return [
    { label: one ? 'Open' : `Open ${ids.length} items`, icon: 'open', hint: 'Enter', action: () => ids.forEach(id => openItem(byId(id))) },
    '-',
    { label: 'Rename', icon: 'rename', hint: 'F2', action: () => renameItem(ids[0]), disabled: !one },
    { label: 'Remove from desktop', icon: 'trash', hint: 'Del', action: () => removeItems(ids) },
  ];
}
function selectAll() { items.forEach(i => selected.add(i.id)); refreshSelection(); }

/* ---------------- pointer: select, drag, marquee ---------------- */
let drag = null;

desk.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  closeMenus();
  const el = e.target.closest('.icon');
  const ctrl = e.ctrlKey || e.metaKey;
  desk.setPointerCapture(e.pointerId);

  if (el) {
    const id = el.dataset.id;
    if (ctrl) selected.has(id) ? selected.delete(id) : selected.add(id);
    else if (!selected.has(id)) { selected.clear(); selected.add(id); }
    refreshSelection();
    drag = {
      kind: 'icons', id, ctrl, x0: e.clientX, y0: e.clientY, moved: false,
      els: [...selected].map(sid => iconEl(sid)).filter(Boolean),
    };
  } else {
    if (!ctrl) selected.clear();
    refreshSelection();
    const box = document.createElement('div');
    box.className = 'marquee';
    drag = { kind: 'marquee', x0: e.clientX, y0: e.clientY, base: new Set(selected), box, moved: false };
  }
});

desk.addEventListener('pointermove', e => {
  if (!drag) return;
  const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
  if (!drag.moved && Math.hypot(dx, dy) < 5) return;
  drag.moved = true;

  if (drag.kind === 'icons') {
    for (const el of drag.els) { el.classList.add('dragging'); el.style.transform = `translate(${dx}px, ${dy}px)`; }
  } else {
    if (!drag.box.isConnected) document.body.append(drag.box);
    const l = Math.min(e.clientX, drag.x0), t = Math.min(e.clientY, drag.y0);
    const w = Math.abs(dx), h = Math.abs(dy);
    Object.assign(drag.box.style, { left: l + 'px', top: t + 'px', width: w + 'px', height: h + 'px' });
    selected.clear();
    drag.base.forEach(id => selected.add(id));
    desk.querySelectorAll('.icon').forEach(el => {
      const r = el.getBoundingClientRect();
      if (r.right > l && r.left < l + w && r.bottom > t && r.top < t + h) selected.add(el.dataset.id);
    });
    refreshSelection();
  }
});

async function endDrag(e) {
  if (!drag) return;
  const d = drag;
  drag = null;
  if (d.kind === 'marquee') { d.box.remove(); return; }

  if (!d.moved) {
    // Plain click on one icon of a multi-selection selects just that icon.
    if (!d.ctrl && selected.size > 1) { selected.clear(); selected.add(d.id); refreshSelection(); }
    return;
  }
  const dc = Math.round((e.clientX - d.x0) / CELL_W);
  const dr = Math.round((e.clientY - d.y0) / CELL_H);
  const { cols, rows } = gridSize();
  const moving = d.els.map(el => byId(el.dataset.id)).filter(Boolean);
  const occ = occupied(new Set(moving.map(m => m.id)));
  for (const it of moving) {
    let target = { col: clamp(it.col + dc, 0, cols - 1), row: clamp(it.row + dr, 0, rows - 1) };
    if (occ.has(key(target.col, target.row))) target = findCell(occ, target) || { col: it.col, row: it.row };
    it.col = target.col;
    it.row = target.row;
    occ.add(key(it.col, it.row));
  }
  await save();
  render();
}
desk.addEventListener('pointerup', endDrag);
desk.addEventListener('pointercancel', endDrag);

desk.addEventListener('dblclick', e => {
  const el = e.target.closest('.icon');
  if (el) openItem(byId(el.dataset.id));
});

desk.addEventListener('contextmenu', e => {
  e.preventDefault();
  const el = e.target.closest('.icon');
  if (el) {
    if (!selected.has(el.dataset.id)) { selected.clear(); selected.add(el.dataset.id); refreshSelection(); }
    showMenu(e.clientX, e.clientY, iconMenu());
  } else {
    showMenu(e.clientX, e.clientY, desktopMenu());
  }
});
document.addEventListener('contextmenu', e => { if (!e.target.closest('input, textarea')) e.preventDefault(); });
document.addEventListener('pointerdown', e => { if (!e.target.closest('.menu')) closeMenus(); }, true);
window.addEventListener('blur', () => closeMenus());
window.addEventListener('resize', () => { closeMenus(); render(); });

/* ---------------- drag & drop from the Files app or a browser tab ---------------- */
desk.addEventListener('dragover', e => {
  const t = e.dataTransfer.types;
  if (t.includes('Files') || t.includes('text/uri-list')) { e.preventDefault(); e.dataTransfer.dropEffect = 'link'; }
});
desk.addEventListener('drop', async e => {
  e.preventDefault();
  const near = cellAt(e.clientX, e.clientY);
  const dt = e.dataTransfer;
  // getAsFileSystemHandle must be called synchronously, before any await.
  const pending = [...dt.items].filter(i => i.kind === 'file' && i.getAsFileSystemHandle).map(i => i.getAsFileSystemHandle());
  selected.clear();
  if (pending.length) {
    const handles = (await Promise.all(pending)).filter(Boolean);
    return addHandles(handles, near);
  }
  const uri = (dt.getData('text/uri-list') || '').split('\n').find(l => l && !l.startsWith('#'));
  const url = uri && normalizeUrl(uri);
  if (url) {
    const it = addItem({ type: 'url', url, name: siteName(url) }, near);
    selected.add(it.id);
    await save();
    render();
  }
});

/* ---------------- keyboard ---------------- */
document.addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]') || e.target.closest('input, textarea, .window')) return;
  const ids = [...selected];
  if (e.key === 'Escape') { closeMenus(); selected.clear(); refreshSelection(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); selectAll(); }
  else if (!ids.length) return;
  else if (e.key === 'Delete' || (e.key === 'Backspace' && e.altKey)) removeItems(ids);
  else if (e.key === 'F2' && ids.length === 1) { e.preventDefault(); renameItem(ids[0]); }
  else if (e.key === 'Enter') ids.forEach(id => openItem(byId(id)));
});

/* ---------------- folder windows (mini File Explorer) ---------------- */
let zTop = 20;
async function openExplorer(rootHandle) {
  if (!(await ensurePermission(rootHandle))) return toast('Permission to open the folder was denied.');

  const win = document.getElementById('tpl-window').content.firstElementChild.cloneNode(true);
  const stack = [rootHandle];
  const list = win.querySelector('.list');
  const back = win.querySelector('.back');
  const pathEl = win.querySelector('.path');
  const status = win.querySelector('.status');
  win.querySelector('.t-icon').append(svg(FOLDER_SVG));

  const n = windowsRoot.children.length;
  win.style.left = Math.max(10, (innerWidth - 640) / 2 + n * 24) + 'px';
  win.style.top = Math.max(10, (innerHeight - 420) / 2 + n * 24) + 'px';
  win.style.zIndex = ++zTop;
  win.addEventListener('pointerdown', () => { win.style.zIndex = ++zTop; });
  windowsRoot.append(win);

  async function show() {
    const dir = stack[stack.length - 1];
    win.querySelector('.title').textContent = dir.name;
    pathEl.textContent = stack.map(h => h.name).join('  ›  ');
    back.disabled = stack.length < 2;
    list.replaceChildren();
    const entries = [];
    for await (const h of dir.values()) entries.push(h);
    entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.kind === 'directory' ? -1 : 1));
    status.textContent = `${entries.length} item${entries.length === 1 ? '' : 's'}`;
    for (const h of entries) {
      const row = document.createElement('div');
      row.className = 'row';
      row.setAttribute('role', 'option');
      const name = document.createElement('span');
      name.textContent = h.name;
      row.append(h.kind === 'directory' ? svg(FOLDER_SVG) : fileGlyph(h.name), name);
      const select = () => { list.querySelectorAll('.row.sel').forEach(r => r.classList.remove('sel')); row.classList.add('sel'); };
      const open = () => (h.kind === 'directory' ? (stack.push(h), show()) : openFileHandle(h).catch(() => toast(`Couldn't open "${h.name}".`)));
      row.addEventListener('click', select);
      row.addEventListener('dblclick', open);
      row.addEventListener('contextmenu', e => {
        e.preventDefault();
        select();
        showMenu(e.clientX, e.clientY, [
          { label: 'Open', icon: 'open', action: open },
          { label: 'Add to desktop', icon: 'add', action: () => { selected.clear(); addHandles([h]); } },
        ]);
      });
      list.append(row);
    }
  }
  back.onclick = () => { if (stack.length > 1) { stack.pop(); show(); } };
  win.querySelector('.close').onclick = () => win.remove();

  // Drag the window by its title bar.
  const bar = win.querySelector('.titlebar');
  bar.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    const r = win.getBoundingClientRect();
    const ox = e.clientX - r.left, oy = e.clientY - r.top;
    bar.setPointerCapture(e.pointerId);
    const move = ev => {
      win.style.left = clamp(ev.clientX - ox, -r.width + 80, innerWidth - 80) + 'px';
      win.style.top = clamp(ev.clientY - oy, 0, innerHeight - 36) + 'px';
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', () => bar.removeEventListener('pointermove', move), { once: true });
  });

  try { await show(); }
  catch (err) { console.error(err); win.remove(); toast(`Couldn't open "${rootHandle.name}".`); }
}

/* ---------------- start ---------------- */
(async function init() {
  items = await store.get('items', []);
  render();
  try { const wp = await idbGet('__wallpaper'); if (wp) applyWallpaper(wp); } catch {}
  // As an installable website, register the offline helper. (The extension doesn't need it.)
  if (!isExt && 'serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch(err => console.warn('Offline support unavailable:', err));
  }
})();
