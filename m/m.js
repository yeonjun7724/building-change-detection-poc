// 모바일 페이지: 하단 탭 ↔ 바텀시트 전환 (분석 로직은 ../js/app.js 공유)
const tabs = [...document.querySelectorAll('[role="tab"]')];
const panels = [...document.querySelectorAll('[role="tabpanel"]')];
const sheet = document.getElementById('sheet');

function openPanel(name) {
  tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.panel === name)));
  panels.forEach((p) => { p.hidden = p.id !== 'panel-' + name; });
  sheet.hidden = !name;
}

// 같은 탭을 다시 누르면 닫기
tabs.forEach((t) => t.addEventListener('click', () => {
  openPanel(t.getAttribute('aria-selected') === 'true' ? null : t.dataset.panel);
}));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheet.hidden) openPanel(null); });
