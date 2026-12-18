import { GLOSSARY } from './glossary.js';

/* ================= Storage (IndexedDB key/value) ================= */
const DB_NAME = 'stitchcount', STORE = 'kv';
let dbp;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function kvGet(k) { const d = await db(); return new Promise((res, rej) => { const r = d.transaction(STORE).objectStore(STORE).get(k); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function kvSet(k, v) { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
async function kvDel(k) { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(STORE, 'readwrite'); t.objectStore(STORE).delete(k); t.oncomplete = res; t.onerror = () => rej(t.error); }); }

/* ================= Helpers ================= */
const $ = (s, el = document) => el.querySelector(s);
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v, d = 0) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : d; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const YARN = ['#f6ddd5', '#dfe9e1', '#eee0ee', '#fdecc8', '#dbe7f3', '#f3e1d0'];
const YARN_EMOJI = ['🧶', '🧣', '🧤', '🧦', '🧢', '👚'];

function toast(msg, long) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); t.classList.toggle('big', !!long);
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), long ? 3000 : 2200);
}
function tick() { try { navigator.vibrate?.(12); } catch {} }

/* ================= State ================= */
let projects = [];
let myTerms = [];
let view = { name: 'home' };
const undoStacks = {};
let saveT;
function save() { clearTimeout(saveT); saveT = setTimeout(() => kvSet('projects', projects), 150); }
const proj = () => projects.find((p) => p.id === view.id);
function rememberView() {
  try { localStorage.setItem('lastView', JSON.stringify(view.name === 'project' ? { id: view.id, tab: view.tab } : null)); } catch {}
}

const COUNTER_DEFAULTS = { value: 0, start: 0, step: 1, target: null, every: 0, firstAt: null, everyMsg: '', addTo: null, addAmt: null, resetOnInc: null, repeat: 0, wrapAdd: null, dock: true, collapsed: false };
function newCounter(name, kind, extra = {}) { return { id: uid(), name, kind, ...COUNTER_DEFAULTS, ...extra }; }
function normalize(p) {
  p.counters = (p.counters || []).map((c) => ({ ...COUNTER_DEFAULTS, ...c }));
  p.notes ??= ''; p.size ??= '';
  p.started ??= isoDate(new Date(p.created || Date.now()));
  p.finished ??= '';
  p.diary ??= [];
  p.leftOff ??= null;
  return p;
}

/* Dates (stored as "YYYY-MM-DD" in local time) */
function isoDate(d = new Date()) { return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
function fmtDate(iso, withWeekday = true) {
  if (!iso) return '';
  const d = new Date(iso + 'T00:00');
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(undefined, { ...(withWeekday ? { weekday: 'short' } : {}), month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}
function daysBetween(a, b) { return Math.round((new Date(b + 'T00:00') - new Date(a + 'T00:00')) / 86400000); }
function relDay(iso) {
  const n = daysBetween(iso, isoDate());
  return n === 0 ? 'today' : n === 1 ? 'yesterday' : n > 1 ? `${n} days ago` : fmtDate(iso);
}
function newProject(name) {
  const rows = newCounter('Rows', 'rows');
  const needle = newCounter('Stitches on needle', 'stitches');
  const cast = newCounter('Cast on', 'stitches', { every: 10, addTo: needle.id });
  return { id: uid(), name, created: Date.now(), updated: Date.now(), size: '', notes: '', color: Math.floor(Math.random() * YARN.length), counters: [cast, needle, rows], hasPdf: false, pdfName: '',
    started: isoDate(), finished: '', diary: [], leftOff: null };
}

/* ================= Counter logic ================= */
function pushUndo(p) {
  const s = (undoStacks[p.id] ||= []);
  s.push(p.counters.map((c) => [c.id, c.value]));
  if (s.length > 100) s.shift();
}
function undo() {
  const p = proj(); const s = undoStacks[p?.id];
  if (!s?.length) return toast('Nothing to undo');
  const snap = new Map(s.pop());
  p.counters.forEach((c) => { if (snap.has(c.id)) c.value = snap.get(c.id); });
  save(); refreshCounters(); toast('Count undone');
}
const firstHit = (c) => (c.firstAt != null && c.firstAt !== '' ? c.firstAt : (c.start || 0) + c.every);
function isHit(c, v) { if (!(c.every > 0)) return false; const f = firstHit(c); return v >= f && (v - f) % c.every === 0; }
function nextHit(c) {
  if (!(c.every > 0)) return null; const f = firstHit(c);
  if (c.value < f) return f;
  return f + c.every * (Math.floor((c.value - f) / c.every) + 1);
}
const linkAmount = (c) => (c.addAmt != null && c.addAmt !== '' ? c.addAmt : (c.step || 1));
function addLinked(p, c, steps) {
  // steps: how many "taps" worth the source moved (can be negative)
  if (!c.addTo || !steps) return;
  const t = p.counters.find((x) => x.id === c.addTo);
  if (t) t.value = Math.max(0, t.value + Math.round(steps * linkAmount(c)));
}

function bump(cid, dir) {
  const p = proj(); const c = p.counters.find((x) => x.id === cid); if (!c) return;
  pushUndo(p);
  const before = c.value;
  let wrapped = false;
  if (c.repeat > 0) {
    if (dir > 0) { if (c.value >= c.repeat) { c.value = 1; wrapped = true; } else c.value = Math.max(1, c.value + 1); }
    else { if (c.value <= 1) { c.value = c.repeat; wrapped = true; } else c.value -= 1; }
  } else {
    c.value = Math.max(0, c.value + dir * (c.step || 1));
  }
  if (c.value === before) { undoStacks[p.id].pop(); return; }
  const taps = c.repeat > 0 ? dir : (c.value - before) / (c.step || 1);
  addLinked(p, c, taps);
  if (wrapped && c.wrapAdd) { const t = p.counters.find((x) => x.id === c.wrapAdd); if (t) t.value = Math.max(0, t.value + dir); }
  if (dir > 0 && c.resetOnInc) { const t = p.counters.find((x) => x.id === c.resetOnInc); if (t) t.value = t.repeat > 0 ? 1 : (t.start || 0); }
  let flash = null;
  if (dir > 0) {
    if (c.target && c.value >= c.target && before < c.target) flash = { id: c.id, text: 'Done! 🎉', done: true };
    else if (wrapped) flash = { id: c.id, text: 'Repeat done ✓ back to 1' };
    else if (c.every > 0) {
      // crossed a reminder point? (handles steps bigger than 1)
      for (let v = before + 1; v <= c.value; v++) if (isHit(c, v)) { flash = { id: c.id, text: c.everyMsg ? c.everyMsg : `${v} ✓`, msg: !!c.everyMsg }; }
    }
  }
  p.updated = Date.now();
  tick(); save(); refreshCounters();
  if (flash) flashCard(flash);
}
function setValue(cid, value, applyLink) {
  const p = proj(); const c = p.counters.find((x) => x.id === cid);
  pushUndo(p);
  let v = Math.max(0, value);
  if (c.repeat > 0) v = Math.min(Math.max(1, v), c.repeat);
  const diff = v - c.value;
  c.value = v;
  if (applyLink && diff) addLinked(p, c, diff / (c.repeat > 0 ? 1 : (c.step || 1)));
  p.updated = Date.now(); save(); refreshCounters();
}
function flashCard({ id, text, done, msg }) {
  const el = document.querySelector(`.counter[data-id="${id}"]`);
  if (el) {
    el.dataset.flash = text; el.classList.remove('flash', 'done'); void el.offsetWidth;
    el.classList.add('flash'); if (done) el.classList.add('done');
    clearTimeout(el._ft); el._ft = setTimeout(() => el.classList.remove('flash', 'done'), msg ? 2600 : 1300);
  }
  const chip = document.querySelector(`.chip[data-id="${id}"]`);
  if (chip) { chip.classList.remove('flash'); void chip.offsetWidth; chip.classList.add('flash'); toast(text, true); }
  if (!el && !chip) toast(text, true);
  try { navigator.vibrate?.([30, 40, 30]); } catch {}
}

/* ================= Rendering ================= */
const app = $('#app');

function render() {
  rememberView();
  if (view.name === 'home') return renderHome();
  if (view.name === 'glossary') return renderGlossaryPage();
  const p = proj(); if (!p) { view = { name: 'home' }; return renderHome(); }
  closePdf();
  const tab = view.tab || 'counters';
  app.innerHTML = `
    <header class="topbar">
      <button class="icon-btn" data-act="home" aria-label="All projects">‹</button>
      <h1>${esc(p.name)}</h1>
      ${tab === 'counters' || tab === 'pattern' ? `<button class="icon-btn" data-act="undo" aria-label="Undo last count" title="Undo last count">↶</button>` : ''}
      <button class="icon-btn ${wakeOn ? 'on' : ''}" data-act="wake" aria-label="Keep screen on" title="Keep screen on">☀︎</button>
      <button class="icon-btn" data-act="project-menu" aria-label="Project options">⋯</button>
    </header>
    <main id="main" class="${tab === 'pattern' ? 'pattern-wrap' : 'scroll'}"></main>
    <nav class="tabbar">
      <button data-act="tab" data-tab="counters" class="${tab === 'counters' ? 'active' : ''}"><span>🔢</span>Counters</button>
      <button data-act="tab" data-tab="pattern" class="${tab === 'pattern' ? 'active' : ''}"><span>📄</span>Pattern</button>
      <button data-act="tab" data-tab="diary" class="${tab === 'diary' ? 'active' : ''}"><span>📔</span>Diary</button>
      <button data-act="tab" data-tab="glossary" class="${tab === 'glossary' ? 'active' : ''}"><span>📖</span>Stitches</button>
    </nav>`;
  if (tab === 'counters') renderCounters(p);
  else if (tab === 'pattern') renderPattern(p);
  else if (tab === 'diary') renderDiary(p);
  else renderGlossary($('#main'));
}

function renderHome() {
  closePdf();
  const list = [...projects].sort((a, b) => b.updated - a.updated);
  app.innerHTML = `
    <header class="topbar">
      <h1>🧶 Stitch Count</h1>
      <button class="icon-btn" data-act="home-glossary" aria-label="Stitch glossary">📖</button>
      <button class="icon-btn" data-act="home-menu" aria-label="Settings">⋯</button>
    </header>
    <main id="main" class="scroll">
      ${list.length ? list.map((p) => {
        const rows = p.counters.find((c) => c.kind === 'rows');
        const sts = p.counters.find((c) => c.kind === 'stitches' && !c.addTo) || p.counters.find((c) => c.kind === 'stitches');
        const sub = [p.finished ? `✅ Finished ${fmtDate(p.finished, false)}` : p.started && `Started ${fmtDate(p.started, false)}`,
          rows && `${rows.name} ${rows.value}`, sts && `${sts.value} sts`].filter(Boolean).join(' · ');
        return `<button class="project-card" style="width:100%;text-align:left" data-act="open" data-id="${p.id}">
          <div class="yarn" style="background:${YARN[p.color % YARN.length]}">${YARN_EMOJI[p.color % YARN_EMOJI.length]}</div>
          <div class="info"><div class="name">${esc(p.name)}</div><div class="sub">${esc(sub)}</div></div>
          <div style="color:var(--muted);font-size:22px">›</div>
        </button>`;
      }).join('') : `<div class="empty"><span class="emoji">🧶</span>No projects yet.<br>Start one to get counters, your pattern PDF and notes in one place.</div>`}
      <button class="big-btn" data-act="new-project">+ New project</button>
      ${!isStandalone() ? `<p class="small-print">Tip: in Safari tap <b>Share</b> → <b>Add to Home Screen</b> to use this like a normal app, even offline.</p>` : ''}
    </main>`;
}

function sizeChip(p, compact) {
  return p.size
    ? `<button class="size-chip ${compact ? 'compact' : ''}" data-act="edit-size"><span class="lbl">My size:</span> <span class="sz">${esc(p.size)}</span> <span style="margin-left:auto">✎</span></button>`
    : `<button class="size-chip unset ${compact ? 'compact' : ''}" data-act="edit-size">＋ Set which size you're making (e.g. "M, 3rd number")</button>`;
}
function notesCard(p) {
  return p.notes?.trim()
    ? `<button class="notes-card" data-act="edit-notes"><span class="lbl">📝 Notes</span><span class="txt">${esc(p.notes)}</span></button>`
    : `<button class="notes-card empty-notes" data-act="edit-notes">📝 Add notes (needles, yarn, changes…)</button>`;
}

function counterMeta(p, c) {
  const link = c.addTo && p.counters.find((x) => x.id === c.addTo);
  const reset = c.resetOnInc && p.counters.find((x) => x.id === c.resetOnInc);
  const wrapT = c.wrapAdd && p.counters.find((x) => x.id === c.wrapAdd);
  const meta = [];
  if (c.repeat > 0) meta.push(`pattern row <b>${c.value}</b> of ${c.repeat}`);
  if (c.step > 1 && !c.repeat) meta.push(`+${c.step} per tap`);
  if (c.target) meta.push(`<b>${Math.max(0, c.target - c.value)}</b> to go (goal ${c.target})`);
  if (c.every > 0) {
    const n = nextHit(c);
    meta.push(c.everyMsg ? `next “${esc(c.everyMsg)}” at <b>${n}</b>` : `next ✓ at <b>${n}</b>`);
  }
  if (link) meta.push(`+${linkAmount(c)} to <b>${esc(link.name)}</b> each tap`);
  if (wrapT) meta.push(`each repeat adds 1 to <b>${esc(wrapT.name)}</b>`);
  if (reset) meta.push(`new ${c.kind === 'rows' ? 'row' : 'tap'} resets <b>${esc(reset.name)}</b>`);
  return meta;
}

function counterCard(p, c) {
  const kindLbl = { rows: 'Rows', stitches: 'Stitches', other: 'Count' }[c.kind] || 'Count';
  const i = p.counters.indexOf(c);
  if (c.collapsed) {
    return `<section class="counter mini" data-id="${c.id}" data-kind="${c.kind}">
      <button class="mini-name" data-act="toggle-collapse" data-id="${c.id}" aria-label="Expand ${esc(c.name)}">▸ ${esc(c.name)}</button>
      <button class="mini-val" data-act="type-value" data-id="${c.id}" aria-label="Type a number for ${esc(c.name)}">${c.value}${c.repeat ? `<small>/${c.repeat}</small>` : ''}</button>
      <button class="mini-btn" data-act="dec" data-id="${c.id}" aria-label="Minus ${esc(c.name)}">−</button>
      <button class="mini-btn p" data-act="inc" data-id="${c.id}" aria-label="Add to ${esc(c.name)}">+</button>
    </section>`;
  }
  const meta = counterMeta(p, c);
  let groups = '';
  if (c.repeat > 0 && c.repeat <= 24) {
    groups = `<div class="groups" aria-hidden="true">${Array.from({ length: c.repeat }, (_, k) => `<i class="${k < c.value ? 'full' : ''}"></i>`).join('')}</div>`;
  } else if (c.every > 0 && c.every <= 20 && c.kind === 'stitches') {
    const done = Math.max(0, c.value - (c.start || 0));
    const full = Math.floor(done / c.every), rem = done % c.every;
    meta.unshift(`<b>${full}</b> × ${c.every}${rem ? ` + <b>${rem}</b>` : ''}`);
    groups = `<div class="groups" aria-hidden="true">${Array.from({ length: c.every }, (_, k) => `<i class="${k < rem ? 'full' : ''}"></i>`).join('')}</div>`;
  }
  const pct = c.target ? Math.min(100, (c.value / c.target) * 100) : null;
  return `<section class="counter" data-id="${c.id}" data-kind="${c.kind}">
    <div class="head">
      <button class="title" data-act="toggle-collapse" data-id="${c.id}" aria-label="Fold ${esc(c.name)}"><span class="chev">▾</span> ${esc(c.name)}</button>
      <span class="kind-pill kind-${c.kind}">${c.repeat ? 'Repeat' : kindLbl}</span>
      <button class="icon-btn sm" data-act="type-value" data-id="${c.id}" aria-label="Type a number for ${esc(c.name)}" title="Type a number">123</button>
      <button class="icon-btn sm" data-act="edit-counter" data-id="${c.id}" aria-label="Edit ${esc(c.name)}">✎</button>
    </div>
    <div class="body">
      <button class="minus" data-act="dec" data-id="${c.id}" aria-label="Minus ${esc(c.name)}">−</button>
      <button class="plus" data-act="inc" data-id="${c.id}" aria-label="Add to ${esc(c.name)}">
        <div class="value">${c.value}${c.repeat ? `<small> of ${c.repeat}</small>` : ''}</div><div class="hint">tap to add ${c.repeat ? 1 : (c.step || 1)}</div>
      </button>
    </div>
    ${groups}
    ${pct !== null ? `<div class="progress"><div style="width:${pct}%"></div></div>` : ''}
    ${meta.length ? `<div class="meta">${meta.map((m) => `<span>${m}</span>`).join('')}</div>` : ''}
  </section>`;
}

/* ================= Diary & "where I left off" ================= */
function leftOffCard(p, compact) {
  const lo = p.leftOff;
  if (!lo) return compact ? '' : `<button class="leftoff empty-lo" data-act="left-off">📍 Stopping for now? Save where you left off</button>`;
  return `<button class="leftoff ${compact ? 'compact' : ''}" data-act="${compact ? 'goto-diary' : 'left-off'}">
    <span class="lo-head">📍 Pick up from <span class="lo-when">· saved ${esc(relDay(lo.date))}</span></span>
    <span class="lo-next">${esc(lo.next || lo.ended || '')}</span>
    ${!compact && lo.ended && lo.next ? `<span class="lo-ended">Stopped at: ${esc(lo.ended)}</span>` : ''}
    ${!compact && lo.snap ? `<span class="lo-snap">${esc(lo.snap)}</span>` : ''}
  </button>`;
}
async function snapshot(p) {
  const parts = p.counters.filter((c) => c.dock !== false).map((c) => `${c.name} ${c.value}${c.repeat ? `/${c.repeat}` : ''}`);
  try {
    const a = view.tab === 'pattern' && ann ? ann : await kvGet('ann:' + p.id);
    if (p.hasPdf && a?.marker?.on) parts.push(`row line on page ${a.marker.page}`);
  } catch {}
  return parts.join(' · ');
}
function renderDiary(p) {
  const days = p.started ? daysBetween(p.started, p.finished || isoDate()) : null;
  const entries = [...p.diary].sort((a, b) => (b.date + b.id).localeCompare(a.date + a.id));
  $('#main').innerHTML = `
    <div class="dates-card">
      <label><span>Started</span><input type="date" id="d-started" value="${esc(p.started)}" max="${isoDate()}"></label>
      <label><span>Finished</span><input type="date" id="d-finished" value="${esc(p.finished)}"></label>
      <div class="days">${days != null && days >= 0 ? (p.finished ? `Took <b>${days + 1}</b> day${days ? 's' : ''}` : `Day <b>${days + 1}</b> of this project`) : ''}</div>
    </div>
    ${leftOffCard(p)}
    <div class="diary-head"><h2>Diary</h2><button class="icon-btn" data-act="new-entry">＋ Entry</button></div>
    ${entries.length ? entries.map((e) => `<button class="entry" data-act="edit-entry" data-id="${e.id}">
        <span class="e-date">${esc(fmtDate(e.date))}${e.kind === 'stop' ? ' <span class="e-tag">📍 stopped here</span>' : ''}</span>
        <span class="e-text">${esc(e.text)}</span>
        ${e.snap ? `<span class="e-snap">${esc(e.snap)}</span>` : ''}
      </button>`).join('')
    : `<div class="empty" style="padding:24px 10px">No entries yet. Jot down what you did, mistakes you fixed, or how it's going.</div>`}`;
  const st = $('#d-started'), fi = $('#d-finished');
  st.addEventListener('change', () => { p.started = st.value; save(); renderDiary(p); });
  fi.addEventListener('change', () => {
    const was = p.finished; p.finished = fi.value; save();
    if (fi.value && !was) toast('🎉 Finished! Congratulations!', true);
    renderDiary(p);
  });
}
async function leftOffSheet() {
  const p = proj(); const lo = p.leftOff || {};
  const snap = await snapshot(p);
  openSheet(`<h2>Where are you stopping?</h2>
    <div class="field"><label>Where I ended</label><textarea id="lo-ended" rows="2" placeholder="e.g. Finished round 15, just did an increase round">${esc(p.leftOff ? lo.ended : '')}</textarea></div>
    <div class="field"><label>Pick back up with</label><textarea id="lo-next" rows="2" placeholder="e.g. Round 16: plain knit round. Next increase on 17.">${esc(p.leftOff ? lo.next : '')}</textarea></div>
    ${snap ? `<label class="check"><input type="checkbox" id="lo-snap" checked> Also note my counts: <span class="muted">${esc(snap)}</span></label>` : ''}
    <label class="check"><input type="checkbox" id="lo-diary" checked> Add it to the diary too</label>
    <button class="big-btn" data-act="save-left-off">Save</button>
    ${p.leftOff ? `<button class="big-btn secondary" style="margin-top:10px" data-act="clear-left-off">Clear (I've picked back up)</button>` : ''}`,
  (s) => $('#lo-ended', s).focus());
  $('#sheet')._snap = snap;
}
function entrySheet(id) {
  const p = proj(); const e = id ? p.diary.find((x) => x.id === id) : { date: isoDate(), text: '' };
  openSheet(`<h2>${id ? 'Edit entry' : 'New diary entry'}</h2>
    <div class="field"><label>Date</label><input type="date" id="e-date" value="${esc(e.date)}"></div>
    <div class="field"><label>What happened</label><textarea id="e-text" style="min-height:140px" placeholder="e.g. Finished the yoke! Had to tink back 2 rounds because I forgot an increase.">${esc(e.text)}</textarea></div>
    ${e.snap ? `<p class="small-print" style="text-align:left;margin-top:-6px">${esc(e.snap)}</p>` : ''}
    <button class="big-btn" data-act="save-entry" data-id="${id || ''}">Save</button>
    ${id ? `<button class="big-btn secondary danger" style="margin-top:10px" data-act="del-entry" data-id="${id}">Delete entry</button>` : ''}`,
  (s) => { if (!id) $('#e-text', s).focus(); });
}

function renderCounters(p) {
  $('#main').innerHTML = `
    ${leftOffCard(p)}
    ${sizeChip(p)}
    ${notesCard(p)}
    <div id="counter-list">${p.counters.map((c) => counterCard(p, c)).join('')}</div>
    <button class="big-btn secondary" data-act="add-counter">+ Add a counter</button>
    ${p.counters.length ? `<p class="small-print">Tap a counter's name to fold it away. <b>123</b> lets you type a number. <b>✎</b> renames it, sets goals, reminders, repeats and links.</p>` : ''}`;
}

function refreshCounters() {
  const p = proj(); if (!p) return;
  p.counters.forEach((c) => {
    const el = document.querySelector(`.counter[data-id="${c.id}"]`);
    if (!el) return;
    const tmp = document.createElement('div'); tmp.innerHTML = counterCard(p, c);
    const fresh = tmp.firstElementChild;
    if (fresh.className.replace(/\s*(flash|done)/g, '') !== el.className.replace(/\s*(flash|done)/g, '')) { el.replaceWith(fresh); return; }
    el.dataset.kind = fresh.dataset.kind;
    el.replaceChildren(...fresh.childNodes); // keeps the flash banner playing
  });
  if ($('.dock')) renderDock(p);
}

/* ================= Sheets (bottom dialogs) ================= */
function openSheet(html, onMount) {
  const s = $('#sheet');
  s.innerHTML = `<div class="grab"></div>${html}`;
  s.classList.remove('hidden'); $('#sheet-backdrop').classList.remove('hidden');
  s.scrollTop = 0;
  onMount?.(s);
}
function closeSheet() { $('#sheet').classList.add('hidden'); $('#sheet-backdrop').classList.add('hidden'); $('#sheet').innerHTML = ''; }
$('#sheet-backdrop').addEventListener('click', closeSheet);
// Enter in a one-line field = press the main button
$('#sheet').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
  const b = $('#sheet [data-primary]'); if (b) { e.preventDefault(); b.click(); }
});

function counterOptions(p, exceptId, sel) {
  return `<option value="">— none —</option>` + p.counters.filter((x) => x.id !== exceptId)
    .map((o) => `<option value="${o.id}" ${sel === o.id ? 'selected' : ''}>${esc(o.name)}</option>`).join('');
}

function typeValueSheet(cid) {
  const p = proj(); const c = p.counters.find((x) => x.id === cid);
  const link = c.addTo && p.counters.find((x) => x.id === c.addTo);
  openSheet(`
    <h2>${esc(c.name)}</h2>
    <div class="type-row">
      <button class="adj" data-adj="-10">−10</button><button class="adj" data-adj="-1">−1</button>
      <input id="f-typed" class="big-num" type="number" inputmode="numeric" pattern="[0-9]*" value="${c.value}" aria-label="New count">
      <button class="adj" data-adj="1">+1</button><button class="adj" data-adj="10">+10</button>
    </div>
    ${c.repeat ? `<p class="small-print" style="margin-top:0">Between 1 and ${c.repeat}.</p>` : ''}
    ${link ? `<label class="check"><input type="checkbox" id="f-typed-link" checked> Also change <b>${esc(link.name)}</b> to match <span id="link-preview"></span></label>` : ''}
    <button class="big-btn" data-primary data-act="save-typed" data-id="${c.id}">Set to this number</button>`, (s) => {
    const inp = $('#f-typed', s);
    inp.focus(); inp.select();
    const prev = () => {
      const lp = $('#link-preview', s); if (!lp) return;
      const d = num(inp.value, c.value) - c.value; const amt = Math.round(d / (c.repeat ? 1 : (c.step || 1)) * linkAmount(c));
      lp.textContent = d ? `(${amt > 0 ? '+' : ''}${amt} → ${Math.max(0, link.value + amt)})` : '';
    };
    s.querySelectorAll('.adj').forEach((b) => b.addEventListener('click', () => { inp.value = Math.max(0, num(inp.value, c.value) + num(b.dataset.adj)); prev(); }));
    inp.addEventListener('input', prev);
  });
}

function editCounterSheet(cid) {
  const p = proj(); const c = p.counters.find((x) => x.id === cid);
  const i = p.counters.indexOf(c);
  const hasReminder = c.every > 0, hasRepeat = c.repeat > 0, hasLinks = !!(c.addTo || c.resetOnInc);
  openSheet(`
    <h2>Edit counter</h2>
    <div class="field"><label>Name</label><input id="f-name" value="${esc(c.name)}" placeholder="e.g. Sleeve rows"></div>
    <div class="field"><label>What it counts</label>
      <div class="seg" id="f-kind">${['rows', 'stitches', 'other'].map((k) => `<button data-k="${k}" class="${c.kind === k ? 'on' : ''}">${{ rows: 'Rows / rounds', stitches: 'Stitches', other: 'Other' }[k]}</button>`).join('')}</div></div>
    <div class="two">
      <div class="field"><label>Current count</label><input id="f-value" type="number" inputmode="numeric" value="${c.value}"></div>
      <div class="field"><label>Add per tap</label><input id="f-step" type="number" inputmode="numeric" min="1" value="${c.step || 1}"></div>
    </div>
    <div class="field"><label>Goal (optional)</label><input id="f-target" type="number" inputmode="numeric" value="${c.target ?? ''}" placeholder="e.g. 96 stitches or 40 rows">
      <div class="help">Shows how many are left and celebrates when you get there.</div></div>

    <details ${hasReminder ? 'open' : ''}><summary>🔔 Reminder ${hasReminder ? `<span class="on-tag">on</span>` : ''}</summary>
      <div class="help" style="margin-bottom:10px">For things like "increase every 2nd round" or "every 10 stitches".</div>
      <div class="two">
        <div class="field"><label>First time at</label><input id="f-first" type="number" inputmode="numeric" value="${c.firstAt ?? ''}" placeholder="${(c.start || 0) + (c.every || 0) || 'e.g. 11'}"></div>
        <div class="field"><label>Then every</label><input id="f-every" type="number" inputmode="numeric" value="${c.every || ''}" placeholder="e.g. 2"></div>
      </div>
      <div class="field"><label>Message</label><input id="f-msg" value="${esc(c.everyMsg)}" placeholder='e.g. "Increase round!"  (blank = just the number)' maxlength="40"></div>
    </details>

    <details ${hasRepeat ? 'open' : ''}><summary>🔁 Pattern repeat ${hasRepeat ? `<span class="on-tag">on</span>` : ''}</summary>
      <div class="help" style="margin-bottom:10px">For "Rows 1–4 form the pattern": counts 1, 2, 3, 4, then back to 1.</div>
      <div class="two">
        <div class="field"><label>Rows in the repeat</label><input id="f-repeat" type="number" inputmode="numeric" value="${c.repeat || ''}" placeholder="e.g. 4 (blank = off)"></div>
        <div class="field"><label>Each time it starts over, add 1 to</label><select id="f-wrap">${counterOptions(p, c.id, c.wrapAdd)}</select></div>
      </div>
    </details>

    <details ${hasLinks ? 'open' : ''}><summary>🔗 Link to other counters ${hasLinks ? `<span class="on-tag">on</span>` : ''}</summary>
      <div class="two">
        <div class="field" style="flex:2"><label>Each tap also adds to</label><select id="f-addto">${counterOptions(p, c.id, c.addTo)}</select></div>
        <div class="field"><label>How many</label><input id="f-addamt" type="number" inputmode="numeric" value="${c.addAmt ?? ''}" placeholder="${c.step || 1}"></div>
      </div>
      <div class="help" style="margin:-6px 0 12px">Examples: <b>Cast on</b> adds 1 to <b>Stitches on needle</b>. An <b>Increase rounds</b> counter adds 8.</div>
      <div class="field"><label>When this goes up, reset</label><select id="f-reset">${counterOptions(p, c.id, c.resetOnInc)}</select>
        <div class="help">Example: each new <b>Row</b> resets "stitches this row".</div></div>
    </details>

    <details><summary>⚙︎ Display & order</summary>
      <label class="check"><input type="checkbox" id="f-dock" ${c.dock !== false ? 'checked' : ''}> Show under the pattern</label>
      <label class="check"><input type="checkbox" id="f-collapsed" ${c.collapsed ? 'checked' : ''}> Folded (small) on the Counters screen</label>
      <div class="row-btns" style="margin:4px 0 12px">
        <button class="big-btn secondary" data-act="move-counter" data-id="${c.id}" data-dir="-1" ${i === 0 ? 'disabled' : ''}>↑ Move up</button>
        <button class="big-btn secondary" data-act="move-counter" data-id="${c.id}" data-dir="1" ${i === p.counters.length - 1 ? 'disabled' : ''}>↓ Move down</button>
      </div>
      <div class="field"><label>Reset value</label><input id="f-start" type="number" inputmode="numeric" value="${c.start || 0}">
        <div class="help">What "Reset" sets it back to (0 or 1).</div></div>
    </details>

    <div class="row-btns" style="margin-top:14px">
      <button class="big-btn secondary" data-act="reset-counter" data-id="${c.id}">Reset</button>
      <button class="big-btn secondary" data-act="dup-counter" data-id="${c.id}">Duplicate</button>
      <button class="big-btn secondary danger" data-act="del-counter" data-id="${c.id}">Delete</button>
    </div>
    <div class="sticky-save"><button class="big-btn" data-primary data-act="save-counter" data-id="${c.id}">Save</button></div>`, (s) => {
    s.querySelectorAll('#f-kind button').forEach((b) => b.addEventListener('click', () => {
      s.querySelectorAll('#f-kind button').forEach((x) => x.classList.toggle('on', x === b));
    }));
  });
}
function readCounterSheet(c) {
  c.name = $('#f-name').value.trim() || 'Counter';
  c.kind = $('#f-kind .on')?.dataset.k || c.kind;
  c.step = Math.max(1, num($('#f-step').value, 1));
  const t = num($('#f-target').value, 0); c.target = t > 0 ? t : null;
  c.every = Math.max(0, num($('#f-every').value, 0));
  const f = $('#f-first').value.trim(); c.firstAt = f === '' ? null : Math.max(0, num(f, 0));
  c.everyMsg = $('#f-msg').value.trim();
  c.repeat = Math.max(0, num($('#f-repeat').value, 0));
  c.wrapAdd = $('#f-wrap').value || null;
  c.addTo = $('#f-addto').value || null;
  const a = $('#f-addamt').value.trim(); c.addAmt = a === '' ? null : num(a, null);
  c.resetOnInc = $('#f-reset').value || null;
  c.dock = $('#f-dock').checked;
  c.collapsed = $('#f-collapsed').checked;
  c.start = Math.max(0, num($('#f-start').value, 0));
  c.value = Math.max(0, num($('#f-value').value, c.value));
  if (c.repeat > 0) c.value = Math.min(Math.max(1, c.value), c.repeat);
}
function saveCounterFromSheet(cid) {
  const p = proj(); const c = p.counters.find((x) => x.id === cid);
  pushUndo(p); readCounterSheet(c);
  save(); closeSheet(); render();
}

function addCounterSheet() {
  openSheet(`<h2>Add a counter</h2><div class="sheet-list">
    <button data-act="add-preset" data-preset="rows"><b>Rows / rounds</b><span>Counts up as you finish each row.</span></button>
    <button data-act="add-preset" data-preset="stitches"><b>Stitches</b><span>Count stitches, e.g. this row or a section.</span></button>
    <button data-act="add-preset" data-preset="repeat"><b>Pattern repeat</b><span>For "rows 1–4 form the pattern": counts 1→4 and starts over.</span></button>
    <button data-act="add-preset" data-preset="inc"><b>Increase / decrease rounds</b><span>Each tap adds (or removes) several stitches from your needle total.</span></button>
  </div>`);
}
function addPreset(kind) {
  const p = proj();
  const needle = p.counters.find((c) => /needle/i.test(c.name)) || p.counters.find((c) => c.kind === 'stitches' && !c.addTo);
  const presets = {
    rows: () => newCounter('Rows', 'rows'),
    stitches: () => newCounter('Stitches this row', 'stitches'),
    repeat: () => newCounter('Pattern row', 'other', { repeat: 4, value: 1, start: 1 }),
    inc: () => newCounter('Increase rounds', 'other', { addTo: needle?.id || null, addAmt: 8 }),
  };
  const c = presets[kind](); p.counters.push(c); save(); closeSheet(); render(); editCounterSheet(c.id);
}

function sizeSheet() {
  const p = proj();
  openSheet(`
    <h2>Which size are you making?</h2>
    <div class="field"><input id="f-size" value="${esc(p.size)}" placeholder='e.g. "M — 3rd number"'>
      <div class="help">Patterns list sizes like <b>CO 80 (88, 96, 104)</b>. If you're the 3rd size, always use the 3rd number (96). This reminder shows above your counters and pattern. You can also circle your numbers on the PDF with the pen.</div></div>
    <button class="big-btn" data-primary data-act="save-size">Save</button>`, (s) => $('#f-size', s).focus());
}
function notesSheet() {
  const p = proj();
  openSheet(`<h2>Project notes</h2>
    <div class="field"><textarea id="f-notes" style="min-height:160px" placeholder="Needle size, yarn, changes you made, where you left off…">${esc(p.notes)}</textarea></div>
    <button class="big-btn" data-act="save-notes">Save</button>`, (s) => $('#f-notes', s).focus());
}
function updateSizeChips(p) {
  document.querySelectorAll('.size-chip').forEach((el) => { const compact = el.classList.contains('compact'); el.outerHTML = sizeChip(p, compact); });
}

function projectMenu() {
  const p = proj();
  openSheet(`<h2>${esc(p.name)}</h2><div class="sheet-list">
    <button data-act="left-off">📍 Save where I left off</button>
    <button data-act="rename-project">✎ Rename project</button>
    <button data-act="edit-size">📏 My size</button>
    <button data-act="edit-notes">📝 Notes</button>
    <button data-act="pick-pdf">📄 ${p.hasPdf ? 'Replace' : 'Add'} pattern PDF</button>
    ${p.hasPdf ? `<button data-act="clear-ink">🧽 Clear all pen marks</button><button data-act="remove-pdf" class="danger">Remove pattern PDF</button>` : ''}
    <button data-act="reset-all">↺ Reset all counters</button>
    <button data-act="dup-project">⧉ Duplicate project (same counters, counts reset)</button>
    <button data-act="del-project" class="danger">🗑 Delete project</button>
  </div>`);
}

function homeMenu() {
  openSheet(`<h2>Settings</h2><div class="sheet-list">
    <button data-act="export">⬇︎ Save a backup file</button>
    <button data-act="import">⬆︎ Restore from a backup file</button>
    <button data-act="howto">📱 How to put this on my Home Screen</button>
  </div>
  <p class="small-print">Everything is stored only on this phone. Save a backup now and then so you never lose a count.</p>`);
}

/* ================= Pattern (PDF) ================= */
let pdfjs = null;
let pdfDoc = null;
let pageInfo = [];          // [{n, w1, h1, div, canvas, ink, rendered}]
let ann = null;             // { pages: {n: [marks]}, marker: {on, page, y, h} }
let annUndo = [];
let tool = 'view';
let inkColor = '#c8553d';
let zoom = 1;
let pdfToken = 0, renderToken = 0;
let pinching = false;
const PEN_COLORS = ['#c8553d', '#2b6cb0', '#2f855a', '#2f2622'];
const HL_COLORS = ['#ffd84d', '#8fe3a0', '#ffa6c9', '#9cd3ff'];
const MIN_Z = 1, MAX_Z = 4;

async function loadPdfJs() {
  if (pdfjs) return pdfjs;
  pdfjs = await import('./vendor/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', location.href).href;
  return pdfjs;
}
function closePdf() { pdfToken++; renderToken++; pageInfo = []; if (pdfDoc) { pdfDoc.destroy?.(); pdfDoc = null; } }
const saveAnn = (() => { let t; return () => { clearTimeout(t); const id = view.id, a = ann; t = setTimeout(() => kvSet('ann:' + id, a), 250); }; })();

function renderDock(p) {
  const d = $('.dock'); if (!d) return;
  const list = p.counters.filter((c) => c.dock !== false);
  d.innerHTML = list.length ? list.map((c) => `<div class="chip ${c.kind}" data-id="${c.id}">
    <button data-act="dec" data-id="${c.id}" aria-label="Minus ${esc(c.name)}">−</button>
    <button class="mid" data-act="type-value" data-id="${c.id}" aria-label="Type a number for ${esc(c.name)}"><span class="v">${c.value}${c.repeat ? `<small>/${c.repeat}</small>` : ''}</span><span class="nm">${esc(c.name)}</span></button>
    <button class="p" data-act="inc" data-id="${c.id}" aria-label="Add to ${esc(c.name)}">+</button></div>`).join('')
    : '';
}

const TOOLS = [['view', '✋', 'Scroll'], ['pen', '✏️', 'Pen'], ['hl', '🖍', 'Highlight'], ['text', '🔤', 'Note'], ['erase', '🧽', 'Erase']];
function toolbarHtml() {
  return `
    ${TOOLS.map(([k, ic, lb]) => `<button class="tool ${tool === k ? 'on' : ''}" data-act="tool" data-tool="${k}" aria-label="${lb}"><span>${ic}</span>${lb}</button>`).join('')}
    <span class="tsep"></span>
    <button class="tool ${ann?.marker?.on ? 'on' : ''}" data-act="marker" aria-label="Row line"><span>📏</span>Row line</button>
    <button class="tool" data-act="ink-undo" aria-label="Undo pen mark"><span>↶</span>Undo pen</button>`;
}
function subbarHtml() {
  const drawing = tool === 'pen' || tool === 'hl' || tool === 'text';
  if (drawing) {
    const colors = tool === 'hl' ? HL_COLORS : PEN_COLORS;
    return `<span class="sub-lbl">${tool === 'hl' ? 'Drag across a line to highlight it' : tool === 'text' ? 'Tap the pattern to add a note' : 'Draw with one finger'}</span>
      ${colors.map((c) => `<button class="swatch ${c === inkColor ? 'on' : ''}" style="background:${c}" data-act="color" data-color="${c}" aria-label="Color"></button>`).join('')}`;
  }
  if (tool === 'erase') return `<span class="sub-lbl">Tap or rub a mark to remove it</span>`;
  if (ann?.marker?.on) return `<span class="sub-lbl">Row line: drag ↕, or</span>
    <button class="icon-btn" data-act="marker-move" data-dir="-1" aria-label="Row line up">▲ Up</button>
    <button class="icon-btn" data-act="marker-move" data-dir="1" aria-label="Row line down">▼ Next line</button>`;
  return null;
}
function refreshToolbar() {
  const tb = $('.toolbar'); if (!tb) return;
  tb.innerHTML = toolbarHtml();
  const sb = $('.subbar'); const html = subbarHtml();
  sb.innerHTML = html || ''; sb.classList.toggle('hidden', !html);
  $('.pages')?.classList.toggle('drawing', tool !== 'view');
}
function refreshZoomLabel() { const z = $('.zoom-lbl'); if (z) z.textContent = Math.round(zoom * 100) + '%'; }

async function renderPattern(p) {
  const main = $('#main');
  if (!p.hasPdf) {
    main.innerHTML = `<div class="scroll">${sizeChip(p)}
      <div class="empty"><span class="emoji">📄</span>Add your pattern PDF to read it here, circle your size, highlight lines and keep your place with a row line.</div>
      <button class="big-btn" data-act="pick-pdf">Add pattern PDF</button>
      <p class="small-print">On iPhone, pick it from Files. If it's in an email or website, first use Share → Save to Files.</p></div>`;
    return;
  }
  main.innerHTML = `<div class="toolbar"></div><div class="subbar hidden"></div>
    <div class="size-strip">${leftOffCard(p, true)}${sizeChip(p, true)}</div>
    <div class="pages-box">
      <div class="pages ${tool !== 'view' ? 'drawing' : ''}"><div class="pages-inner"><div class="loading">Opening pattern…</div></div></div>
      <div class="zoom-ctl"><button data-act="zoom" data-dir="-1" aria-label="Zoom out">−</button><span class="zoom-lbl">100%</span><button data-act="zoom" data-dir="1" aria-label="Zoom in">+</button></div>
    </div>
    <div class="dock"></div>`;
  const my = ++pdfToken;
  ann = (await kvGet('ann:' + p.id)) || { pages: {} };
  if (!ann.marker || ann.marker.page == null) ann.marker = { on: !!ann.marker?.on, page: 1, y: 0.12, h: 0.035 };
  annUndo = [];
  refreshToolbar(); renderDock(p); refreshZoomLabel();
  try {
    await loadPdfJs();
    const data = await kvGet('pdf:' + p.id);
    if (my !== pdfToken) return;
    pdfDoc = await pdfjs.getDocument({ data: new Uint8Array(data) }).promise;
    if (my !== pdfToken) return;
    await buildPages(my);
  } catch (e) {
    console.error(e);
    const inner = $('.pages-inner'); if (inner) inner.innerHTML = `<div class="loading">Couldn't open this PDF. Try adding it again.</div>`;
  }
}

async function buildPages(my) {
  const inner = $('.pages-inner'); const pagesEl = $('.pages');
  pageInfo = [];
  for (let n = 1; n <= pdfDoc.numPages; n++) {
    const page = await pdfDoc.getPage(n);
    if (my !== pdfToken) return;
    const vp1 = page.getViewport({ scale: 1 });
    pageInfo.push({ n, page, w1: vp1.width, h1: vp1.height });
  }
  inner.innerHTML = '';
  for (const pi of pageInfo) {
    const div = document.createElement('div'); div.className = 'page'; div.dataset.n = pi.n;
    const canvas = document.createElement('canvas'); canvas.className = 'pdf';
    const ink = document.createElement('canvas'); ink.className = 'ink';
    div.append(canvas, ink); inner.append(div);
    Object.assign(pi, { div, canvas, ink, rendered: 0 });
    attachInk(ink, pi.n);
  }
  const marker = document.createElement('div'); marker.className = 'row-marker hidden';
  marker.innerHTML = `<div class="handle" aria-label="Drag row line">↕</div><div class="grow" aria-label="Drag to make the line taller">⇕</div>`;
  pagesEl.append(marker);
  setupMarker(marker);
  pagesEl.addEventListener('scroll', () => { marker.style.left = pagesEl.scrollLeft + 'px'; queueRender(); }, { passive: true });
  setupPinch(pagesEl, inner);
  layout();
  if (ann.marker.on) scrollMarkerIntoView(false);
  queueRender();
}

function pageWidth() { const pagesEl = $('.pages'); return Math.round(((pagesEl?.clientWidth || 360) - 16) * zoom); }
function inkDpr() { return Math.min(window.devicePixelRatio || 1, 2); }
function layout() {
  const inner = $('.pages-inner'); if (!inner) return;
  const w = pageWidth();
  inner.style.width = w + 'px';
  for (const pi of pageInfo) {
    const h = Math.round(w * pi.h1 / pi.w1);
    pi.div.style.width = w + 'px'; pi.div.style.height = h + 'px';
    // ink layer is cheap: redraw it right away at the new size
    const iw = Math.min(Math.round(w * inkDpr()), 4096);
    pi.ink.width = iw; pi.ink.height = Math.round(iw * pi.h1 / pi.w1);
    drawInk(pi.ink, pi.n);
  }
  placeMarker();
  refreshZoomLabel();
}

// Render the pages nearest the screen first, at the current zoom.
let renderBusy = false;
function queueRender() { clearTimeout(queueRender.t); queueRender.t = setTimeout(runRender, 60); }
async function runRender() {
  if (renderBusy) { queueRender(); return; }
  const pagesEl = $('.pages'); if (!pagesEl || !pageInfo.length) return;
  renderBusy = true; const my = ++renderToken;
  try {
    const mid = pagesEl.scrollTop + pagesEl.clientHeight / 2;
    const order = [...pageInfo].sort((a, b) => Math.abs(a.div.offsetTop + a.div.offsetHeight / 2 - mid) - Math.abs(b.div.offsetTop + b.div.offsetHeight / 2 - mid));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (const pi of order) {
      if (my !== renderToken) break;
      const w = pi.div.offsetWidth; if (!w) continue;
      let scale = (w * dpr) / pi.w1;
      const maxPx = 12_000_000; // keep memory sane on phones
      if (pi.w1 * scale * pi.h1 * scale > maxPx) scale = Math.sqrt(maxPx / (pi.w1 * pi.h1));
      if (Math.abs(pi.rendered - scale) < 0.01) continue;
      const vp = pi.page.getViewport({ scale });
      const c = document.createElement('canvas'); c.className = 'pdf';
      c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      await pi.page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      if (!pi.div.isConnected) break;
      pi.canvas.replaceWith(c); pi.canvas = c; pi.rendered = scale;
    }
  } catch (e) { console.warn(e); }
  renderBusy = false;
}

function setZoom(z, focusX, focusY) {
  const pagesEl = $('.pages'), inner = $('.pages-inner'); if (!pagesEl || !inner) return;
  z = Math.max(MIN_Z, Math.min(MAX_Z, z));
  const r = pagesEl.getBoundingClientRect();
  const fx = focusX ?? r.width / 2, fy = focusY ?? r.height / 2;
  // content point under the focus, as a fraction of the page stack
  const cx = (pagesEl.scrollLeft + fx - inner.offsetLeft) / inner.offsetWidth;
  const cy = (pagesEl.scrollTop + fy - inner.offsetTop) / inner.offsetHeight;
  zoom = z; layout();
  pagesEl.scrollLeft = inner.offsetLeft + cx * inner.offsetWidth - fx;
  pagesEl.scrollTop = inner.offsetTop + cy * inner.offsetHeight - fy;
  queueRender();
}

function setupPinch(pagesEl, inner) {
  let start = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  pagesEl.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 2) return;
    pinching = true; cancelStroke();
    const r = pagesEl.getBoundingClientRect();
    const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left, my = (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top;
    start = { d: dist(e.touches), z: zoom, mx, my, ox: pagesEl.scrollLeft + mx - inner.offsetLeft, oy: pagesEl.scrollTop + my - inner.offsetTop, s: 1 };
    inner.style.transformOrigin = `${start.ox}px ${start.oy}px`;
    $('.row-marker')?.classList.add('hidden');
    e.preventDefault();
  }, { passive: false });
  pagesEl.addEventListener('touchmove', (e) => {
    if (!start || e.touches.length !== 2) return;
    e.preventDefault();
    const z = Math.max(MIN_Z, Math.min(MAX_Z, start.z * dist(e.touches) / start.d));
    start.s = z / start.z;
    inner.style.transform = `scale(${start.s})`;
  }, { passive: false });
  const end = (e) => {
    if (!start || (e.touches && e.touches.length >= 2)) return;
    const s = start; start = null;
    inner.style.transform = ''; inner.style.transformOrigin = '';
    pinching = false;
    setZoom(s.z * s.s, s.mx, s.my);
  };
  pagesEl.addEventListener('touchend', end); pagesEl.addEventListener('touchcancel', end);
}
// Stop iPhone Safari zooming the whole app instead of the pattern.
['gesturestart', 'gesturechange'].forEach((t) => document.addEventListener(t, (e) => e.preventDefault(), { passive: false }));

function drawInk(canvas, n) {
  const ctx = canvas.getContext('2d'); const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  for (const m of ann?.pages[n] || []) {
    if (m.t === 'text') {
      const fs = m.s * W;
      ctx.font = `600 ${fs}px -apple-system, Segoe UI, sans-serif`;
      ctx.textBaseline = 'middle';
      const tw = ctx.measureText(m.text).width;
      ctx.fillStyle = 'rgba(255,255,255,.85)';
      ctx.fillRect(m.x * W - fs * .25, m.y * H - fs * .7, tw + fs * .5, fs * 1.4);
      ctx.fillStyle = m.c; ctx.fillText(m.text, m.x * W, m.y * H);
      continue;
    }
    ctx.save();
    ctx.globalAlpha = m.t === 'hl' ? 0.38 : 1;
    ctx.globalCompositeOperation = m.t === 'hl' ? 'multiply' : 'source-over';
    ctx.strokeStyle = m.c; ctx.lineWidth = m.w * W; ctx.lineCap = m.t === 'hl' ? 'butt' : 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    m.p.forEach(([x, y], i) => (i ? ctx.lineTo(x * W, y * H) : ctx.moveTo(x * W, y * H)));
    if (m.p.length === 1) ctx.lineTo(m.p[0][0] * W + 0.5, m.p[0][1] * H);
    ctx.stroke(); ctx.restore();
  }
}

let cancelStroke = () => {};
function attachInk(canvas, n) {
  let cur = null; const active = new Set();
  const pt = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
  const eraseAt = (x, y) => {
    const list = ann.pages[n] || []; const rect = canvas.getBoundingClientRect(); const tol = 14 / rect.width;
    const ar = rect.height / rect.width;
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      const hit = m.t === 'text'
        ? (x > m.x - tol && x < m.x + m.s * m.text.length * 0.6 + tol && Math.abs(y - m.y) * ar < m.s + tol)
        : m.p.some(([px, py]) => Math.hypot(px - x, (py - y) * ar) < tol + m.w / 2);
      if (hit) { list.splice(i, 1); annUndo.push({ n, m, i, type: 'remove' }); drawInk(canvas, n); saveAnn(); return; }
    }
  };
  const abort = () => {
    if (cur && !cur.erase) { const list = ann.pages[n] || []; const i = list.indexOf(cur); if (i >= 0) list.splice(i, 1); drawInk(canvas, n); }
    cur = null;
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (tool === 'view') return;
    active.add(e.pointerId);
    if (active.size > 1 || pinching) { abort(); return; } // second finger = pinch, not drawing
    e.preventDefault(); canvas.setPointerCapture(e.pointerId);
    cancelStroke = abort;
    const [x, y] = pt(e);
    if (tool === 'erase') { cur = { erase: true }; eraseAt(x, y); return; }
    if (tool === 'text') { addTextNote(n, x, y, canvas); return; }
    cur = { t: tool, c: inkColor, w: tool === 'hl' ? 0.022 : 0.004, p: [[x, y]] };
    (ann.pages[n] ||= []).push(cur);
    drawInk(canvas, n);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!cur || pinching) return; e.preventDefault();
    const [x, y] = pt(e);
    if (cur.erase) return eraseAt(x, y);
    if (cur.t === 'hl') { cur.p[1] = [x, cur.p[0][1]]; } // highlighter draws straight across a line
    else cur.p.push([x, y]);
    drawInk(canvas, n);
  });
  const end = (e) => {
    active.delete(e.pointerId);
    if (cur && !cur.erase) {
      if (cur.p.length < 2 && cur.t === 'hl') { abort(); return; }
      cur.p = cur.p.map(([x, y]) => [Math.round(x * 1e4) / 1e4, Math.round(y * 1e4) / 1e4]);
      annUndo.push({ n, m: cur, type: 'add' }); saveAnn();
    }
    cur = null;
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', (e) => { active.delete(e.pointerId); abort(); });
}

function addTextNote(n, x, y, canvas) {
  openSheet(`<h2>Add a note</h2>
    <div class="field"><input id="f-note" placeholder="e.g. MY SIZE ↓, or 'did 4 reps'" maxlength="40"></div>
    <button class="big-btn" data-primary id="note-ok">Add to pattern</button>`, (s) => {
    const inp = $('#f-note', s); inp.focus();
    $('#note-ok', s).addEventListener('click', () => {
      const text = inp.value.trim(); closeSheet(); if (!text) return;
      const m = { t: 'text', c: PEN_COLORS.includes(inkColor) ? inkColor : PEN_COLORS[0], x, y, s: 0.03, text };
      (ann.pages[n] ||= []).push(m); annUndo.push({ n, m, type: 'add' });
      drawInk(canvas, n); saveAnn();
    });
  });
}

function inkUndo() {
  const u = annUndo.pop(); if (!u) return toast('No pen marks to undo');
  const list = (ann.pages[u.n] ||= []);
  if (u.type === 'add') { const i = list.lastIndexOf(u.m); if (i >= 0) list.splice(i, 1); }
  else list.splice(Math.min(u.i, list.length), 0, u.m);
  const pi = pageInfo.find((x) => x.n === u.n); if (pi) drawInk(pi.ink, u.n);
  saveAnn();
}

/* Row line: a highlight bar that keeps your place. Stored as page + position on that page, so zooming never moves it. */
function markerContentY() {
  const pi = pageInfo.find((x) => x.n === ann.marker.page) || pageInfo[0];
  const inner = $('.pages-inner');
  return { top: inner.offsetTop + pi.div.offsetTop + ann.marker.y * pi.div.offsetHeight, h: ann.marker.h * pi.div.offsetHeight };
}
function contentYToMarker(y) {
  const inner = $('.pages-inner');
  let best = pageInfo[0];
  for (const pi of pageInfo) if (inner.offsetTop + pi.div.offsetTop <= y) best = pi;
  const top = inner.offsetTop + best.div.offsetTop;
  ann.marker.page = best.n;
  ann.marker.y = Math.max(0, Math.min(0.99, (y - top) / best.div.offsetHeight));
}
function placeMarker() {
  const el = $('.row-marker'), pagesEl = $('.pages');
  if (!el || !pageInfo.length) return;
  el.classList.toggle('hidden', !ann.marker.on || pinching);
  if (!ann.marker.on) return;
  const { top, h } = markerContentY();
  el.style.top = top + 'px'; el.style.height = Math.max(12, h) + 'px';
  el.style.left = pagesEl.scrollLeft + 'px'; el.style.width = pagesEl.clientWidth + 'px';
}
function setupMarker(el) {
  const drag = (h, onMove) => {
    let y0 = 0, start = null;
    h.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); h.setPointerCapture(e.pointerId); y0 = e.clientY; start = markerContentY(); });
    h.addEventListener('pointermove', (e) => { if (!start) return; e.preventDefault(); onMove(e.clientY - y0, start); placeMarker(); });
    const end = () => { if (start) { start = null; saveAnn(); } };
    h.addEventListener('pointerup', end); h.addEventListener('pointercancel', end);
  };
  drag($('.handle', el), (dy, s) => contentYToMarker(s.top + dy));
  drag($('.grow', el), (dy, s) => {
    const pi = pageInfo.find((x) => x.n === ann.marker.page);
    ann.marker.h = Math.max(0.012, Math.min(0.3, (s.h + dy) / pi.div.offsetHeight));
  });
}
function scrollMarkerIntoView(smooth = true) {
  const pagesEl = $('.pages'); if (!pagesEl || !ann.marker.on) return;
  const { top } = markerContentY();
  if (top < pagesEl.scrollTop + 40 || top > pagesEl.scrollTop + pagesEl.clientHeight - 180) {
    pagesEl.scrollTo({ top: top - pagesEl.clientHeight / 3, behavior: smooth ? 'smooth' : 'auto' });
  }
}
function moveMarker(dir) {
  const { top, h } = markerContentY();
  contentYToMarker(top + dir * h * 0.9);
  placeMarker(); saveAnn(); scrollMarkerIntoView();
}

/* File pickers */
function pickFile(accept) {
  return new Promise((res) => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = accept;
    i.onchange = () => res(i.files[0] || null);
    i.click();
  });
}
async function addPdf() {
  const p = proj(); const f = await pickFile('application/pdf,.pdf');
  if (!f) return;
  if (p.hasPdf && !confirm('Replace the current pattern? Your pen marks on it will be removed.')) return;
  closeSheet();
  await kvSet('pdf:' + p.id, await f.arrayBuffer());
  await kvDel('ann:' + p.id);
  p.hasPdf = true; p.pdfName = f.name; p.updated = Date.now(); save();
  view.tab = 'pattern'; zoom = 1; render();
}

/* ================= Glossary ================= */
let gQuery = '', gCat = 'All', gOpen = new Set();
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9&]/g, '');
function termScore(t, q) {
  if (!q) return 1;
  const qn = norm(q); if (!qn) return 1;
  const abs = [t.ab, ...(t.aka || [])].flatMap((a) => a.split('/')).map(norm);
  if (abs.some((a) => a === qn)) return 100;
  if (abs.some((a) => a.startsWith(qn))) return 80;
  if (qn.length >= 2 && abs.some((a) => a.includes(qn))) return 60;
  const ql = q.toLowerCase().trim();
  if (t.full.toLowerCase().split(/[^a-z]+/).some((w) => w.startsWith(ql)) || t.full.toLowerCase().includes(ql) && ql.length >= 3) return 40;
  if (ql.length >= 3 && t.cat.toLowerCase().startsWith(ql.slice(0, Math.min(ql.length, 7)))) return 30; // "decrease" → all Decreases
  if (ql.length >= 3 && new RegExp(`\\b${ql.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i').test(t.desc)) return 10;
  return 0;
}
function renderGlossaryPage() {
  closePdf();
  app.innerHTML = `<header class="topbar"><button class="icon-btn" data-act="home" aria-label="Back">‹</button><h1>Stitch glossary</h1></header><main id="main" class="scroll"></main>`;
  renderGlossary($('#main'));
}
function renderGlossary(main) {
  const all = [...myTerms.map((t) => ({ ...t, mine: true, cat: 'Mine' })), ...GLOSSARY];
  const cats = ['All', ...new Set(all.map((t) => t.cat))];
  main.innerHTML = `
    <input class="search" id="g-search" type="search" placeholder="Search: kfb, ssk, purl, decrease…" value="${esc(gQuery)}" autocomplete="off" autocapitalize="off" spellcheck="false">
    <div class="cat-row">${cats.map((c) => `<button data-act="gcat" data-cat="${esc(c)}" class="${c === gCat ? 'on' : ''}">${esc(c)}</button>`).join('')}</div>
    <div id="g-list"></div>
    <button class="big-btn secondary" data-act="add-term" style="margin-top:8px">+ Add my own abbreviation</button>
    <p class="small-print">Patterns sometimes use their own abbreviations; check the pattern's key if something here doesn't match.</p>`;
  const list = $('#g-list');
  const draw = () => {
    const q = gQuery.trim();
    const items = all.map((t) => [t, termScore(t, q)]).filter(([t, s]) => s > 0 && (gCat === 'All' || t.cat === gCat))
      .sort((a, b) => b[1] - a[1]).map(([t]) => t);
    list.innerHTML = items.length ? items.map((t, idx) => {
      const key = t.cat + ':' + t.ab; const open = gOpen.has(key) || (q && (items.length <= 2 || (idx === 0 && termScore(t, q) >= 80)));
      return `<div class="term"><button data-act="gterm" data-key="${esc(key)}">
        <span class="ab">${esc(t.ab)}</span><span class="full">${esc(t.full)}</span>${t.mine ? '<span class="mine">MINE</span>' : ''}<span style="color:var(--muted)">${open ? '▴' : '▾'}</span></button>
        ${open ? `<div class="desc">${esc(t.desc)}
          ${t.steps ? `<ol>${t.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}
          <div><span class="tag">${esc(t.cat)}</span></div>
          <a href="https://www.youtube.com/results?search_query=${encodeURIComponent(t.search || ('knitting ' + t.full))}" target="_blank" rel="noopener">▶ Watch how-to videos</a>
          ${t.mine ? `<div><button class="danger" style="margin-top:8px;font-size:14px" data-act="del-term" data-id="${t.id}">Delete</button></div>` : ''}
        </div>` : ''}</div>`;
    }).join('') : `<div class="empty">Nothing found for "${esc(gQuery)}".<br>You can add it with the button below.</div>`;
  };
  draw();
  $('#g-search').addEventListener('input', (e) => { gQuery = e.target.value; draw(); });
  main._drawGlossary = draw;
}
function addTermSheet() {
  openSheet(`<h2>Add an abbreviation</h2>
    <div class="field"><label>Abbreviation</label><input id="t-ab" placeholder="e.g. k2tog tbl" autocapitalize="off"></div>
    <div class="field"><label>Stands for</label><input id="t-full" placeholder="Knit 2 together through back loop"></div>
    <div class="field"><label>How to do it</label><textarea id="t-desc" placeholder="Your own notes / what the pattern's key says"></textarea></div>
    <button class="big-btn" data-act="save-term">Save</button>`);
}

/* ================= Wake lock ================= */
let wakeOn = false, wakeLock = null;
async function setWake(on) {
  wakeOn = on;
  try {
    if (on && 'wakeLock' in navigator) { wakeLock = await navigator.wakeLock.request('screen'); }
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
    if (on && !('wakeLock' in navigator)) { toast('Your phone doesn\'t support keeping the screen on here'); wakeOn = false; }
    else toast(on ? 'Screen will stay on' : 'Screen can sleep again');
  } catch { toast('Couldn\'t keep the screen on'); wakeOn = false; }
  $('[data-act="wake"]')?.classList.toggle('on', wakeOn);
}
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && wakeOn) { try { wakeLock = await navigator.wakeLock.request('screen'); } catch {} }
});

/* ================= Backup ================= */
const toB64 = (buf) => { let s = ''; const b = new Uint8Array(buf); for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = (s) => { const bin = atob(s); const b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return b.buffer; };
async function exportBackup() {
  closeSheet(); toast('Preparing backup…');
  const out = { app: 'stitchcount', version: 1, date: new Date().toISOString(), projects, myTerms, ann: {}, pdf: {} };
  for (const p of projects) {
    const a = await kvGet('ann:' + p.id); if (a) out.ann[p.id] = a;
    if (p.hasPdf) { const d = await kvGet('pdf:' + p.id); if (d) out.pdf[p.id] = toB64(d); }
  }
  const name = `stitch-count-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([JSON.stringify(out)], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Stitch Count backup' }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function importBackup() {
  const f = await pickFile('application/json,.json'); if (!f) return;
  let data; try { data = JSON.parse(await f.text()); } catch { return toast('That file isn\'t a backup'); }
  if (data.app !== 'stitchcount' || !Array.isArray(data.projects)) return toast('That file isn\'t a Stitch Count backup');
  if (!confirm(`Restore ${data.projects.length} project(s) from ${data.date?.slice(0, 10) || 'backup'}? They'll be added next to your current projects.`)) return;
  for (const p of data.projects) {
    const old = p.id; p.id = projects.some((x) => x.id === old) ? uid() : old;
    if (data.ann?.[old]) await kvSet('ann:' + p.id, data.ann[old]);
    if (data.pdf?.[old]) await kvSet('pdf:' + p.id, fromB64(data.pdf[old]));
    projects.push(normalize(p));
  }
  for (const t of data.myTerms || []) if (!myTerms.some((m) => m.id === t.id)) myTerms.push(t);
  await kvSet('projects', projects); await kvSet('myterms', myTerms);
  closeSheet(); render(); toast('Backup restored');
}

/* ================= Actions ================= */
const isStandalone = () => window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

async function handle(act, d) {
  const p = proj();
  switch (act) {
    case 'home': view = { name: 'home' }; render(); break;
    case 'open': view = { name: 'project', id: d.id, tab: 'counters' }; zoom = 1; render(); break;
    case 'home-glossary': view = { name: 'glossary' }; render(); break;
    case 'tab': view.tab = d.tab; render(); break;
    case 'inc': bump(d.id, 1); break;
    case 'dec': bump(d.id, -1); break;
    case 'undo': undo(); break;
    case 'wake': setWake(!wakeOn); break;
    case 'new-project': {
      openSheet(`<h2>New project</h2><div class="field"><label>Name</label><input id="f-pname" placeholder="e.g. Cozy raglan sweater"></div>
        <button class="big-btn" data-primary data-act="create-project">Create</button>
        <p class="small-print">It starts with 3 counters: <b>Cast on</b> (flashes every 10 and adds to the needle total), <b>Stitches on needle</b> and <b>Rows</b>. Rename, fold away or delete any of them.</p>`,
        (s) => $('#f-pname', s).focus());
      break;
    }
    case 'create-project': {
      const np = newProject($('#f-pname').value.trim() || 'My project');
      projects.push(np); save(); closeSheet();
      view = { name: 'project', id: np.id, tab: 'counters' }; render(); break;
    }
    case 'project-menu': projectMenu(); break;
    case 'home-menu': homeMenu(); break;
    case 'type-value': typeValueSheet(d.id); break;
    case 'save-typed': {
      const v = num($('#f-typed').value, NaN); if (!Number.isFinite(v)) return toast('Type a number');
      const link = $('#f-typed-link')?.checked;
      closeSheet(); setValue(d.id, v, link); toast('Updated (↶ to undo)'); break;
    }
    case 'toggle-collapse': { const c = p.counters.find((x) => x.id === d.id); c.collapsed = !c.collapsed; save(); refreshCounters(); break; }
    case 'edit-counter': editCounterSheet(d.id); break;
    case 'save-counter': saveCounterFromSheet(d.id); break;
    case 'move-counter': {
      const c = p.counters.find((x) => x.id === d.id); readCounterSheet(c);
      const i = p.counters.indexOf(c), j = i + num(d.dir);
      if (j < 0 || j >= p.counters.length) return;
      [p.counters[i], p.counters[j]] = [p.counters[j], p.counters[i]];
      save(); render(); editCounterSheet(c.id);
      $('#sheet details:nth-of-type(4)')?.setAttribute('open', '');
      toast(`Moved ${d.dir < 0 ? 'up' : 'down'}`); break;
    }
    case 'reset-counter': {
      const c = p.counters.find((x) => x.id === d.id); pushUndo(p); c.value = c.repeat > 0 ? 1 : (c.start || 0); save(); closeSheet(); render(); toast(`${c.name} reset (↶ to undo)`); break;
    }
    case 'dup-counter': {
      const c = p.counters.find((x) => x.id === d.id);
      const copy = { ...c, id: uid(), name: c.name + ' (copy)', value: c.repeat > 0 ? 1 : (c.start || 0) };
      p.counters.splice(p.counters.indexOf(c) + 1, 0, copy); save(); closeSheet(); render(); break;
    }
    case 'del-counter': {
      const c = p.counters.find((x) => x.id === d.id);
      if (!confirm(`Delete "${c.name}"? (Tip: you can fold it away instead by tapping its name.)`)) return;
      p.counters = p.counters.filter((x) => x.id !== d.id);
      p.counters.forEach((x) => { if (x.addTo === d.id) x.addTo = null; if (x.resetOnInc === d.id) x.resetOnInc = null; if (x.wrapAdd === d.id) x.wrapAdd = null; });
      save(); closeSheet(); render(); break;
    }
    case 'add-counter': addCounterSheet(); break;
    case 'add-preset': addPreset(d.preset); break;
    case 'left-off': leftOffSheet(); break;
    case 'goto-diary': view.tab = 'diary'; render(); break;
    case 'save-left-off': {
      const ended = $('#lo-ended').value.trim(), next = $('#lo-next').value.trim();
      if (!ended && !next) return toast('Write where you stopped first');
      const snap = $('#lo-snap')?.checked ? $('#sheet')._snap : '';
      p.leftOff = { ended, next, date: isoDate(), snap };
      if ($('#lo-diary').checked) {
        const text = [ended && `Stopped: ${ended}`, next && `Next: ${next}`].filter(Boolean).join('\n');
        p.diary.push({ id: uid(), date: isoDate(), text, snap, kind: 'stop' });
      }
      p.updated = Date.now(); save(); closeSheet(); render(); toast('Saved. See you next time! 🧶'); break;
    }
    case 'clear-left-off': p.leftOff = null; save(); closeSheet(); render(); break;
    case 'new-entry': entrySheet(); break;
    case 'edit-entry': entrySheet(d.id); break;
    case 'save-entry': {
      const text = $('#e-text').value.trim(); if (!text) return toast('Write something first');
      const date = $('#e-date').value || isoDate();
      if (d.id) Object.assign(p.diary.find((x) => x.id === d.id), { text, date });
      else p.diary.push({ id: uid(), date, text });
      save(); closeSheet(); render(); break;
    }
    case 'del-entry': if (confirm('Delete this diary entry?')) { p.diary = p.diary.filter((x) => x.id !== d.id); save(); closeSheet(); render(); } break;
    case 'edit-size': sizeSheet(); break;
    case 'save-size': p.size = $('#f-size').value.trim(); save(); closeSheet(); updateSizeChips(p); break;
    case 'edit-notes': notesSheet(); break;
    case 'save-notes': {
      p.notes = $('#f-notes').value; save(); closeSheet();
      const nc = $('.notes-card'); if (nc) nc.outerHTML = notesCard(p); break;
    }
    case 'rename-project': {
      openSheet(`<h2>Rename project</h2><div class="field"><input id="f-rename" value="${esc(p.name)}"></div>
        <button class="big-btn" data-primary data-act="save-rename">Save</button>`, (s) => { const i = $('#f-rename', s); i.focus(); i.select(); });
      break;
    }
    case 'save-rename': { const n = $('#f-rename').value.trim(); if (n) { p.name = n; save(); } closeSheet(); const h = $('.topbar h1'); if (h) h.textContent = p.name; break; }
    case 'reset-all': if (confirm('Reset every counter in this project?')) { pushUndo(p); p.counters.forEach((c) => (c.value = c.repeat > 0 ? 1 : (c.start || 0))); save(); closeSheet(); render(); toast('Reset (↶ to undo)'); } break;
    case 'dup-project': {
      const cp = JSON.parse(JSON.stringify(p)); const map = {};
      cp.id = uid(); cp.name = p.name + ' (copy)'; cp.updated = Date.now(); cp.created = Date.now(); cp.hasPdf = false;
      cp.started = isoDate(); cp.finished = ''; cp.diary = []; cp.leftOff = null;
      cp.counters.forEach((c) => { map[c.id] = uid(); });
      cp.counters.forEach((c) => { c.id = map[c.id]; c.value = c.repeat > 0 ? 1 : (c.start || 0); c.addTo = c.addTo && map[c.addTo]; c.resetOnInc = c.resetOnInc && map[c.resetOnInc]; c.wrapAdd = c.wrapAdd && map[c.wrapAdd]; });
      if (p.hasPdf) { await kvSet('pdf:' + cp.id, await kvGet('pdf:' + p.id)); cp.hasPdf = true; }
      projects.push(cp); save(); closeSheet(); view = { name: 'project', id: cp.id, tab: 'counters' }; render(); toast('Copied (pattern included, marks not)'); break;
    }
    case 'del-project': {
      if (!confirm(`Delete "${p.name}" and its pattern? This can't be undone.`)) return;
      projects = projects.filter((x) => x.id !== p.id); await kvDel('pdf:' + p.id); await kvDel('ann:' + p.id);
      save(); closeSheet(); view = { name: 'home' }; render(); break;
    }
    case 'pick-pdf': addPdf(); break;
    case 'remove-pdf': if (confirm('Remove the pattern PDF and its marks?')) { await kvDel('pdf:' + p.id); await kvDel('ann:' + p.id); p.hasPdf = false; save(); closeSheet(); render(); } break;
    case 'clear-ink': if (confirm('Remove all pen marks, highlights and notes from this pattern?')) { await kvSet('ann:' + p.id, { pages: {}, marker: ann?.marker }); closeSheet(); render(); } break;
    case 'tool':
      tool = d.tool;
      if (tool === 'hl' && !HL_COLORS.includes(inkColor)) inkColor = HL_COLORS[0];
      if ((tool === 'pen' || tool === 'text') && !PEN_COLORS.includes(inkColor)) inkColor = PEN_COLORS[0];
      refreshToolbar(); break;
    case 'color': inkColor = d.color; refreshToolbar(); break;
    case 'ink-undo': inkUndo(); break;
    case 'marker': {
      ann.marker.on = !ann.marker.on;
      if (ann.marker.on) { const pagesEl = $('.pages'); if (pagesEl && pageInfo.length) contentYToMarker(pagesEl.scrollTop + pagesEl.clientHeight * 0.3); }
      placeMarker(); refreshToolbar(); saveAnn(); break;
    }
    case 'marker-move': moveMarker(num(d.dir)); break;
    case 'zoom': if (pageInfo.length) setZoom(zoom + num(d.dir) * 0.25); break;
    case 'gcat': gCat = d.cat; render2Glossary(); break;
    case 'gterm': gOpen.has(d.key) ? gOpen.delete(d.key) : gOpen.add(d.key); $('#main')._drawGlossary?.(); break;
    case 'add-term': addTermSheet(); break;
    case 'save-term': {
      const ab = $('#t-ab').value.trim(); if (!ab) return toast('Add the abbreviation');
      myTerms.push({ id: uid(), ab, full: $('#t-full').value.trim() || ab, desc: $('#t-desc').value.trim() });
      await kvSet('myterms', myTerms); closeSheet(); gCat = 'Mine'; render2Glossary(); break;
    }
    case 'del-term': myTerms = myTerms.filter((t) => t.id !== d.id); await kvSet('myterms', myTerms); render2Glossary(); break;
    case 'export': exportBackup(); break;
    case 'import': importBackup(); break;
    case 'howto': openSheet(`<h2>Put it on your Home Screen</h2><ol style="line-height:1.7;padding-left:20px">
      <li>Open this page in <b>Safari</b>.</li><li>Tap the <b>Share</b> button (square with an arrow).</li>
      <li>Scroll down and tap <b>Add to Home Screen</b>, then <b>Add</b>.</li><li>Open it from the new icon. It works offline after that.</li></ol>
      <p class="small-print">Your projects live on this phone inside the Home Screen app. Opening the page in Safari instead shows a separate, empty copy.</p>`); break;
  }
}
function render2Glossary() { const m = $('#main'); if (m) { const y = m.scrollTop; renderGlossary(m); m.scrollTop = y; } }

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]'); if (!el || el.disabled) return;
  if (el.tagName === 'A') return;
  handle(el.dataset.act, el.dataset);
});
// Avoid double-tap zoom on fast counter taps
document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
let rT; window.addEventListener('resize', () => { clearTimeout(rT); rT = setTimeout(() => { if (pageInfo.length) { layout(); queueRender(); } }, 250); });

/* ================= Start ================= */
(async function start() {
  try {
    projects = ((await kvGet('projects')) || []).map(normalize);
    myTerms = (await kvGet('myterms')) || [];
  } catch (e) { console.error(e); }
  navigator.storage?.persist?.().catch(() => {});
  // Pick up where you left off
  try {
    const last = JSON.parse(localStorage.getItem('lastView') || 'null');
    if (last && projects.some((p) => p.id === last.id)) view = { name: 'project', id: last.id, tab: last.tab || 'counters' };
  } catch {}
  render();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
