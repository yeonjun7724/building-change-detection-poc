// UI 도우미: 상태 메시지, 뷰어 도구 모음 바인딩

const statusEl = () => document.getElementById('status');

/** kind: info | ok | warn | error */
export function setStatus(msg, kind = 'info') {
  const el = statusEl();
  el.textContent = msg;
  el.dataset.kind = kind;
  el.hidden = !msg;
}

/** 레이어 토글, 투명도, 전체 보기, 그리기 모드, 선택 삭제 버튼 연결 */
export function bindToolbar(viewer) {
  for (const input of document.querySelectorAll('[data-layer]')) {
    viewer.setLayer(input.dataset.layer, input.checked);
    input.addEventListener('change', () => viewer.setLayer(input.dataset.layer, input.checked));
  }
  const opacity = document.getElementById('opacity');
  opacity.addEventListener('input', () => viewer.setOpacity(opacity.value / 100));
  document.getElementById('btn-fit').addEventListener('click', () => viewer.fit());

  const drawBtn = document.getElementById('btn-draw');
  drawBtn.addEventListener('click', () => {
    const on = drawBtn.getAttribute('aria-pressed') !== 'true';
    drawBtn.setAttribute('aria-pressed', String(on));
    viewer.setDrawMode(on);
    if (on) {
      // footprint 레이어가 꺼져 있으면 그린 결과가 안 보이므로 켠다
      const fp = document.querySelector('[data-layer="fp"]');
      if (!fp.checked) { fp.checked = true; viewer.setLayer('fp', true); }
      setStatus('그리기 모드: 드래그 = 사각형, 클릭 = 다각형 꼭짓점(더블클릭 또는 Enter로 완료, Esc로 취소). 이동은 두 손가락 또는 마우스 오른쪽 버튼 드래그.', 'info');
    } else setStatus('', 'info');
  });
  document.getElementById('btn-del').addEventListener('click', () => viewer.deleteSelected());
}

export function setDeleteEnabled(on) {
  document.getElementById('btn-del').disabled = !on;
}
