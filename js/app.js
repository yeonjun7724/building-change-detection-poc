import './viewer.js';
import { generateSample, PRESET_SEEDS } from './synth.js';
import './pipeline.js';
import './registry.js';
import './score.js';
import { showSamplePreview } from './ui.js';
import './export.js';

const DEFAULT_SEED = 42;
const select = document.getElementById('sample-select');

select.innerHTML = PRESET_SEEDS
  .map((s, i) => `<option value="${s}">샘플 ${i + 1} (시드 ${s})</option>`)
  .join('');
select.value = String(DEFAULT_SEED);

function loadSample(seed) {
  const t0 = performance.now();
  const sample = generateSample(seed);
  const ms = performance.now() - t0;
  console.log(`sample seed=${seed} generated in ${Math.round(ms)}ms`);
  showSamplePreview(sample, ms);
  return sample;
}

select.addEventListener('change', () => loadSample(Number(select.value)));
loadSample(DEFAULT_SEED);

console.log('ready');
