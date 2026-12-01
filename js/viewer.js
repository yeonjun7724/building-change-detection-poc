// 비교 뷰어 (Stage 2): 확대/이동, T1/T2 스와이프, 레이어, footprint 그리기·선택·삭제

import { featureRings, pointInFeature, rectToRing, addPolygonFeature, removeFeature } from './registry.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const MAX_SCALE = 64;

/** 화면(캔버스 CSS px) 좌표 → 영상 픽셀 좌표 */
export const screenToImage = (view, sx, sy) => [(sx - view.tx) / view.scale, (sy - view.ty) / view.scale];
/** 영상 픽셀 좌표 → 화면(캔버스 CSS px) 좌표 */
export const imageToScreen = (view, ix, iy) => [ix * view.scale + view.tx, iy * view.scale + view.ty];

function toCanvas(imageData) {
  if (!imageData) return null;
  const c = document.createElement('canvas');
  c.width = imageData.width; c.height = imageData.height;
  c.getContext('2d').putImageData(imageData, 0, 0);
  return c;
}

export class Viewer {
  /**
   * @param {HTMLElement} stage 뷰어를 넣을 position:relative 요소
   * @param {{onFootprintsChange?:Function,onSelect?:Function,onHint?:Function}} opts
   */
  constructor(stage, opts = {}) {
    this.stage = stage;
    this.opts = opts;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'stage-canvas';
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('aria-label', '영상 뷰어. 휠로 확대·축소, 드래그로 이동');
    this.ctx = this.canvas.getContext('2d');
    this.handle = this._buildHandle();
    this.probe = document.createElement('span'); // CSS 토큰(light-dark 등)을 실제 색으로 해석하기 위한 탐침
    this.probe.hidden = true;
    stage.prepend(this.canvas);
    stage.append(this.handle, this.probe);

    this.view = { scale: 1, tx: 0, ty: 0 };
    this.cw = 1; this.ch = 1; this.dpr = 1;
    this.imgW = 0; this.imgH = 0;
    this.t1 = null; this.t2 = null;
    this.layers = { t1: true, t2: true, fp: true, detect: true, mid: false };
    this.overlays = { detect: null, mid: null }; // (ctx, view) => void, 영상 좌표계로 그림
    this.opacity = 1;
    this.split = 0.5;
    this.footprints = null;
    this.selectedId = null;
    this.drawMode = false;
    this.polyPts = null; this.rectDraft = null; this.cursor = null;
    this.pointers = new Map(); this.gesture = null; this.lastClick = null;
    this.autoFit = true; this.fitScale = 1;
    this._raf = 0;

    this._bind();
    new ResizeObserver(() => this._resize()).observe(stage);
    this._resize();
  }

  // ── 공개 API ──
  setImages(t1, t2) {
    const prev = this.imgW + 'x' + this.imgH;
    this.t1 = toCanvas(t1); this.t2 = toCanvas(t2);
    const base = this.t1 || this.t2;
    this.imgW = base ? base.width : 0; this.imgH = base ? base.height : 0;
    this.stage.classList.toggle('has-image', !!base);
    if (prev !== this.imgW + 'x' + this.imgH) this.fit();
    this._layoutHandle(); this._invalidate();
  }
  setFootprints(fc) {
    this.footprints = fc;
    if (this.selectedId && !(fc && fc.features.some((f) => f.id === this.selectedId))) this._select(null);
    this._invalidate();
  }
  setLayer(name, on) { this.layers[name] = !!on; this._layoutHandle(); this._invalidate(); }
  setOverlay(name, fn) { this.overlays[name] = fn; this._invalidate(); }
  setOpacity(v) { this.opacity = clamp(v, 0, 1); this._invalidate(); }
  setSplit(f) {
    this.split = clamp(f, 0, 1);
    this.handle.setAttribute('aria-valuenow', String(Math.round(this.split * 100)));
    this._layoutHandle(); this._invalidate();
  }
  setDrawMode(on) {
    this.drawMode = !!on;
    this.polyPts = null; this.rectDraft = null;
    this.canvas.classList.toggle('drawing', this.drawMode);
    this._invalidate();
  }
  fit() {
    this.autoFit = true;
    if (!this.imgW) return;
    const s = Math.min(this.cw / this.imgW, this.ch / this.imgH) * 0.96;
    this.fitScale = s;
    this.view = { scale: s, tx: (this.cw - this.imgW * s) / 2, ty: (this.ch - this.imgH * s) / 2 };
    this._invalidate();
  }
  /** 영상 좌표 (x, y)가 화면 중앙에 오도록 확대 이동 (Stage 4 후보 이동용) */
  focusOn(x, y, scale) {
    this.autoFit = false;
    const s = clamp(scale || this.view.scale, this.fitScale * 0.5, MAX_SCALE);
    this.view = { scale: s, tx: this.cw / 2 - x * s, ty: this.ch / 2 - y * s };
    this._invalidate();
  }
  zoomBy(factor) { this._zoomAt(this.cw / 2, this.ch / 2, factor); }
  refresh() { this._invalidate(); }
  deleteSelected() {
    if (!this.selectedId || !this.footprints) return;
    this.footprints = removeFeature(this.footprints, this.selectedId);
    this._select(null);
    this.opts.onFootprintsChange && this.opts.onFootprintsChange(this.footprints);
    this._invalidate();
  }
  screenToImage(sx, sy) { return screenToImage(this.view, sx, sy); }
  imageToScreen(ix, iy) { return imageToScreen(this.view, ix, iy); }

  // ── 내부 ──
  _select(id) {
    this.selectedId = id;
    this.opts.onSelect && this.opts.onSelect(id);
    this._invalidate();
  }
  _hint(msg) { this.opts.onHint && this.opts.onHint(msg); }

  _buildHandle() {
    const h = document.createElement('div');
    h.className = 'swipe';
    h.tabIndex = 0;
    h.setAttribute('role', 'slider');
    h.setAttribute('aria-label', 'T1/T2 비교 슬라이더');
    h.setAttribute('aria-valuemin', '0'); h.setAttribute('aria-valuemax', '100'); h.setAttribute('aria-valuenow', '50');
    h.innerHTML = '<span class="swipe-line"></span>'
      + '<span class="swipe-tag l" aria-hidden="true">T1<b>과거</b></span>'
      + '<span class="swipe-tag r" aria-hidden="true">T2<b>최근</b></span>'
      + '<span class="swipe-knob" aria-hidden="true"><svg class="i"><use href="#i-lr"/></svg></span>';
    const setFromEvent = (e) => {
      const r = this.canvas.getBoundingClientRect();
      this.setSplit((e.clientX - r.left) / r.width);
    };
    h.addEventListener('pointerdown', (e) => { h.setPointerCapture(e.pointerId); h._drag = true; setFromEvent(e); e.preventDefault(); });
    h.addEventListener('pointermove', (e) => { if (h._drag) setFromEvent(e); });
    const end = () => { h._drag = false; };
    h.addEventListener('pointerup', end); h.addEventListener('pointercancel', end);
    h.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 0.1 : 0.02;
      if (e.key === 'ArrowLeft') { this.setSplit(this.split - step); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { this.setSplit(this.split + step); e.preventDefault(); }
    });
    return h;
  }
  _layoutHandle() {
    const show = !!(this.t1 && this.t2 && this.layers.t1 && this.layers.t2);
    this.handle.hidden = !show;
    this.handle.style.left = this.split * this.cw + 'px';
  }

  _resize() {
    const r = this.stage.getBoundingClientRect();
    this.cw = Math.max(1, r.width); this.ch = Math.max(1, r.height);
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(this.cw * this.dpr);
    this.canvas.height = Math.round(this.ch * this.dpr);
    if (this.autoFit && this.imgW) this.fit(); else if (this.imgW) this.fitScale = Math.min(this.cw / this.imgW, this.ch / this.imgH) * 0.96;
    this._layoutHandle(); this._invalidate();
  }

  _pos(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  _zoomAt(sx, sy, factor) {
    const v = this.view;
    const ns = clamp(v.scale * factor, this.fitScale * 0.5, MAX_SCALE);
    const k = ns / v.scale;
    this.view = { scale: ns, tx: sx - (sx - v.tx) * k, ty: sy - (sy - v.ty) * k };
    this.autoFit = false;
    this._invalidate();
  }

  _bind() {
    const c = this.canvas;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    this.stage.addEventListener('wheel', (e) => {
      if (!this.imgW) return;
      e.preventDefault();
      const r = c.getBoundingClientRect();
      this._zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
    }, { passive: false });
    c.addEventListener('pointerdown', (e) => this._onDown(e));
    c.addEventListener('pointermove', (e) => this._onMove(e));
    c.addEventListener('pointerup', (e) => this._onUp(e, false));
    c.addEventListener('pointercancel', (e) => this._onUp(e, true));
    c.addEventListener('keydown', (e) => this._onKey(e));
    c.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.opts.onCursor && this.opts.onCursor(null); });
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => this._invalidate());
  }

  _pinchState() {
    const [a, b] = [...this.pointers.values()];
    return { kind: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, c0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, v0: { ...this.view } };
  }

  _onDown(e) {
    if (!this.imgW) return;
    this.canvas.focus({ preventScroll: true });
    this.canvas.setPointerCapture(e.pointerId);
    const p = this._pos(e);
    this.pointers.set(e.pointerId, { x: p.x, y: p.y, sx: p.x, sy: p.y, moved: false, type: e.pointerType });
    if (this.pointers.size === 2) { this.rectDraft = null; this.gesture = this._pinchState(); return; }
    if (this.pointers.size > 2) return;
    const panButton = e.button === 1 || e.button === 2;
    if (this.drawMode && !panButton) {
      this.gesture = { kind: 'draw', id: e.pointerId, startImg: screenToImage(this.view, p.x, p.y) };
    } else {
      this.gesture = { kind: 'pan', id: e.pointerId, tx0: this.view.tx, ty0: this.view.ty };
    }
  }

  _onMove(e) {
    const p = this._pos(e);
    if (e.pointerType === 'mouse' && this.opts.onCursor && this.imgW) this.opts.onCursor(screenToImage(this.view, p.x, p.y));
    const rec = this.pointers.get(e.pointerId);
    if (!rec) {
      if (this.polyPts) { this.cursor = screenToImage(this.view, p.x, p.y); this._invalidate(); }
      return;
    }
    rec.x = p.x; rec.y = p.y;
    if (Math.hypot(p.x - rec.sx, p.y - rec.sy) > (rec.type === 'touch' ? 8 : 4)) rec.moved = true;
    const g = this.gesture;
    if (!g) return;
    if (g.kind === 'pinch' && this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const ns = clamp(g.v0.scale * (d / g.d0), this.fitScale * 0.5, MAX_SCALE);
      const ix = (g.c0.x - g.v0.tx) / g.v0.scale, iy = (g.c0.y - g.v0.ty) / g.v0.scale;
      this.view = { scale: ns, tx: c.x - ix * ns, ty: c.y - iy * ns };
      this.autoFit = false;
      this._invalidate();
    } else if (g.kind === 'pan' && g.id === e.pointerId && rec.moved) {
      this.view = { ...this.view, tx: g.tx0 + (p.x - rec.sx), ty: g.ty0 + (p.y - rec.sy) };
      this.autoFit = false;
      this._invalidate();
    } else if (g.kind === 'draw' && g.id === e.pointerId && rec.moved) {
      this.rectDraft = { a: g.startImg, b: screenToImage(this.view, p.x, p.y) };
      this._invalidate();
    }
  }

  _onUp(e, cancelled) {
    const rec = this.pointers.get(e.pointerId);
    this.pointers.delete(e.pointerId);
    const g = this.gesture;
    if (!rec || !g) return;
    if (g.kind === 'pinch') {
      if (this.pointers.size < 2) { this.gesture = null; for (const r of this.pointers.values()) r.moved = true; }
      return;
    }
    if (g.id !== e.pointerId) return;
    this.gesture = null;
    if (cancelled) { this.rectDraft = null; this._invalidate(); return; }
    const [ix, iy] = screenToImage(this.view, rec.x, rec.y);
    if (g.kind === 'pan') {
      if (!rec.moved) this._pick(ix, iy);
    } else if (g.kind === 'draw') {
      if (rec.moved) this._commitRect(); else this._click(rec, ix, iy);
    }
  }

  _pick(ix, iy) {
    let hit = null;
    if (this.footprints && this.layers.fp) {
      for (const f of this.footprints.features) if (pointInFeature(f, ix, iy)) hit = f.id; // 마지막(맨 위) 우선
    }
    this._select(hit);
  }

  _commitRect() {
    const d = this.rectDraft;
    this.rectDraft = null;
    if (!d) return;
    if (Math.abs(d.a[0] - d.b[0]) < 2 || Math.abs(d.a[1] - d.b[1]) < 2) { this._hint('사각형이 너무 작습니다.'); this._invalidate(); return; }
    this._addRing(rectToRing(...d.a, ...d.b));
  }

  _click(rec, ix, iy) {
    const now = performance.now();
    const lc = this.lastClick;
    const dbl = lc && now - lc.t < 350 && Math.hypot(rec.x - lc.x, rec.y - lc.y) < 24;
    this.lastClick = { t: now, x: rec.x, y: rec.y };
    const pt = [Math.round(ix * 10) / 10, Math.round(iy * 10) / 10];
    if (dbl && this.polyPts) { this.lastClick = null; this._finishPoly(); return; }
    (this.polyPts = this.polyPts || []).push(pt);
    this.cursor = pt;
    this._hint('다각형 그리기: 클릭으로 꼭짓점 추가, 더블클릭 또는 Enter로 완료, Esc로 취소');
    this._invalidate();
  }

  _finishPoly() {
    const pts = this.polyPts;
    this.polyPts = null;
    if (pts && pts.length >= 3) this._addRing(pts);
    else { this._hint('다각형은 꼭짓점이 3개 이상 필요합니다.'); this._invalidate(); }
  }

  _addRing(ring) {
    const fc = addPolygonFeature(this.footprints || { type: 'FeatureCollection', features: [] }, ring);
    this.footprints = fc;
    this._select(fc.features[fc.features.length - 1].id);
    this.opts.onFootprintsChange && this.opts.onFootprintsChange(fc);
    this._invalidate();
  }

  _onKey(e) {
    if (e.key === 'Enter' && this.polyPts) { this._finishPoly(); e.preventDefault(); }
    else if (e.key === 'Escape') { this.polyPts = null; this.rectDraft = null; this._select(null); e.preventDefault(); }
    else if ((e.key === 'Backspace') && this.polyPts) { this.polyPts.pop(); if (!this.polyPts.length) this.polyPts = null; this._invalidate(); e.preventDefault(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { this.deleteSelected(); e.preventDefault(); }
    else if (e.key === '+' || e.key === '=') this._zoomAt(this.cw / 2, this.ch / 2, 1.25);
    else if (e.key === '-') this._zoomAt(this.cw / 2, this.ch / 2, 0.8);
    else if (e.key === '0') this.fit();
  }

  // ── 그리기 ──
  _invalidate() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => this.render());
  }

  /** CSS 토큰(var(--x))을 실제 rgb 색 문자열로 해석 */
  _cssColor(name, fallback) {
    this.probe.style.color = '';
    this.probe.style.color = `var(${name})`;
    return getComputedStyle(this.probe).color || fallback;
  }

  render() {
    this._raf = 0;
    const ctx = this.ctx, dpr = this.dpr, v = this.view;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (!this.imgW) return;
    ctx.imageSmoothingEnabled = v.scale < 2;
    const imgT = () => ctx.setTransform(dpr * v.scale, 0, 0, dpr * v.scale, dpr * v.tx, dpr * v.ty);
    const both = !!(this.t1 && this.t2 && this.layers.t1 && this.layers.t2);

    // 영상이 떠 있는 느낌의 그림자
    ctx.save();
    imgT();
    ctx.shadowColor = 'rgba(0,0,0,0.30)'; ctx.shadowBlur = 28 * dpr; ctx.shadowOffsetY = 6 * dpr;
    ctx.fillStyle = this._cssColor('--surface', '#fff');
    ctx.fillRect(0, 0, this.imgW, this.imgH);
    ctx.restore();

    if (this.layers.t1 && this.t1) { imgT(); ctx.drawImage(this.t1, 0, 0); }
    if (this.layers.t2 && this.t2) {
      ctx.save();
      if (both) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const sx = this.split * this.cw;
        ctx.beginPath(); ctx.rect(sx, 0, this.cw - sx, this.ch); ctx.clip();
      }
      imgT(); ctx.globalAlpha = this.opacity; ctx.drawImage(this.t2, 0, 0);
      ctx.restore();
    }
    for (const name of ['mid', 'detect']) {
      if (this.layers[name] && this.overlays[name]) { ctx.save(); imgT(); this.overlays[name](ctx, v); ctx.restore(); }
    }

    // 벡터 레이어 (화면 좌표)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineJoin = 'round';
    const colFp = this._cssColor('--footprint', '#d4d0ca');
    const colSel = this._cssColor('--accent', '#0075de');
    const HALO = 'rgba(0,0,0,0.5)';
    const toS = ([x, y]) => imageToScreen(v, x, y);
    const trace = (ring) => {
      ctx.beginPath();
      ring.forEach((pt, i) => { const [sx, sy] = toS(pt); if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy); });
      ctx.closePath();
    };
    const strokeWithHalo = (color, w) => {
      ctx.setLineDash([]);
      ctx.strokeStyle = HALO; ctx.lineWidth = w + 1.8; ctx.stroke();
      ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke();
    };

    if (this.layers.fp && this.footprints) {
      for (const f of this.footprints.features) {
        if (f.id === this.selectedId) continue;
        for (const ring of featureRings(f)) { trace(ring); strokeWithHalo(colFp, 1.2); }
      }
      const sel = this.footprints.features.find((f) => f.id === this.selectedId);
      if (sel) {
        ctx.beginPath();
        for (const ring of featureRings(sel)) ring.forEach((pt, i) => { const [sx, sy] = toS(pt); if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy); });
        ctx.fillStyle = colSel; ctx.globalAlpha = 0.2; ctx.fill('evenodd'); ctx.globalAlpha = 1;
        for (const ring of featureRings(sel)) { trace(ring); strokeWithHalo(colSel, 2.4); }
        // 꼭짓점 핸들
        for (const ring of featureRings(sel)) {
          for (let k = 0; k < ring.length - 1; k++) {
            const [sx, sy] = toS(ring[k]);
            ctx.fillStyle = '#fff'; ctx.strokeStyle = colSel; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.rect(sx - 3.5, sy - 3.5, 7, 7); ctx.fill(); ctx.stroke();
          }
        }
      }
    }

    // 그리는 중인 도형
    const dash = () => { ctx.setLineDash([7, 5]); ctx.strokeStyle = HALO; ctx.lineWidth = 4.5; ctx.stroke(); ctx.strokeStyle = colSel; ctx.lineWidth = 2; ctx.stroke(); ctx.setLineDash([]); };
    if (this.rectDraft) { trace(rectToRing(...this.rectDraft.a, ...this.rectDraft.b)); ctx.fillStyle = colSel; ctx.globalAlpha = 0.12; ctx.fill(); ctx.globalAlpha = 1; dash(); }
    if (this.polyPts) {
      const pts = this.cursor ? [...this.polyPts, this.cursor] : this.polyPts;
      ctx.beginPath();
      pts.forEach((pt, i) => { const [sx, sy] = toS(pt); if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy); });
      dash();
      for (const pt of this.polyPts) {
        const [sx, sy] = toS(pt);
        ctx.fillStyle = '#fff'; ctx.strokeStyle = colSel; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(sx, sy, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    this.opts.onView && this.opts.onView(this.view);
  }
}
