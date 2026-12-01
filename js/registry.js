// 대장(footprint) 입력·검증과 영상 업로드 (Stage 2)
// footprint는 픽셀 좌표 GeoJSON(Polygon/MultiPolygon)으로 다룬다. 모든 함수는 입력을 바꾸지 않는다.

export class RegistryError extends Error {}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function normRing(ring, where) {
  if (!Array.isArray(ring) || ring.length < 3) throw new RegistryError(`${where}: 꼭짓점이 3개 이상 필요합니다.`);
  const out = [];
  for (const pt of ring) {
    if (!Array.isArray(pt) || pt.length < 2 || !isNum(pt[0]) || !isNum(pt[1])) {
      throw new RegistryError(`${where}: 좌표는 [x, y] 숫자 쌍이어야 합니다.`);
    }
    out.push([pt[0], pt[1]]);
  }
  const a = out[0], b = out[out.length - 1];
  if (a[0] !== b[0] || a[1] !== b[1]) out.push([a[0], a[1]]);
  if (out.length < 4) throw new RegistryError(`${where}: 서로 다른 꼭짓점이 3개 이상 필요합니다.`);
  return out;
}

function normPolygon(coords, where) {
  if (!Array.isArray(coords) || coords.length === 0) throw new RegistryError(`${where}: coordinates가 비어 있습니다.`);
  return coords.map((r, i) => normRing(r, `${where} ${i === 0 ? '외곽' : '구멍 ' + i}`));
}

function normGeometry(g, where) {
  if (!g || typeof g !== 'object') throw new RegistryError(`${where}: geometry가 없습니다.`);
  if (g.type === 'Polygon') return { type: 'Polygon', coordinates: normPolygon(g.coordinates, where) };
  if (g.type === 'MultiPolygon') {
    if (!Array.isArray(g.coordinates) || g.coordinates.length === 0) throw new RegistryError(`${where}: coordinates가 비어 있습니다.`);
    return { type: 'MultiPolygon', coordinates: g.coordinates.map((p, i) => normPolygon(p, `${where} 폴리곤 ${i + 1}`)) };
  }
  throw new RegistryError(`${where}: '${g.type}' 형식은 지원하지 않습니다. Polygon 또는 MultiPolygon만 사용할 수 있습니다.`);
}

export const emptyFootprints = () => ({ type: 'FeatureCollection', features: [] });

/** feature의 모든 링(외곽+구멍) */
export function featureRings(feature) {
  const g = feature.geometry;
  return g.type === 'Polygon' ? g.coordinates : g.coordinates.flat();
}

/** 짝홀 규칙으로 점이 도형 안에 있는지 */
export function pointInFeature(feature, x, y) {
  let inside = false;
  for (const ring of featureRings(feature)) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/**
 * GeoJSON 텍스트를 검증·정규화한다. 실패하면 RegistryError(한국어 메시지)를 던진다.
 * @returns {{fc: object, warnings: string[]}}
 */
export function parseFootprintGeoJSON(text, imgSize) {
  let data;
  try { data = JSON.parse(text); } catch { throw new RegistryError('JSON을 읽을 수 없습니다. GeoJSON 파일이 맞는지 확인하세요.'); }
  let feats;
  if (data && data.type === 'FeatureCollection') {
    if (!Array.isArray(data.features)) throw new RegistryError('FeatureCollection에 features 배열이 없습니다.');
    feats = data.features;
  } else if (data && data.type === 'Feature') feats = [data];
  else if (data && (data.type === 'Polygon' || data.type === 'MultiPolygon')) feats = [{ type: 'Feature', properties: {}, geometry: data }];
  else throw new RegistryError('GeoJSON이 아닙니다. FeatureCollection, Feature, Polygon, MultiPolygon 중 하나여야 합니다.');
  if (feats.length === 0) throw new RegistryError('도형이 하나도 없습니다.');

  const used = new Set();
  const features = feats.map((f, i) => {
    if (!f || f.type !== 'Feature') throw new RegistryError(`${i + 1}번째 항목이 Feature가 아닙니다.`);
    const geometry = normGeometry(f.geometry, `${i + 1}번째 도형`);
    let id = f.id != null ? f.id : f.properties && f.properties.id != null ? f.properties.id : 'F' + (i + 1);
    id = String(id);
    while (used.has(id)) id += '_';
    used.add(id);
    return { type: 'Feature', id, properties: { ...(f.properties || {}), id }, geometry };
  });

  const warnings = [];
  if (imgSize) {
    let outside = 0, minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const f of features) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const ring of featureRings(f)) for (const [x, y] of ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      minX = Math.min(minX, x0); minY = Math.min(minY, y0); maxX = Math.max(maxX, x1); maxY = Math.max(maxY, y1);
      if (x1 < 0 || y1 < 0 || x0 > imgSize.width || y0 > imgSize.height) outside++;
    }
    if (Math.max(imgSize.width, imgSize.height) >= 512 && minX >= -180 && maxX <= 180 && minY >= -90 && maxY <= 90) {
      warnings.push('경위도 좌표로 보입니다. 이 앱은 영상 픽셀 좌표가 필요합니다.');
    } else if (outside > 0) {
      warnings.push(`영상 범위를 벗어난 도형이 ${outside}개 있습니다. 좌표 기준(픽셀)을 확인하세요.`);
    }
  }
  return { fc: { type: 'FeatureCollection', features }, warnings };
}

export const rectToRing = (x0, y0, x1, y1) => [
  [Math.min(x0, x1), Math.min(y0, y1)], [Math.max(x0, x1), Math.min(y0, y1)],
  [Math.max(x0, x1), Math.max(y0, y1)], [Math.min(x0, x1), Math.max(y0, y1)],
];

/** 직접 그린 도형을 추가한 새 FeatureCollection (id: D1, D2, …) */
export function addPolygonFeature(fc, ring) {
  let n = 0;
  for (const f of fc.features) { const m = /^D(\d+)$/.exec(String(f.id)); if (m) n = Math.max(n, Number(m[1])); }
  const id = 'D' + (n + 1);
  const closed = [...ring, ring[0]];
  const feature = { type: 'Feature', id, properties: { id, drawn: true }, geometry: { type: 'Polygon', coordinates: [closed] } };
  return { type: 'FeatureCollection', features: [...fc.features, feature] };
}

export function removeFeature(fc, id) {
  return { type: 'FeatureCollection', features: fc.features.filter((f) => f.id !== id) };
}

/** PNG/JPG 파일 → ImageData (브라우저 밖으로 전송하지 않음) */
export async function loadImageFile(file) {
  if (!/^image\/(png|jpeg)$/.test(file.type) && !/\.(png|jpe?g)$/i.test(file.name)) {
    throw new RegistryError('PNG 또는 JPG 파일만 올릴 수 있습니다.');
  }
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new RegistryError('영상을 읽을 수 없습니다. 파일이 손상되지 않았는지 확인하세요.'); }
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  bmp.close();
  return img;
}
