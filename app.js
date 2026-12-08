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
  if (name !== 'practice') stopSpeech();
  if (name === 'home') renderHome();
}
document.querySelectorAll('[data-home]').forEach(b => b.addEventListener('click', () => show('home')));

/* ========== ホーム ========== */
function sortMats(a, b) { return b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0); }

function matHTML(m) {
  return `<div class="mat">
    <button class="mat-main" data-open="${m.id}">
      <div class="mat-meta"><span>${fmtDate(m.date)}</span><span class="badge">${TYPES[m.type].label}</span></div>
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
  show('home');
});

/* ========== 練習 ========== */
const P = { mat: null, mode: 'learn', order: [], pos: 0, lap: 1, shown: true };

function shuffle(n, avoidFirst) {
  const a = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  if (n > 1 && a[0] === avoidFirst) { const j = 1 + Math.floor(Math.random() * (n - 1)); [a[0], a[j]] = [a[j], a[0]]; }
  return a;
}
function startPractice(id) {
  const m = db.materials.find(x => x.id === id);
  if (!m) return;
  P.mat = m;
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
  renderPractice();
}
function renderPractice() {
  const m = P.mat, n = m.items.length, it = m.items[P.order[P.pos]], T = TYPES[m.type];
  document.querySelectorAll('#modeSeg button').forEach(b => b.classList.toggle('on', b.dataset.mode === P.mode));
  $('pFocusLabel').textContent = T.tag;
  $('pFocus').textContent = m.focus;
  $('pFocusNote').textContent = m.focusNote || '';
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

/* ========== バックアップ・復元 ========== */
$('backupBtn').addEventListener('click', async () => {
  const data = JSON.stringify({ app: 'chunk-drill', version: 1, exportedAt: new Date().toISOString(), materials: db.materials, settings: db.settings }, null, 2);
  const name = `chunk-backup-${today()}.json`;
  const blob = new Blob([data], { type: 'application/json' });
  try {
    const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file] });
      return;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
});
$('restoreBtn').addEventListener('click', () => { $('restoreFile').value = ''; $('restoreFile').click(); });
$('restoreFile').addEventListener('change', async e => {
  const f = e.target.files[0];
  if (!f) return;
  let d;
  try { d = JSON.parse(await f.text()); } catch (err) { alert('バックアップファイルを読み取れませんでした。'); return; }
  if (!d || !Array.isArray(d.materials) || d.materials.some(m => !m || !m.id || !TYPES[m.type] || !Array.isArray(m.items))) {
    alert('このアプリのバックアップファイルではありません。'); return;
  }
  if (!confirm(`${d.materials.length}件の教材を復元します。\n現在の教材はすべて置き換えられます。よろしいですか？`)) return;
  const prev = db;
  db = { materials: d.materials, settings: Object.assign({ rate: 0.9 }, d.settings || {}) };
  if (!save()) { db = prev; return; }
  renderHome();
  alert('復元しました。');
});

/* ========== 起動 ========== */
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
// 日付が変わったまま開いていた場合に「今日」を更新
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('v-home').hidden) renderHome(); });
show('home');
