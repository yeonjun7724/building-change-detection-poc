// UI 도우미. 현재는 Stage 1 임시 T1/T2 나란히 보기만 있다 (Stage 2에서 viewer.js로 교체).

export function showSamplePreview(sample, genMs) {
  const host = document.getElementById('viewer');
  host.className = 'preview';
  host.innerHTML = `
    <div class="preview-opts">
      <label><input type="checkbox" id="opt-fp"> footprint 표시</label>
      <label><input type="checkbox" id="opt-truth"> 정답 위치 표시</label>
      <span class="muted">${sample.t1.width}×${sample.t1.height}px · 생성 ${Math.round(genMs)}ms · 임시 표시</span>
    </div>
    <div class="preview-grid">
      <figure><figcaption>T1 (과거)</figcaption><canvas id="cv-t1"></canvas></figure>
      <figure><figcaption>T2 (최근)</figcaption><canvas id="cv-t2"></canvas></figure>
    </div>`;
  const cv1 = host.querySelector('#cv-t1'), cv2 = host.querySelector('#cv-t2');
  const optFp = host.querySelector('#opt-fp'), optTruth = host.querySelector('#opt-truth');

  function outline(ctx, ring, color) {
    ctx.beginPath();
    ring.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  function draw() {
    for (const [cv, img] of [[cv1, sample.t1], [cv2, sample.t2]]) {
      cv.width = img.width; cv.height = img.height;
      const ctx = cv.getContext('2d');
      ctx.putImageData(img, 0, 0);
      ctx.lineWidth = 3;
      if (optFp.checked) {
        for (const f of sample.footprints.features) outline(ctx, f.geometry.coordinates[0], '#e8e8e8');
      }
      if (optTruth.checked && cv === cv2) {
        for (const t of sample.truth) outline(ctx, t.polygon, t.type === 'unregistered' ? '#ff2d2d' : '#ff9500');
      }
    }
  }
  optFp.addEventListener('change', draw);
  optTruth.addEventListener('change', draw);
  draw();
}
