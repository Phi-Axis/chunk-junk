'use strict';

/* ========== データ ========== */
const STORE_KEY = 'chunk-drill.v1';
const TYPES = {
  grammar: { label: '文法固定型',     tag: '文法', prompt: '日本語' },
  vocab:   { label: '語彙固定型',     tag: '語彙', prompt: '日本語' },
  scene:   { label: '情景反射型',     tag: '主役', prompt: '情景' },
  chain:   { label: 'チャンク連結型', tag: '主役', prompt: '日本語' },
};
const RATES = [0.5, 0.7, 0.9, 1.0, 1.2];

let db = load();

function load() {
  try {
    const d = JSON.parse(localStorage.getItem(STORE_KEY));
    if (d && Array.isArray(d.materials)) {
      return { materials: d.materials, settings: Object.assign({ rate: 0.9 }, d.settings || {}) };
    }
  } catch (e) {}
  return { materials: [], settings: { rate: 0.9 } };
}
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(db)); return true; }
  catch (e) { alert('端末に保存できませんでした。空き容量を確認してください。'); return false; }
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function pad(n) { return String(n).padStart(2, '0'); }
function today() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function fmtDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  const w = '日月火水木金土'[new Date(y, m - 1, d).getDay()];
  return `${y}.${pad(m)}.${pad(d)}（${w}）`;
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const $ = id => document.getElementById(id);

/* ========== 画面切替 ========== */
function show(name) {
  document.querySelectorAll('.view').forEach(v => { v.hidden = v.id !== 'v-' + name; });
  if (name !== 'practice') { stopSpeech(); releaseAudio(); }
  if (name === 'home') {
    if (swReloadPending) { location.reload(); return; }
    renderHome();
  }
}
document.querySelectorAll('[data-home]').forEach(b => b.addEventListener('click', () => show('home')));

/* ========== ホーム ========== */
function sortMats(a, b) { return b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0); }

function matHTML(m) {
  return `<div class="mat">
    <button class="mat-main" data-open="${m.id}">
      <div class="mat-meta"><span>${fmtDate(m.date)}</span><span class="badge">${TYPES[m.type].label}</span>${audioMeta.has(m.id) ? '<span class="has-audio">♪ 音声</span>' : ''}</div>
      <div class="mat-focus" lang="ko">${esc(m.focus)}</div>
      ${m.focusNote ? `<div class="mat-note">${esc(m.focusNote)}</div>` : ''}
    </button>
    <button class="mat-edit" data-edit="${m.id}">編集</button>
  </div>`;
}
function renderHome() {
  const t = today();
  const all = db.materials.slice().sort(sortMats);
  const todays = all.filter(m => m.date === t);
  const past = all.filter(m => m.date !== t);
  $('todayList').innerHTML = todays.length ? todays.map(matHTML).join('')
    : '<div class="empty">今日の教材はまだ登録されていません。</div>';
  $('pastList').innerHTML = past.length ? past.map(matHTML).join('')
    : '<div class="empty">過去の教材はありません。</div>';
}
$('v-home').addEventListener('click', e => {
  const o = e.target.closest('[data-open]');
  if (o) return startPractice(o.dataset.open);
  const ed = e.target.closest('[data-edit]');
  if (ed) return openEdit(ed.dataset.edit);
});
$('newBtn').addEventListener('click', () => {
  $('importText').value = '';
  $('importMsg').textContent = '';
  show('import');
});

/* ========== 取り込み（貼り付け） ========== */
function normType(t) {
  const s = String(t ?? '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'grammar' || s.includes('文法') || s === '1' || s === '①') return 'grammar';
  if (s === 'vocab' || s === 'vocabulary' || s.includes('語彙') || s === '2' || s === '②') return 'vocab';
  if (s === 'scene' || s.includes('情景') || s === '3' || s === '③') return 'scene';
  if (s === 'chain' || s === 'chunk' || s.includes('連結') || s === '4' || s === '④') return 'chain';
  return null;
}
function normDate(d) {
  const m = String(d ?? '').trim().match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  return m ? `${m[1]}-${pad(m[2])}-${pad(m[3])}` : today();
}
function str(v) { return v == null ? '' : String(v).trim(); }

function normItem(it, type, n) {
  if (typeof it !== 'object' || !it) throw new Error(`${n}問目の形式が正しくありません。`);
  const scene = str(it.scene ?? it.situation);
  const ja = str(it.ja ?? it.japanese ?? it.jp);
  let prompt = str(it.prompt) || (type === 'scene' ? (scene || ja) : (ja || scene));
  let explanation = str(it.explanation ?? it.commentary ?? it.note ?? it.解説);
  // 情景型で日本語訳も付いている場合は解説の先頭に添える
  if (type === 'scene' && scene && ja && prompt === scene) explanation = `訳：${ja}` + (explanation ? '\n\n' + explanation : '');
  const ko = str(it.ko ?? it.korean ?? it.answer);
  let chunks = it.chunks;
  if (typeof chunks === 'string') chunks = chunks.split(/\n|＋|\+|\//);
  chunks = Array.isArray(chunks) ? chunks.map(str).filter(Boolean) : [];
  if (!prompt) throw new Error(`${n}問目に日本語または情景（ja / scene）がありません。`);
  if (!ko) throw new Error(`${n}問目に韓国語（ko）がありません。`);
  return { prompt, ko, chunks, explanation };
}
function normMaterial(m, n) {
  if (typeof m !== 'object' || !m) throw new Error('教材の形式が正しくありません。');
  const type = normType(m.type ?? m.training ?? m.種類);
  const head = n > 1 ? `${n}つ目の教材：` : '';
  if (!type) throw new Error(head + 'トレーニングの種類（type）が読み取れません。\ngrammar / vocab / scene / chain のいずれかにしてください。');
  const items = m.items ?? m.questions ?? m.problems;
  if (!Array.isArray(items) || !items.length) throw new Error(head + '問題（items）がありません。');
  let list;
  try { list = items.map((it, i) => normItem(it, type, i + 1)); }
  catch (e) { throw new Error(head + e.message); }
  const focus = str(m.focus ?? m.grammar ?? m.vocab ?? m.vocabulary ?? m.theme ?? m.title) || TYPES[type].label;
  const focusNote = str(m.focus_note ?? m.focusNote ?? m.focus_ja ?? m.meaning);
  return { id: uid(), date: normDate(m.date), type, focus, focusNote, items: list, createdAt: Date.now() };
}
function tryParse(t) {
  try { return JSON.parse(t); } catch (e) {}
  // よくある崩れ（全角引用符・末尾カンマ）を直して再挑戦
  const fixed = t.replace(/[“”„]/g, '"').replace(/,\s*([}\]])/g, '$1');
  try { return JSON.parse(fixed); } catch (e) {}
  return undefined;
}
function parseInput(text) {
  const raw = text.trim();
  if (!raw) throw new Error('教材が貼り付けられていません。');
  const blocks = [];
  const re = /```[a-zA-Z]*\s*([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(raw))) blocks.push(m[1].trim());
  if (!blocks.length) {
    const s = raw.search(/[\[{]/);
    const e = Math.max(raw.lastIndexOf('}'), raw.lastIndexOf(']'));
    blocks.push(s >= 0 && e > s ? raw.slice(s, e + 1) : raw);
  }
  const out = [];
  for (const b of blocks) {
    const v = tryParse(b);
    if (v === undefined) throw new Error('教材を読み取れませんでした。\nChatGPTが出力したJSONを、最初の { から最後の } まで丸ごと貼り付けてください。');
    const arr = Array.isArray(v) ? v : (v && Array.isArray(v.materials) ? v.materials : [v]);
    out.push(...arr);
  }
  return out.map((x, i) => normMaterial(x, out.length > 1 ? i + 1 : 1));
}

$('pasteBtn').addEventListener('click', async () => {
  try {
    const t = await navigator.clipboard.readText();
    if (t) { $('importText').value = t; $('importMsg').textContent = ''; }
  } catch (e) {
    $('importMsg').textContent = 'クリップボードを読み取れませんでした。入力欄を長押しして「ペースト」してください。';
  }
});
$('importBtn').addEventListener('click', () => {
  let mats;
  try { mats = parseInput($('importText').value); }
  catch (e) { $('importMsg').textContent = e.message; return; }
  db.materials.push(...mats);
  if (!save()) { db.materials.splice(-mats.length); return; }
  if (mats.length === 1) startPractice(mats[0].id);
  else show('home');
});

/* ========== 編集 ========== */
let draft = null;

function openEdit(id) {
  const m = db.materials.find(x => x.id === id);
  if (!m) return;
  draft = JSON.parse(JSON.stringify(m));
  renderEdit();
  show('edit');
  $('editBody').scrollTop = 0;
}
function renderEdit() {
  const d = draft;
  const pLabel = TYPES[d.type].prompt;
  $('editBody').innerHTML = `
    <label class="field"><span>日付</span><input type="date" data-k="date" value="${esc(d.date)}"></label>
    <label class="field"><span>トレーニングの種類</span><select data-k="type">
      ${Object.entries(TYPES).map(([k, v]) => `<option value="${k}"${k === d.type ? ' selected' : ''}>${v.label}</option>`).join('')}
    </select></label>
    <label class="field"><span>主役となる文法・語彙</span><input data-k="focus" class="ko-in" lang="ko" value="${esc(d.focus)}"></label>
    <label class="field"><span>主役の意味（任意）</span><input data-k="focusNote" value="${esc(d.focusNote)}"></label>
    ${audioBoxHTML(d.id)}
    ${d.items.map((it, i) => `
      <div class="ed-item">
        <div class="ed-head">問題 ${i + 1}<button class="ed-del" data-del="${i}">この問題を削除</button></div>
        <label class="field"><span>${pLabel}</span><textarea data-i="${i}" data-f="prompt">${esc(it.prompt)}</textarea></label>
        <label class="field"><span>韓国語</span><textarea class="ko-in" lang="ko" data-i="${i}" data-f="ko">${esc(it.ko)}</textarea></label>
        ${d.type === 'chain' ? `<label class="field"><span>連結するチャンク（1行に1つ）</span><textarea class="ko-in" lang="ko" data-i="${i}" data-f="chunks">${esc((it.chunks || []).join('\n'))}</textarea></label>` : ''}
        <label class="field"><span>解説（任意）</span><textarea data-i="${i}" data-f="explanation">${esc(it.explanation)}</textarea></label>
      </div>`).join('')}
    <button class="btn ghost wide add-item" id="addItemBtn">＋ 問題を追加</button>`;
}
$('editBody').addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.k) {
    if (t.dataset.k === 'type') return;
    draft[t.dataset.k] = t.value;
  } else if (t.dataset.f) {
    const it = draft.items[+t.dataset.i];
    it[t.dataset.f] = t.dataset.f === 'chunks' ? t.value.split('\n') : t.value;
  }
});
$('editBody').addEventListener('change', e => {
  if (e.target.dataset.k === 'type') { draft.type = e.target.value; renderEdit(); }
});
$('editBody').addEventListener('click', e => {
  const ab = e.target.closest('[data-audio]');
  if (ab) {
    e.preventDefault();
    if (ab.dataset.audio === 'pick') { $('audioFile').click(); return; }
    if (ab.dataset.audio === 'delete' && confirm('この教材の音声を削除しますか？')) {
      audioDelete(draft.id).then(refreshAudioBox).catch(() => alert('音声を削除できませんでした。'));
    }
    return;
  }
  const del = e.target.closest('[data-del]');
  if (del) {
    e.preventDefault();
    if (draft.items.length <= 1) { alert('問題が1つしかないため削除できません。'); return; }
    if (confirm(`問題 ${+del.dataset.del + 1} を削除しますか？`)) { draft.items.splice(+del.dataset.del, 1); renderEdit(); }
    return;
  }
  if (e.target.id === 'addItemBtn') {
    draft.items.push({ prompt: '', ko: '', chunks: [], explanation: '' });
    renderEdit();
    const box = $('editBody');
    box.scrollTop = box.scrollHeight;
  }
});
$('saveBtn').addEventListener('click', () => {
  const d = draft;
  d.date = normDate(d.date);
  d.focus = str(d.focus) || TYPES[d.type].label;
  d.focusNote = str(d.focusNote);
  d.items = d.items.map(it => ({
    prompt: str(it.prompt), ko: str(it.ko),
    chunks: (it.chunks || []).map(str).filter(Boolean),
    explanation: str(it.explanation),
  })).filter(it => it.prompt || it.ko);
  const bad = d.items.findIndex(it => !it.prompt || !it.ko);
  if (!d.items.length) { alert('問題がありません。'); return; }
  if (bad >= 0) { alert(`問題 ${bad + 1} の${TYPES[d.type].prompt}または韓国語が空です。`); return; }
  const i = db.materials.findIndex(x => x.id === d.id);
  if (i < 0) return;
  const prev = db.materials[i];
  db.materials[i] = d;
  if (!save()) { db.materials[i] = prev; return; }
  show('home');
});
$('deleteBtn').addEventListener('click', () => {
  if (!confirm('この教材を削除しますか？\n削除すると元に戻せません。')) return;
  db.materials = db.materials.filter(x => x.id !== draft.id);
  save();
  if (audioMeta.has(draft.id)) audioDelete(draft.id).catch(() => {});
  show('home');
});

/* ========== 練習 ========== */
const P = { mat: null, mode: 'learn', order: [], pos: 0, lap: 1, shown: true, audioUrl: null };

function shuffle(n, avoidFirst) {
  const a = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  if (n > 1 && a[0] === avoidFirst) { const j = 1 + Math.floor(Math.random() * (n - 1)); [a[0], a[j]] = [a[j], a[0]]; }
  return a;
}
async function startPractice(id) {
  const m = db.materials.find(x => x.id === id);
  if (!m) return;
  P.mat = m;
  try { await loadAudioFor(m); } catch (e) { releaseAudio(); }
  setMode('learn');
  show('practice');
}
function setMode(mode) {
  P.mode = mode;
  P.pos = 0;
  P.lap = 1;
  const n = P.mat.items.length;
  P.order = mode === 'quick' ? shuffle(n) : [...Array(n).keys()];
  P.shown = mode === 'learn';
  if (mode !== 'learn') audio.pause();
  renderPractice();
}
function renderPractice() {
  const m = P.mat, n = m.items.length, it = m.items[P.order[P.pos]], T = TYPES[m.type];
  document.querySelectorAll('#modeSeg button').forEach(b => b.classList.toggle('on', b.dataset.mode === P.mode));
  $('pFocusLabel').textContent = T.tag;
  $('pFocus').textContent = m.focus;
  $('pFocusNote').textContent = m.focusNote || '';
  // MP3が登録されていれば、馴染ませるモードは「一覧＋音声プレーヤー」
  const listMode = P.mode === 'learn' && !!P.audioUrl;
  $('v-practice').classList.toggle('listmode', listMode);
  // 取り出す・瞬間取り出しでは読み上げ音声の操作欄を表示しない
  $('v-practice').classList.toggle('no-tts', P.mode !== 'learn');
  $('pList').hidden = !listMode;
  $('pSingle').hidden = listMode;
  $('playerDock').hidden = !listMode;
  $('pdockMain').hidden = listMode;
  if (listMode) {
    renderList();
    updatePlayerButtons();
    updatePlayer();
    document.querySelector('#v-practice .pbody').scrollTop = 0;
    return;
  }
  $('pNum').textContent = `${P.pos + 1} / ${n}`;
  $('pLap').textContent = `${P.lap}周目`;
  $('pPromptLabel').textContent = T.prompt;
  $('pPrompt').textContent = it.prompt;
  $('pKo').textContent = it.ko;
  $('pChunks').innerHTML = (it.chunks || []).map(c => `<span>${esc(c)}</span>`).join('');
  $('koArea').classList.toggle('covered', !P.shown);
  $('toggleBtn').textContent = P.shown ? '韓国語を隠す' : '確認する';
  const ex = $('pExpl');
  ex.hidden = !(it.explanation && P.shown);
  ex.open = false;
  $('pExplText').textContent = it.explanation || '';
  $('prevBtn').disabled = P.pos === 0;
  $('prevBtn').style.opacity = $('prevBtn').disabled ? .4 : 1;
  const last = P.pos === n - 1;
  $('nextBtn').textContent = last ? 'もう1周' : '次へ';
  $('nextBtn').classList.toggle('lap', last);
  $('rateBtn').textContent = `速度 ${db.settings.rate}`;
  document.querySelector('#v-practice .pbody').scrollTop = 0;
}
function go(delta) {
  stopSpeech();
  const n = P.mat.items.length;
  if (delta > 0) {
    if (P.pos < n - 1) P.pos++;
    else { // もう1周
      P.lap++;
      P.pos = 0;
      if (P.mode === 'quick') P.order = shuffle(n, P.order[n - 1]);
    }
  } else {
    if (P.pos > 0) P.pos--;
    else return;
  }
  P.shown = P.mode === 'learn';
  renderPractice();
}
function toggleKo() {
  P.shown = !P.shown;
  renderPractice();
}
$('modeSeg').addEventListener('click', e => {
  const b = e.target.closest('[data-mode]');
  if (b && b.dataset.mode !== P.mode) { stopSpeech(); setMode(b.dataset.mode); }
});
$('nextBtn').addEventListener('click', () => go(1));
$('prevBtn').addEventListener('click', () => go(-1));
$('toggleBtn').addEventListener('click', toggleKo);
$('koArea').addEventListener('click', () => { if (!P.shown) toggleKo(); });
$('playBtn').addEventListener('click', () => speak(P.mat.items[P.order[P.pos]].ko));
$('rateBtn').addEventListener('click', () => {
  const i = RATES.indexOf(db.settings.rate);
  db.settings.rate = RATES[(i + 1) % RATES.length];
  save();
  $('rateBtn').textContent = `速度 ${db.settings.rate}`;
});

/* ========== 音声（端末の読み上げ） ========== */
const synth = window.speechSynthesis;
let koVoice = null;
function pickVoice() {
  if (!synth) return;
  const vs = synth.getVoices();
  koVoice = vs.find(v => /^ko[-_]KR/i.test(v.lang) && v.localService) || vs.find(v => /^ko/i.test(v.lang)) || null;
}
if (synth) {
  pickVoice();
  if (synth.addEventListener) synth.addEventListener('voiceschanged', pickVoice);
  else synth.onvoiceschanged = pickVoice;
}
function speak(text) {
  if (!synth) { alert('この端末は音声読み上げに対応していません。'); return; }
  if (!koVoice) pickVoice();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ko-KR';
  if (koVoice) u.voice = koVoice;
  u.rate = db.settings.rate;
  if (synth.speaking || synth.pending) { synth.cancel(); setTimeout(() => synth.speak(u), 60); }
  else synth.speak(u);
}
function stopSpeech() { if (synth && (synth.speaking || synth.pending)) synth.cancel(); }

/* ========== 音声（MP3）の保存：IndexedDB ========== */
const AUDIO_DB = 'chunk-junk-audio';
const audioMeta = new Map(); // 教材ID → { id, name, type, size, updatedAt }
let idbPromise = null;

function idb() {
  if (idbPromise) return idbPromise;
  idbPromise = new Promise((res, rej) => {
    if (!('indexedDB' in window)) { rej(new Error('IndexedDB unsupported')); return; }
    const r = indexedDB.open(AUDIO_DB, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('data')) d.createObjectStore('data');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => { idbPromise = null; rej(r.error); };
  });
  return idbPromise;
}
function idbRun(stores, mode, fn) {
  return idb().then(d => new Promise((res, rej) => {
    const t = d.transaction(stores, mode);
    const req = fn(t);
    t.oncomplete = () => res(req ? req.result : undefined);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new Error('aborted'));
  }));
}
async function audioLoadMeta() {
  const list = await idbRun(['meta'], 'readonly', t => t.objectStore('meta').getAll());
  audioMeta.clear();
  (list || []).forEach(m => audioMeta.set(m.id, m));
}
async function audioPut(id, { name, type, data }) {
  const meta = { id, name: name || 'audio.mp3', type: type || 'audio/mpeg', size: data.byteLength, updatedAt: Date.now() };
  await idbRun(['meta', 'data'], 'readwrite', t => {
    t.objectStore('data').put(data, id);
    t.objectStore('meta').put(meta);
  });
  audioMeta.set(id, meta);
}
async function audioGet(id) {
  const data = await idbRun(['data'], 'readonly', t => t.objectStore('data').get(id));
  if (!data) return null;
  const meta = audioMeta.get(id) || {};
  return { data, type: meta.type || 'audio/mpeg', name: meta.name };
}
async function audioDelete(id) {
  await idbRun(['meta', 'data'], 'readwrite', t => {
    t.objectStore('data').delete(id);
    t.objectStore('meta').delete(id);
  });
  audioMeta.delete(id);
}
function fmtSize(b) {
  return b >= 1048576 ? (b / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(b / 1024)) + 'KB';
}

/* ========== 編集画面：音声の登録・差し替え・削除 ========== */
function audioBoxHTML(id) {
  const a = audioMeta.get(id);
  return `<div class="audio-box" id="audioBox">
    <div class="audio-title">音声（MP3）</div>
    <div class="audio-status">${a ? `<b>${esc(a.name)}</b><span>${fmtSize(a.size)}</span>` : '<span>未登録</span>'}</div>
    <div class="audio-btns${a ? '' : ' one'}">
      ${a ? `<button class="btn ghost" data-audio="pick">差し替え</button><button class="btn danger" data-audio="delete">削除</button>`
          : `<button class="btn ghost" data-audio="pick">＋ MP3を登録</button>`}
    </div>
  </div>`;
}
function refreshAudioBox() {
  const box = $('audioBox');
  if (box && draft) box.outerHTML = audioBoxHTML(draft.id);
}
$('audioFile').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f || !draft) return;
  if (!(/^audio\//.test(f.type) || /\.(mp3|m4a|aac|wav)$/i.test(f.name))) { alert('音声ファイル（MP3）を選んでください。'); return; }
  const box = $('audioBox');
  if (box) { box.classList.add('busy'); box.querySelector('.audio-status').innerHTML = '<span>保存しています…</span>'; }
  try {
    await audioPut(draft.id, { name: f.name, type: f.type || 'audio/mpeg', data: await f.arrayBuffer() });
  } catch (err) {
    alert(err && err.name === 'QuotaExceededError' ? '端末の保存容量が足りないため、音声を保存できませんでした。' : '音声を保存できませんでした。');
  }
  refreshAudioBox();
});

/* ========== 馴染ませる：MP3プレーヤー ========== */
const AUDIO_RATES = [0.5, 0.7, 0.8, 0.9, 1.0, 1.2];
const audio = new Audio();
audio.preload = 'auto';
audio.setAttribute('playsinline', '');
let seeking = false;

const ICON_PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z" class="fill"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" class="fill"/></svg>';

function audioRate() { return AUDIO_RATES.includes(db.settings.audioRate) ? db.settings.audioRate : 1.0; }
function applyRate() { audio.defaultPlaybackRate = audioRate(); audio.playbackRate = audioRate(); }
async function loadAudioFor(m) {
  releaseAudio();
  if (!audioMeta.has(m.id)) return;
  const rec = await audioGet(m.id);
  if (!rec) return;
  P.audioUrl = URL.createObjectURL(new Blob([rec.data], { type: rec.type }));
  audio.src = P.audioUrl;
  audio.loop = !!db.settings.audioLoop;
  applyRate();
  audio.load();
}
function releaseAudio() {
  audio.pause();
  if (P.audioUrl) {
    audio.removeAttribute('src');
    audio.load();
    URL.revokeObjectURL(P.audioUrl);
    P.audioUrl = null;
  }
}
function fmtTime(t) {
  if (!isFinite(t) || t < 0) t = 0;
  t = Math.floor(t);
  return `${Math.floor(t / 60)}:${pad(t % 60)}`;
}
function setSeekFill(v) { $('aSeek').style.setProperty('--p', (v / 10) + '%'); }
function updatePlayer() {
  const d = audio.duration;
  $('aDur').textContent = fmtTime(d);
  if (!seeking) {
    const v = d ? Math.round(audio.currentTime / d * 1000) : 0;
    $('aSeek').value = v;
    setSeekFill(v);
    $('aCur').textContent = fmtTime(audio.currentTime);
  }
}
function updatePlayButton() {
  const playing = !audio.paused && !audio.ended;
  $('aPlay').innerHTML = playing ? `${ICON_PAUSE}<span>一時停止</span>` : `${ICON_PLAY}<span>再生</span>`;
}
function updatePlayerButtons() {
  $('aLoop').classList.toggle('on', !!db.settings.audioLoop);
  $('aLoop').setAttribute('aria-pressed', db.settings.audioLoop ? 'true' : 'false');
  $('aRate').textContent = `速度 ${audioRate()}`;
  updatePlayButton();
}
['timeupdate', 'loadedmetadata', 'durationchange', 'seeked'].forEach(ev => audio.addEventListener(ev, updatePlayer));
['play', 'pause', 'ended'].forEach(ev => audio.addEventListener(ev, updatePlayButton));
audio.addEventListener('play', () => { if (audio.playbackRate !== audioRate()) applyRate(); });
audio.addEventListener('loadedmetadata', applyRate);

$('aPlay').addEventListener('click', () => {
  if (!P.audioUrl) return;
  if (audio.paused || audio.ended) audio.play().catch(() => {});
  else audio.pause();
});
$('aRestart').addEventListener('click', () => {
  if (!P.audioUrl) return;
  audio.currentTime = 0;
  updatePlayer();
});
$('aLoop').addEventListener('click', () => {
  db.settings.audioLoop = !db.settings.audioLoop;
  audio.loop = db.settings.audioLoop;
  save();
  updatePlayerButtons();
});
$('aRate').addEventListener('click', () => {
  const i = AUDIO_RATES.indexOf(audioRate());
  db.settings.audioRate = AUDIO_RATES[(i + 1) % AUDIO_RATES.length];
  applyRate();
  save();
  updatePlayerButtons();
});
$('aSeek').addEventListener('input', e => {
  seeking = true;
  const v = +e.target.value;
  setSeekFill(v);
  $('aCur').textContent = fmtTime(v / 1000 * (audio.duration || 0));
});
$('aSeek').addEventListener('change', e => {
  const d = audio.duration;
  if (d && isFinite(d)) audio.currentTime = (+e.target.value / 1000) * d;
  seeking = false;
  updatePlayer();
});

function renderList() {
  const m = P.mat;
  $('pList').innerHTML = m.items.map((it, i) => `
    <div class="li">
      <div class="li-num">${i + 1}</div>
      <div class="li-body">
        <div class="li-ko" lang="ko">${esc(it.ko)}</div>
        ${it.chunks && it.chunks.length ? `<div class="chunks" lang="ko">${it.chunks.map(c => `<span>${esc(c)}</span>`).join('')}</div>` : ''}
        <div class="li-ja">${esc(it.prompt)}</div>
        ${it.explanation ? `<details class="li-expl"><summary>解説</summary><div>${esc(it.explanation)}</div></details>` : ''}
      </div>
    </div>`).join('');
}

/* ========== 確認シート（バックアップの保存など） ========== */
let sheetOkFn = null;
function openSheet(msg, okLabel, onOk) {
  $('sheetMsg').textContent = msg;
  $('sheetOk').hidden = !okLabel;
  $('sheetOk').textContent = okLabel || '';
  $('sheetCancel').hidden = !okLabel;
  sheetOkFn = onOk || null;
  $('sheet').hidden = false;
}
function closeSheet() { $('sheet').hidden = true; sheetOkFn = null; }
$('sheetOk').addEventListener('click', () => { const f = sheetOkFn; closeSheet(); if (f) f(); });
$('sheetCancel').addEventListener('click', closeSheet);

/* ========== ZIP（無圧縮）の作成・読み込み ========== */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(u8) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function makeZip(files) {
  const enc = new TextEncoder();
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts = [], central = [];
  let offset = 0, cdSize = 0;
  for (const f of files) {
    const name = enc.encode(f.name), size = f.data.length, crc = crc32(f.data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, size, true); lh.setUint32(22, size, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(lh.buffer, name, f.data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
    ch.setUint16(10, 0, true); ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true);
    ch.setUint32(20, size, true); ch.setUint32(24, size, true); ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    central.push(ch.buffer, name);
    offset += 30 + name.length + size;
    cdSize += 46 + name.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}
async function inflateRaw(u8) {
  if (typeof DecompressionStream === 'undefined') throw new Error('圧縮されたZIPには対応していません。');
  const s = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function readZip(buf) {
  const dv = new DataView(buf), dec = new TextDecoder();
  let e = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  }
  if (e < 0) throw new Error('ZIPを読み取れません。');
  const count = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  const out = new Map();
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('ZIPを読み取れません。');
    const method = dv.getUint16(p + 10, true), comp = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nl));
    p += 46 + nl + xl + cl;
    if (name.endsWith('/') || name.includes('__MACOSX')) continue;
    const start = lho + 30 + dv.getUint16(lho + 26, true) + dv.getUint16(lho + 28, true);
    const raw = new Uint8Array(buf, start, comp);
    out.set(name, { method, raw });
  }
  const get = async ent => ent.method === 0 ? ent.raw : ent.method === 8 ? inflateRaw(ent.raw) : Promise.reject(new Error('未対応のZIP形式です。'));
  let json = null;
  const audios = new Map();
  for (const [name, ent] of out) {
    if (/(^|\/)data\.json$/.test(name)) json = await get(ent);
    const m = name.match(/(?:^|\/)audio\/([^/]+)\.[A-Za-z0-9]+$/);
    if (m) audios.set(m[1], await get(ent));
  }
  if (!json) throw new Error('バックアップの中に data.json がありません。');
  return { json: dec.decode(json), audios };
}

/* ========== バックアップ・復元 ========== */
function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}
function deliverFile(blob, name) {
  try {
    const file = new File([blob], name, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file] }).catch(e => { if (!e || e.name !== 'AbortError') downloadBlob(blob, name); });
      return;
    }
  } catch (e) {}
  downloadBlob(blob, name);
}
$('backupBtn').addEventListener('click', async () => {
  const ids = db.materials.map(m => m.id).filter(id => audioMeta.has(id));
  const payload = { app: 'chunk-drill', version: 1, exportedAt: new Date().toISOString(), materials: db.materials, settings: db.settings };
  if (!ids.length) {
    // 音声がなければ従来どおりJSONで保存
    deliverFile(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `chunk-backup-${today()}.json`);
    return;
  }
  openSheet('バックアップを準備しています…');
  try {
    const files = [], audioInfo = {};
    for (const id of ids) {
      const rec = await audioGet(id);
      if (!rec) continue;
      const ext = (rec.name && rec.name.match(/\.([A-Za-z0-9]+)$/) || [, 'mp3'])[1].toLowerCase();
      files.push({ name: `audio/${id}.${ext}`, data: new Uint8Array(rec.data) });
      audioInfo[id] = { name: rec.name, type: rec.type };
    }
    payload.audio = audioInfo;
    files.unshift({ name: 'data.json', data: new TextEncoder().encode(JSON.stringify(payload, null, 2)) });
    const blob = makeZip(files);
    const name = `chunk-backup-${today()}.zip`;
    openSheet(`バックアップの準備ができました。\n教材${db.materials.length}件・音声${files.length - 1}件（${fmtSize(blob.size)}）`, '保存する', () => deliverFile(blob, name));
  } catch (err) {
    closeSheet();
    alert('バックアップを作成できませんでした。');
  }
});
$('restoreBtn').addEventListener('click', () => { $('restoreFile').value = ''; $('restoreFile').click(); });
$('restoreFile').addEventListener('change', async e => {
  const f = e.target.files[0];
  if (!f) return;
  let d, audios = new Map(), isZip = false;
  try {
    const buf = await f.arrayBuffer();
    const head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
    isZip = head[0] === 0x50 && head[1] === 0x4b;
    if (isZip) {
      openSheet('バックアップを読み込んでいます…');
      const z = await readZip(buf);
      d = JSON.parse(z.json);
      audios = z.audios;
    } else {
      d = JSON.parse(new TextDecoder().decode(buf));
    }
  } catch (err) {
    closeSheet();
    alert('バックアップファイルを読み取れませんでした。');
    return;
  }
  closeSheet();
  if (!d || !Array.isArray(d.materials) || d.materials.some(m => !m || !m.id || !TYPES[m.type] || !Array.isArray(m.items))) {
    alert('このアプリのバックアップファイルではありません。'); return;
  }
  const ids = new Set(d.materials.map(m => m.id));
  const nAudio = [...audios.keys()].filter(id => ids.has(id)).length;
  if (!confirm(`${d.materials.length}件の教材${nAudio ? `と${nAudio}件の音声` : ''}を復元します。\n現在の教材はすべて置き換えられます。よろしいですか？`)) return;
  const prev = db;
  db = { materials: d.materials, settings: Object.assign({ rate: 0.9 }, d.settings || {}) };
  if (!save()) { db = prev; return; }
  let audioError = false;
  if (nAudio || audioMeta.size) {
    openSheet('音声を復元しています…');
    const info = d.audio || {};
    for (const [id, u8] of audios) {
      if (!ids.has(id)) continue;
      try {
        await audioPut(id, { name: (info[id] && info[id].name) || `${id}.mp3`, type: (info[id] && info[id].type) || 'audio/mpeg',
          data: u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) });
      } catch (err) { audioError = true; }
    }
    // 復元後の教材にない音声を整理（従来のJSONバックアップでは、同じ教材の音声はそのまま残す）
    for (const id of [...audioMeta.keys()]) {
      if (!ids.has(id) || (isZip && !audios.has(id))) { try { await audioDelete(id); } catch (err) {} }
    }
    closeSheet();
  }
  renderHome();
  alert(audioError ? '教材は復元しましたが、一部の音声を保存できませんでした（空き容量を確認してください）。' : '復元しました。');
});

/* ========== 起動 ========== */
let swReloadPending = false;
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  // 新しい版が有効になったら、ホーム画面にいるときに再読み込みして反映
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || swReloadPending) return;
    swReloadPending = true;
    if (!$('v-home').hidden) location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then(reg => {
      document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
    }).catch(() => {});
  });
}
// 日付が変わったまま開いていた場合に「今日」を更新
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('v-home').hidden) renderHome(); });
show('home');
audioLoadMeta().then(() => { if (!$('v-home').hidden) renderHome(); }).catch(() => {});
