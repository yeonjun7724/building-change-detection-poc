// 합성 항공영상 생성기 (Stage 1)
// generateSample(seed, size, mPerPx) → { t1, t2, footprints, truth, meta }
// 같은 시드 → 항상 같은 결과. 모든 픽셀 연산은 TypedArray로 처리한다.

export const PRESET_SEEDS = [7, 42, 2026];

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// 값 노이즈(격자 보간)를 out에 더한다.
function addValueNoise(out, S, cell, amp, rng) {
  const gw = Math.ceil(S / cell) + 2;
  const g = new Float32Array(gw * gw);
  for (let i = 0; i < g.length; i++) g[i] = rng() * 2 - 1;
  for (let y = 0; y < S; y++) {
    const fy = y / cell, y0 = Math.floor(fy), ty = fy - y0, sy = ty * ty * (3 - 2 * ty);
    for (let x = 0; x < S; x++) {
      const fx = x / cell, x0 = Math.floor(fx), tx = fx - x0, sx = tx * tx * (3 - 2 * tx);
      const a = g[y0 * gw + x0], b = g[y0 * gw + x0 + 1];
      const c = g[(y0 + 1) * gw + x0], d = g[(y0 + 1) * gw + x0 + 1];
      const top = a + (b - a) * sx;
      out[y * S + x] += amp * (top + (c + (d - c) * sx - top) * sy);
    }
  }
}

// 스캔라인 다각형 채우기. 픽셀 중심(x+0.5, y+0.5)이 내부이면 cb(x, y) 호출.
function rasterPoly(pts, S, cb) {
  let minY = Infinity, maxY = -Infinity;
  for (const p of pts) { if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; }
  const y0 = Math.max(0, Math.ceil(minY - 0.5));
  const y1 = Math.min(S - 1, Math.ceil(maxY - 0.5) - 1);
  const n = pts.length;
  for (let y = y0; y <= y1; y++) {
    const yc = y + 0.5;
    const xs = [];
    for (let k = 0; k < n; k++) {
      const a = pts[k], b = pts[(k + 1) % n];
      if ((a[1] <= yc && b[1] > yc) || (b[1] <= yc && a[1] > yc)) {
        xs.push(a[0] + ((yc - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
      }
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.max(0, Math.ceil(xs[k] - 0.5));
      const xb = Math.min(S - 1, Math.ceil(xs[k + 1] - 0.5) - 1);
      for (let x = xa; x <= xb; x++) cb(x, y);
    }
  }
}

const rectPoly = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const shiftPoly = (poly, dx, dy) => poly.map(([x, y]) => [x + dx, y + dy]);
function polyBBox(poly) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of poly) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1 };
}
function polyArea(poly) {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s) / 2;
}

const SOIL = [148, 124, 92];
const GRASS = [96, 132, 72];
const ROOF_COLORS = [
  [128, 130, 134], [170, 92, 70], [84, 122, 92], [88, 90, 96],
  [190, 172, 140], [168, 170, 176], [140, 64, 58], [120, 104, 88],
];
const BLUE_PANEL = [48, 106, 178];
const CONTAINER = [158, 72, 52];
const CAR_COLORS = [[235, 235, 235], [190, 40, 40], [30, 30, 34], [40, 70, 150], [150, 150, 155]];

export function generateSample(seed, size = 1024, mPerPx = 0.5) {
  const S = size, N = S * S;
  const rng = mulberry32(seed);
  const rf = (a, b) => a + (b - a) * rng();
  const ri = (a, b) => a + Math.floor(rng() * (b - a + 1));
  const m = (meters) => Math.max(1, Math.round(meters / mPerPx));
  const SHIFT = 1; // T2 전체 정합 오차(px)

  // ── 고주파 디테일 노이즈 ──
  const detail = new Float32Array(N);
  for (let i = 0; i < N; i++) detail[i] = (rng() * 2 - 1) * 0.55;
  addValueNoise(detail, S, 3, 0.45, rng);

  // ── 배경: 흙/잔디 ──
  const zone = new Float32Array(N);
  addValueNoise(zone, S, 160, 1, rng);
  addValueNoise(zone, S, 60, 0.5, rng);
  const bg = new Uint8ClampedArray(N * 4);
  for (let i = 0; i < N; i++) {
    const t = clamp(0.5 + zone[i] * 0.45, 0, 1);
    const f = 1 + detail[i] * 0.06;
    const p = i * 4;
    bg[p] = (SOIL[0] + (GRASS[0] - SOIL[0]) * t) * f;
    bg[p + 1] = (SOIL[1] + (GRASS[1] - SOIL[1]) * t) * f;
    bg[p + 2] = (SOIL[2] + (GRASS[2] - SOIL[2]) * t) * f;
    bg[p + 3] = 255;
  }

  // ── 도로 2~3개 ──
  const roadW = () => m(rf(6, 8));
  const roads = [
    { dir: 'h', x: 0, y: ri(Math.round(S * 0.18), Math.round(S * 0.32)), w: S, h: roadW() },
    { dir: 'v', x: ri(Math.round(S * 0.3), Math.round(S * 0.7)), y: 0, w: roadW(), h: S },
  ];
  if (rng() < 0.5) roads.push({ dir: 'h', x: 0, y: ri(Math.round(S * 0.62), Math.round(S * 0.82)), w: S, h: roadW() });
  for (const r of roads) {
    for (let y = r.y; y < Math.min(S, r.y + r.h); y++) {
      for (let x = r.x; x < Math.min(S, r.x + r.w); x++) {
        const i = y * S + x, p = i * 4, f = 1 + detail[i] * 0.05;
        bg[p] = 112 * f; bg[p + 1] = 114 * f; bg[p + 2] = 118 * f;
      }
    }
  }
  const inRoad = (x, y, except) => roads.some((r) => r !== except && x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
  for (const r of roads) { // 점선 중앙선
    if (r.dir === 'h') {
      const cy = r.y + (r.h >> 1);
      for (let x = 0; x < S; x++) if (((x >> 3) & 1) === 0 && !inRoad(x, cy, r)) { const p = (cy * S + x) * 4; bg[p] = 205; bg[p + 1] = 205; bg[p + 2] = 190; }
    } else {
      const cx = r.x + (r.w >> 1);
      for (let y = 0; y < S; y++) if (((y >> 3) & 1) === 0 && !inRoad(cx, y, r)) { const p = (y * S + cx) * 4; bg[p] = 205; bg[p + 1] = 205; bg[p + 2] = 190; }
    }
  }

  // ── 농지 ──
  const hit = (a, b, mg) => a.x < b.x + b.w + mg && a.x + a.w + mg > b.x && a.y < b.y + b.h + mg && a.y + a.h + mg > b.y;
  const farmColors = [[116, 152, 80], [176, 152, 96], [136, 160, 92]];
  const farms = [];
  for (let k = 0, tries = 0; k < 3 && tries < 400; tries++) {
    const w = ri(Math.round(S * 0.16), Math.round(S * 0.26)), h = ri(Math.round(S * 0.12), Math.round(S * 0.2));
    const f = { x: ri(0, S - w), y: ri(0, S - h), w, h };
    if (roads.some((r) => hit(f, r, 6)) || farms.some((o) => hit(f, o, 12))) continue;
    f.c1 = farmColors[k];
    f.vertical = k % 2 === 0;
    if (k === 0) { f.c2 = [180, 148, 100]; f.cx = f.x + (f.w >> 1); } // 오른쪽 절반이 T2에서 색 변화
    farms.push(f);
    k++;
  }
  function paintFarms(buf, mode) {
    for (const f of farms) {
      for (let y = f.y; y < f.y + f.h; y++) {
        for (let x = f.x; x < f.x + f.w; x++) {
          const i = y * S + x, p = i * 4;
          const c = mode === 2 && f.c2 && x >= f.cx ? f.c2 : f.c1;
          const stripe = (((f.vertical ? x : y) / 6) | 0) & 1 ? 1.06 : 0.94;
          const k = stripe * (1 + detail[i] * 0.05);
          buf[p] = c[0] * k; buf[p + 1] = c[1] * k; buf[p + 2] = c[2] * k;
        }
      }
    }
  }

  // ── 배치 도우미 ──
  const edge = m(10);
  const placed = [];
  function isFree(r, mg, skip) {
    if (r.x < edge || r.y < edge || r.x + r.w > S - edge || r.y + r.h > S - edge) return false;
    for (const o of roads) if (hit(r, o, mg)) return false;
    for (const o of farms) if (hit(r, o, mg)) return false;
    for (const o of placed) if (o.owner !== skip && hit(r, o, mg)) return false;
    return true;
  }
  function place(w, h, mg) {
    for (let t = 0; t < 5000; t++) {
      const r = { x: ri(edge, S - edge - w), y: ri(edge, S - edge - h), w, h };
      if (isFree(r, mg, null)) return r;
    }
    throw new Error('샘플 배치 실패(seed=' + seed + ')');
  }
  const jitterColor = (c) => { const k = rf(0.92, 1.08); return [c[0] * k, c[1] * k, c[2] * k]; };

  // ── 기존 건물 ──
  const bldgs = [];
  const nB = Math.max(4, Math.round(25 * (N / (1024 * 1024))));
  for (let i = 0; i < nB; i++) {
    const w = m(rf(10, 22)), h = m(rf(8, 18));
    const r = place(w, h, m(5));
    const id = 'b' + i;
    let poly = rectPoly(r.x, r.y, w, h), lshape = false;
    if (rng() < 0.3) {
      lshape = true;
      const nw = Math.round(w * rf(0.35, 0.5)), nh = Math.round(h * rf(0.35, 0.5));
      const { x, y } = r;
      poly = [
        [[x, y], [x + w - nw, y], [x + w - nw, y + nh], [x + w, y + nh], [x + w, y + h], [x, y + h]],
        [[x + nw, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y + nh], [x + nw, y + nh]],
        [[x, y], [x + w, y], [x + w, y + h - nh], [x + w - nw, y + h - nh], [x + w - nw, y + h], [x, y + h]],
        [[x, y], [x + w, y], [x + w, y + h], [x + nw, y + h], [x + nw, y + h - nh], [x, y + h - nh]],
      ][ri(0, 3)];
    }
    placed.push({ ...r, owner: id });
    bldgs.push({ id, rect: r, poly, lshape, color: jitterColor(ROOF_COLORS[ri(0, ROOF_COLORS.length - 1)]), style: 'tile' });
  }

  // ── 무단 증축 2개 (직사각형 건물 한 변에 붙여 확장, 기존 지붕 가장자리를 일부 덮음) ──
  const exts = [];
  const cands = bldgs.filter((b) => !b.lshape);
  for (let i = cands.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [cands[i], cands[j]] = [cands[j], cands[i]]; }
  for (const host of cands) {
    if (exts.length >= 2) break;
    const b = host.rect;
    const sides = [0, 1, 2, 3];
    for (let i = 3; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [sides[i], sides[j]] = [sides[j], sides[i]]; }
    for (const side of sides) {
      const depth = m(rf(4, 7)), ovl = m(2.5);
      const horizontalSide = side < 2; // 0:오른쪽 1:왼쪽 2:아래 3:위
      const along = horizontalSide ? b.h : b.w;
      const len = Math.min(along, Math.max(m(5), Math.round(along * rf(0.6, 1))));
      const off = ri(0, along - len);
      let r;
      if (side === 0) r = { x: b.x + b.w - ovl, y: b.y + off, w: ovl + depth, h: len };
      else if (side === 1) r = { x: b.x - depth, y: b.y + off, w: ovl + depth, h: len };
      else if (side === 2) r = { x: b.x + off, y: b.y + b.h - ovl, w: len, h: ovl + depth };
      else r = { x: b.x + off, y: b.y - depth, w: len, h: ovl + depth };
      if (!isFree(r, m(3), host.id)) continue;
      const k = exts.length;
      placed.push({ ...r, owner: 'e' + k });
      exts.push({
        id: 'e' + (k + 1), host: host.id, rect: r, poly: rectPoly(r.x, r.y, r.w, r.h),
        color: jitterColor(k === 0 ? BLUE_PANEL : [168, 170, 176]), // 첫 증축은 청색 패널
        style: k === 0 ? 'panel' : 'tile',
      });
      break;
    }
  }
  if (exts.length < 2) throw new Error('증축 배치 실패(seed=' + seed + ')');

  // ── 신축: 미등록 3 + 합법 1 ──
  function newBuilding(id, kind, w, h, color, style) {
    const r = place(w, h, m(5));
    placed.push({ ...r, owner: id });
    return { id, kind, rect: r, poly: rectPoly(r.x, r.y, w, h), color, style };
  }
  const swap = (w, h) => (rng() < 0.5 ? [w, h] : [h, w]);
  const [u1w, u1h] = swap(m(rf(14, 17)), m(rf(8, 10)));
  const [u2w, u2h] = swap(m(6), Math.round(2.5 / mPerPx));
  const u1 = newBuilding('u1', 'unregistered', u1w, u1h, jitterColor(BLUE_PANEL), 'panel');
  const u2 = newBuilding('u2', 'unregistered', u2w, u2h, jitterColor(CONTAINER), 'tile');
  const u3 = newBuilding('u3', 'unregistered', m(rf(10, 13)), m(rf(9, 12)), jitterColor(ROOF_COLORS[ri(0, 7)]), 'tile');
  const legal = newBuilding('l1', 'legal', m(rf(10, 14)), m(rf(8, 12)), jitterColor(ROOF_COLORS[ri(0, 7)]), 'tile');
  const news = [u1, u2, u3, legal];

  // ── 차량 (T1/T2 서로 다른 위치) ──
  function genCars(n) {
    const out = [];
    for (let k = 0; k < n; k++) {
      const road = roads[ri(0, roads.length - 1)];
      const len = m(4), wid = m(2), lane = rng() < 0.5 ? 0.25 : 0.65;
      const c = CAR_COLORS[ri(0, CAR_COLORS.length - 1)];
      if (road.dir === 'h') out.push({ x: ri(0, S - len), y: Math.round(road.y + road.h * lane - wid / 2), w: len, h: wid, c });
      else out.push({ x: Math.round(road.x + road.w * lane - wid / 2), y: ri(0, S - len), w: wid, h: len, c });
    }
    return out;
  }
  const cars1 = genCars(4), cars2 = genCars(5);

  // ── 렌더 ──
  function drawRoof(buf, o) {
    const bb = polyBBox(o.poly);
    const w = bb.x1 - bb.x0, h = bb.y1 - bb.y0;
    const ridgeH = w >= h; // 용마루 방향
    const cx = (bb.x0 + bb.x1) / 2, cy = (bb.y0 + bb.y1) / 2;
    const [r, g, b] = o.color;
    const slope = o.style === 'panel' ? 0.04 : 0.07;
    rasterPoly(o.poly, S, (x, y) => {
      const i = y * S + x, p = i * 4;
      let f = 1 + detail[i] * 0.045;
      f *= (ridgeH ? y < cy : x < cx) ? 1 + slope : 1 - slope;
      if (o.style === 'panel') f *= (((ridgeH ? x : y) >> 1) & 1) ? 1.05 : 0.95;
      buf[p] = r * f; buf[p + 1] = g * f; buf[p + 2] = b * f;
    });
  }

  function render(o) {
    const buf = bg.slice();
    paintFarms(buf, o.farmMode);
    for (const c of o.cars) {
      for (let y = c.y; y < c.y + c.h; y++) for (let x = c.x; x < c.x + c.w; x++) {
        if (x < 0 || y < 0 || x >= S || y >= S) continue;
        const p = (y * S + x) * 4, f = 1 + detail[y * S + x] * 0.05;
        buf[p] = c.c[0] * f; buf[p + 1] = c.c[1] * f; buf[p + 2] = c.c[2] * f;
      }
    }
    // 그림자: 다각형을 그림자 방향으로 훑어 마스크를 만든 뒤 한 번만 어둡게
    const mask = new Uint8Array(N);
    for (const ob of o.objs) {
      for (let k = 1; k <= o.shadowLen; k++) {
        const dx = Math.round(k * o.sdir[0]), dy = Math.round(k * o.sdir[1]);
        rasterPoly(shiftPoly(ob.poly, dx, dy), S, (x, y) => { mask[y * S + x] = 1; });
      }
    }
    for (let i = 0; i < N; i++) {
      if (mask[i]) { const p = i * 4; buf[p] *= 0.62; buf[p + 1] *= 0.62; buf[p + 2] *= 0.66; }
    }
    for (const ob of o.objs) drawRoof(buf, ob);
    // 전체 색·밝기 보정 + 센서 노이즈
    const [gr, gg, gb] = o.gain;
    for (let i = 0, j = o.noiseOff; i < N; i++, j++) {
      if (j >= N) j -= N;
      const d = detail[j] * o.noiseAmp, p = i * 4;
      buf[p] = buf[p] * gr + d; buf[p + 1] = buf[p + 1] * gg + d; buf[p + 2] = buf[p + 2] * gb + d;
    }
    if (o.shift) { // 전체 (1,1) 이동 (정합 오차)
      const u = new Uint32Array(buf.buffer);
      for (let y = S - 1; y >= 1; y--) {
        u.copyWithin(y * S + 1, (y - 1) * S, y * S - 1);
        u[y * S] = u[(y - 1) * S];
      }
      u.copyWithin(1, 0, S - 1);
    }
    return new ImageData(buf, S, S);
  }

  const asObj = (b) => ({ poly: b.poly, color: b.color, style: b.style });
  const t1 = render({
    objs: bldgs.map(asObj), cars: cars1, farmMode: 1, shadowLen: m(2.5), sdir: [0.8, 0.6],
    gain: [1, 1, 1], noiseAmp: 2, noiseOff: 0, shift: false,
  });
  const t2 = render({
    objs: [...bldgs, ...exts, ...news].map(asObj), cars: cars2, farmMode: 2, shadowLen: m(3.5), sdir: [0.85, 0.5],
    gain: [1.06, 1.03, 0.96], noiseAmp: 2.5, noiseOff: 7919, shift: true,
  });

  // ── footprint (일부는 1~2px 어긋나게) ──
  const features = [];
  const toFeature = (id, poly) => ({
    type: 'Feature', id, properties: { id },
    geometry: { type: 'Polygon', coordinates: [[...poly, poly[0]]] },
  });
  for (const b of bldgs) {
    let poly = b.poly;
    if (rng() < 0.3) {
      let dx = ri(-2, 2), dy = ri(-2, 2);
      if (dx === 0 && dy === 0) dx = 1;
      poly = shiftPoly(poly, dx, dy);
    }
    features.push(toFeature('F-' + b.id, poly));
  }
  features.push(toFeature('F-' + legal.id, legal.poly)); // 합법 신축은 대장에 등록
  const footprints = { type: 'FeatureCollection', features };

  // ── 정답 라벨 (T2 좌표 기준 = 정합 오차 반영) ──
  const toTruth = (o, type) => {
    const polygon = shiftPoly(o.poly, SHIFT, SHIFT);
    return { id: o.id, type, polygon, areaM2: polyArea(o.poly) * mPerPx * mPerPx };
  };
  const truth = [u1, u2, u3].map((o) => toTruth(o, 'unregistered'))
    .concat(exts.map((o) => toTruth(o, 'extension')));

  return {
    t1, t2, footprints, truth,
    meta: { seed, size: S, mPerPx, legalNew: toTruth(legal, 'legal') },
  };
}
