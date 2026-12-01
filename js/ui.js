// UI 도우미: 상태 메시지, 뷰어 도구 모음, 축척·좌표, 테마 (없는 요소는 건너뛰어 모바일 페이지와 공용)

const $ = (id) => document.getElementById(id);

/** kind: info | ok | warn | error */
export function setStatus(msg, kind = 'info') {
  const el = $('status');
  el.textContent = msg;
  el.dataset.kind = kind;
  el.hidden = !msg;
}

export function setDeleteEnabled(on) {
  $('btn-del').disabled = !on;
}

// ── 축척 막대 · 커서 좌표 ──
let lastView = null;
let metersPerImagePx = 0.5;

function niceLength(raw) {
  const base = 10 ** Math.floor(Math.log10(raw));
  let best = base;
  for (const k of [1, 2, 5, 10]) if (base * k <= raw) best = base * k;
  return best;
}

function renderScale() {
  const bar = $('scale-bar'), label = $('scale-label');
  if (!bar || !lastView) return;
  const mPerScreenPx = metersPerImagePx / lastView.scale;
  const nice = niceLength(110 * mPerScreenPx);
  bar.style.width = nice / mPerScreenPx + 'px';
  label.textContent = nice >= 1000 ? `${nice / 1000} km` : `${Number.isInteger(nice) ? nice : nice.toFixed(1)} m`;
}

export function setScale(mPerPx) { metersPerImagePx = mPerPx; renderScale(); }
export function onView(view) { lastView = view; renderScale(); }
export function onCursor(pt) {
  const el = $('cursor-readout');
  if (el) el.textContent = pt ? `${Math.round(pt[0])}, ${Math.round(pt[1])} px` : '—';
}

// ── 테마 ──
function effectiveTheme() {
  return document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
}

/** 레이어 토글, 투명도, 줌, 이동/그리기 도구, 선택 삭제, 테마 버튼 연결 */
export function bindToolbar(viewer) {
  for (const input of document.querySelectorAll('[data-layer]')) {
    viewer.setLayer(input.dataset.layer, input.checked);
    input.addEventListener('change', () => viewer.setLayer(input.dataset.layer, input.checked));
  }

  const opacity = $('opacity'), out = $('opacity-out');
  opacity.addEventListener('input', () => {
    viewer.setOpacity(opacity.value / 100);
    if (out) out.textContent = opacity.value + '%';
  });

  $('btn-fit').addEventListener('click', () => viewer.fit());
  if ($('btn-zoom-in')) $('btn-zoom-in').addEventListener('click', () => viewer.zoomBy(1.4));
  if ($('btn-zoom-out')) $('btn-zoom-out').addEventListener('click', () => viewer.zoomBy(1 / 1.4));

  const drawBtn = $('btn-draw'), selectBtn = $('btn-select');
  const setDraw = (on) => {
    drawBtn.setAttribute('aria-pressed', String(on));
    if (selectBtn) selectBtn.setAttribute('aria-pressed', String(!on));
    viewer.setDrawMode(on);
    if (on) {
      const fp = document.querySelector('[data-layer="fp"]');
      if (!fp.checked) { fp.checked = true; viewer.setLayer('fp', true); } // 그린 결과가 보이도록
      setStatus('그리기: 드래그 = 사각형 · 클릭 = 다각형 꼭짓점 (더블클릭/Enter 완료, Esc 취소)', 'info');
    } else setStatus('', 'info');
  };
  drawBtn.addEventListener('click', () => setDraw(drawBtn.getAttribute('aria-pressed') !== 'true'));
  if (selectBtn) selectBtn.addEventListener('click', () => setDraw(false));

  $('btn-del').addEventListener('click', () => viewer.deleteSelected());

  const themeBtn = $('btn-theme');
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('theme', next); } catch { /* 저장소 사용 불가 환경 */ }
      viewer.refresh();
    });
  }
}
