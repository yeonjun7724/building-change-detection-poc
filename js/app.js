import { Viewer } from './viewer.js';
import { generateSample, PRESET_SEEDS } from './synth.js';
import './pipeline.js';
import { emptyFootprints, parseFootprintGeoJSON, loadImageFile, RegistryError } from './registry.js';
import './score.js';
import { bindToolbar, setStatus, setDeleteEnabled, setScale, onView, onCursor } from './ui.js';
import './export.js';

const DEFAULT_SEED = 42;
const $ = (id) => document.getElementById(id);

// 앱 상태
const state = { t1: null, t2: null, footprints: emptyFootprints(), mPerPx: 0.5, truth: null, source: 'sample' };

const viewer = new Viewer($('stage'), {
  onFootprintsChange: (fc) => { state.footprints = fc; refresh(); },
  onSelect: (id) => setDeleteEnabled(id != null),
  onHint: (msg) => setStatus(msg, 'info'),
  onView, onCursor,
});
bindToolbar(viewer);

const select = $('sample-select');
const runBtn = $('btn-run');
const resInput = $('res-input');

select.innerHTML = PRESET_SEEDS.map((s, i) => `<option value="${s}">샘플 ${i + 1} (시드 ${s})</option>`).join('')
  + '<option value="custom" disabled hidden>직접 업로드</option>';

/** 상태에 맞춰 안내 문구와 분석 버튼 활성화를 갱신 */
function refresh() {
  const { t1, t2, footprints } = state;
  runBtn.disabled = true;
  if (!t1 || !t2) { setStatus('T1과 T2 영상을 모두 올려 주세요 (PNG/JPG).', 'info'); return; }
  if (t1.width !== t2.width || t1.height !== t2.height) {
    setStatus(`두 영상의 크기가 다릅니다 (T1 ${t1.width}×${t1.height}, T2 ${t2.width}×${t2.height}). 같은 크기의 영상이 필요하므로 분석을 실행할 수 없습니다.`, 'warn');
    return;
  }
  runBtn.disabled = false;
  if (footprints.features.length === 0) {
    setStatus('footprint가 없습니다. GeoJSON을 올리거나 "그리기"로 추가하세요. 없으면 모든 변화가 미등록 신축 후보가 됩니다.', 'info');
  } else {
    setStatus(`준비 완료 · footprint ${footprints.features.length.toLocaleString('ko-KR')}개 · 해상도 ${state.mPerPx} m/px`, 'ok');
  }
}

function loadSample(seed) {
  const t0 = performance.now();
  const s = generateSample(seed, 1024, state.mPerPx);
  console.log(`sample seed=${seed} generated in ${Math.round(performance.now() - t0)}ms`);
  Object.assign(state, { t1: s.t1, t2: s.t2, footprints: s.footprints, truth: s.truth, source: 'sample' });
  viewer.setImages(state.t1, state.t2);
  viewer.setFootprints(state.footprints);
  viewer.fit();
  refresh();
}

select.addEventListener('change', () => loadSample(Number(select.value)));

// ── 업로드 ──
function bindUpload(buttonId, inputId, handler) {
  $(buttonId).addEventListener('click', () => $(inputId).click());
  $(inputId).addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = ''; // 같은 파일을 다시 고를 수 있게
    if (!file) return;
    try { await handler(file); } catch (err) {
      refresh();
      setStatus(err instanceof RegistryError ? err.message : `파일을 처리하지 못했습니다: ${err.message}`, 'error');
    }
  });
}

function markUploaded() {
  state.source = 'upload'; state.truth = null;
  select.value = 'custom';
}

bindUpload('btn-t1', 'file-t1', async (file) => {
  state.t1 = await loadImageFile(file); markUploaded();
  viewer.setImages(state.t1, state.t2); refresh();
});
bindUpload('btn-t2', 'file-t2', async (file) => {
  state.t2 = await loadImageFile(file); markUploaded();
  viewer.setImages(state.t1, state.t2); refresh();
});
bindUpload('btn-fp', 'file-fp', async (file) => {
  const base = state.t1 || state.t2;
  const { fc, warnings } = parseFootprintGeoJSON(await file.text(), base && { width: base.width, height: base.height });
  state.footprints = fc;
  viewer.setFootprints(fc);
  refresh();
  if (warnings.length) setStatus(warnings.join(' '), 'warn');
});

// ── 해상도 ──
resInput.addEventListener('change', () => {
  const v = Number(resInput.value);
  if (!Number.isFinite(v) || v <= 0) {
    resInput.value = String(state.mPerPx);
    setStatus('해상도(m/px)는 0보다 큰 숫자여야 합니다.', 'warn');
    return;
  }
  state.mPerPx = v;
  setScale(v);
  refresh();
});

runBtn.addEventListener('click', () => {
  setStatus('분석 기능은 다음 단계(Stage 3)에서 구현됩니다.', 'info');
});

setScale(state.mPerPx);
select.value = String(DEFAULT_SEED);
loadSample(DEFAULT_SEED);
console.log('ready');
