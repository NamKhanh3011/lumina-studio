/**
 * Agent 5 — Lumina Deconstruct & My Remix Vault Controller
 * Orchestrates YouTube Ingest Adapter, Local MP4 Scene Cut Detection,
 * 4-Stem Audio Mixer (Solo/Mute/Waveforms), Visual Layers (Cutout/Clean BG/LUT),
 * Persistent IndexedDB My Vault, Swap Slot Remixing & 1-Click Timeline Editor Handoff.
 */

import { initI18n } from '../../shared/i18n.js?v=1';
import { listStoreAssets } from '../../shared/asset-store.js?v=1';
import { analyzeLocalVideoScenes } from './scene-detector.js';
import { StemMixer, drawStemWaveform } from './audio-stems.js';
import { extractColorPresetFromImageUrl, extractVisualLayersBackend } from './visual-extractor.js';
import { deleteVaultItem, listVaultItems, saveVaultItem, sendRemixToTimeline } from './vault-store.js';

const stemMixer = new StemMixer();
let state = {
  title: 'No Video Loaded',
  source_url: '',
  duration_sec: 12.0,
  bpm: 100,
  beats_sec: [],
  scenes: [],
  stems: [],
  captions: [],
  visual_layers: null,
  blueprint: null,
  selectedSceneIdx: 0,
  viewMode: 'original',
  vaultFilter: 'all',
  vaultQuery: '',
};

let isPlaying = false;
let rafId = 0;
let toastTimer = null;

// DOM refs
const videoEl = document.getElementById('decon-preview-video');
const layerImgEl = document.getElementById('decon-layer-img');
const textBoxesEl = document.getElementById('decon-text-boxes');
const btnPlay = document.getElementById('btn-decon-play');
const timecodeEl = document.getElementById('decon-timecode');
const beatLedEl = document.getElementById('decon-beat-led');
const bpmEl = document.getElementById('decon-bpm-readout');
const progressWrap = document.getElementById('decon-progress-wrap');
const progressFill = document.getElementById('decon-progress-fill');
const progressText = document.getElementById('decon-progress-text');
const fbBanner = document.getElementById('yt-fallback-banner');
const fbInfo = document.getElementById('yt-fallback-info');

function showToast(msg) {
  const el = document.getElementById('toast-el');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}

function setProgress(pct, txt, show = true) {
  progressWrap.classList.toggle('hidden', !show);
  progressFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  progressText.textContent = txt;
}

function fmtTime(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = (s % 60).toFixed(1).padStart(4, '0');
  return `${mm}:${ss}`;
}

function renderScenes() {
  const strip = document.getElementById('scenes-strip');
  document.getElementById('scene-count-badge').textContent = `${state.scenes.length} Scenes`;
  if (!state.scenes.length) {
    strip.innerHTML = '<div class="empty-box">Load Sample Breakdown, paste a YouTube URL, or upload an MP4 to split scenes.</div>';
    return;
  }
  strip.innerHTML = '';
  state.scenes.forEach((sc, idx) => {
    const card = document.createElement('div');
    card.className = `scene-card${idx === state.selectedSceneIdx ? ' selected' : ''}`;
    const thumb = sc.swapped?.thumb_url || sc.thumb_url || '';
    card.innerHTML = `
      <div class="scene-thumb-wrap">
        ${thumb ? `<img src="${thumb}" alt="${sc.label}">` : ''}
        <span class="scene-motion-tag">${sc.motion || 'Static'}</span>
        ${sc.swapped ? '<span class="scene-swapped-tag">SWAPPED</span>' : ''}
      </div>
      <div class="scene-body">
        <div class="scene-title-row">
          <strong>${sc.label}</strong>
          <span class="type-mono-num">${fmtTime(sc.start_sec)}-${fmtTime(sc.end_sec)}</span>
        </div>
        <div class="type-body">${sc.duration_sec}s &bull; ${sc.pace || 'Medium'}</div>
        <div class="scene-actions">
          <button type="button" class="mini-btn" data-act="split" title="Split scene in half">&#9986; Split</button>
          <button type="button" class="mini-btn" data-act="extract" title="Extract Cutout & Color">Layers</button>
          <button type="button" class="mini-btn" data-act="save" title="Save to My Vault">Save</button>
        </div>
      </div>
    `;
    card.addEventListener('click', (e) => {
      if (e.target.closest('[data-act]')) return;
      state.selectedSceneIdx = idx;
      if (videoEl.src) videoEl.currentTime = sc.start_sec;
      renderScenes();
      renderInspector();
    });
    card.querySelector('[data-act="split"]').addEventListener('click', () => {
      if (sc.duration_sec < 1.0) { showToast('Scene too short to split.'); return; }
      const mid = Number((sc.start_sec + sc.duration_sec / 2).toFixed(2));
      const a = { ...sc, id: `${sc.id}_a`, label: `${sc.label}A`, end_sec: mid, duration_sec: Number((mid - sc.start_sec).toFixed(2)) };
      const b = { ...sc, id: `${sc.id}_b`, label: `${sc.label}B`, start_sec: mid, duration_sec: Number((sc.end_sec - mid).toFixed(2)) };
      state.scenes.splice(idx, 1, a, b);
      renderScenes();
      showToast(`Split ${sc.label} at ${mid}s!`);
    });
    card.querySelector('[data-act="extract"]').addEventListener('click', () => {
      state.selectedSceneIdx = idx;
      renderScenes();
      extractLayersForSelectedScene();
    });
    card.querySelector('[data-act="save"]').addEventListener('click', async () => {
      await saveVaultItem({
        category: 'motion_clips',
        name: `${state.title} — ${sc.label}`,
        tags: [sc.motion || 'motion', sc.pace || 'clip'],
        asset_id: sc.asset_id || null,
        thumb_url: thumb || null,
        payload: { ...sc },
      });
      await refreshVault();
      showToast(`Saved "${sc.label}" to My Vault!`);
    });
    strip.appendChild(card);
  });
}

function renderStems() {
  const stack = document.getElementById('stems-stack');
  if (!stemMixer.stems.length) {
    stack.innerHTML = '<div class="empty-box">No audio stems yet.</div>';
    return;
  }
  stack.innerHTML = '';
  stemMixer.stems.forEach((st) => {
    const row = document.createElement('div');
    row.className = 'stem-row';
    row.innerHTML = `
      <div class="stem-info">
        <span class="stem-dot" style="background:${st.color || '#4F7CFF'}"></span>
        <strong>${st.label}</strong>
      </div>
      <div class="stem-sm">
        <button type="button" class="sm-btn solo ${st.solo ? 'on' : ''}" title="Solo">S</button>
        <button type="button" class="sm-btn mute ${st.muted ? 'on' : ''}" title="Mute">M</button>
      </div>
      <canvas class="stem-wave" width="380" height="32"></canvas>
      <input type="range" class="stem-vol" min="0" max="1.4" step="0.05" value="${st.volume}">
      <button type="button" class="mini-btn" data-save="1">Save</button>
    `;
    drawStemWaveform(row.querySelector('canvas'), st.peaks, st.color || '#4F7CFF', state.beats_sec, state.duration_sec);
    row.querySelector('.solo').addEventListener('click', () => {
      st.solo = !st.solo;
      stemMixer.applyGains();
      renderStems();
    });
    row.querySelector('.mute').addEventListener('click', () => {
      st.muted = !st.muted;
      stemMixer.applyGains();
      renderStems();
    });
    row.querySelector('.stem-vol').addEventListener('input', (e) => {
      st.volume = Number(e.target.value);
      stemMixer.applyGains();
    });
    row.querySelector('[data-save]').addEventListener('click', async () => {
      await saveVaultItem({
        category: 'music_stems',
        name: `${state.title} — ${st.label}`,
        tags: [st.role || 'stem', `${state.bpm}bpm`],
        asset_id: st.asset_id || null,
        payload: { role: st.role, label: st.label, url: st.url || '', color: st.color, duration_sec: st.duration_sec, peaks: st.peaks },
      });
      await refreshVault();
      showToast(`Saved stem "${st.label}" to My Vault!`);
    });
    stack.appendChild(row);
  });
}

function renderCaptions() {
  const host = document.getElementById('captions-strip');
  document.getElementById('caption-count-badge').textContent = `${state.captions.length} Captions`;
  if (!state.captions.length) {
    host.innerHTML = '<div class="empty-box">No synced captions detected.</div>';
    return;
  }
  host.innerHTML = '';
  for (const c of state.captions) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'cap-chip';
    chip.innerHTML = `<span class="type-mono-num">${fmtTime(c.start)}</span><span>${c.text}</span>`;
    chip.addEventListener('click', () => { if (videoEl.src) videoEl.currentTime = Number(c.start || 0); });
    host.appendChild(chip);
  }
}

function renderMonitorOverlay() {
  const vl = state.visual_layers;
  layerImgEl.classList.add('hidden');
  layerImgEl.classList.remove('checker');
  textBoxesEl.classList.add('hidden');
  if (state.viewMode === 'cutout' && vl?.cutout_image) {
    layerImgEl.src = vl.cutout_image;
    layerImgEl.classList.add('checker');
    layerImgEl.classList.remove('hidden');
  } else if (state.viewMode === 'bg' && vl?.clean_bg_image) {
    layerImgEl.src = vl.clean_bg_image;
    layerImgEl.classList.remove('hidden');
  } else if (state.viewMode === 'text' && vl?.text_regions?.length) {
    textBoxesEl.innerHTML = vl.text_regions.map((r) => `
      <div class="tb-rect" style="left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%">
        <span>${r.label}</span>
      </div>
    `).join('');
    textBoxesEl.classList.remove('hidden');
  }
}

function renderInspector() {
  const vl = state.visual_layers;
  const preset = vl?.color_preset;
  const swEl = document.getElementById('palette-swatches');
  const stEl = document.getElementById('color-stats-grid');
  if (preset?.palette?.length) {
    swEl.innerHTML = preset.palette.map((hx) => `<div class="swatch-chip" style="background:${hx}"><span>${hx}</span></div>`).join('');
    const s = preset.stats || {};
    stEl.innerHTML = `
      <div class="cs-item"><span>LUT</span><strong class="type-badge">${preset.lut}</strong></div>
      <div class="cs-item"><span>Contrast</span><strong class="type-mono-num">${preset.contrast}</strong></div>
      <div class="cs-item"><span>Saturation</span><strong class="type-mono-num">${preset.saturation}</strong></div>
      <div class="cs-item"><span>Warmth</span><strong class="type-mono-num">${preset.warmth}</strong></div>
      <div class="cs-item"><span>Highlights</span><strong class="type-mono-num">${s.highlights ?? '—'}</strong></div>
      <div class="cs-item"><span>Shadows</span><strong class="type-mono-num">${s.shadows ?? '—'}</strong></div>
    `;
  } else {
    swEl.innerHTML = '<div class="empty-box" style="grid-column:span 5">Extract a scene to see LUT palette.</div>';
    stEl.innerHTML = '';
  }
  const ci = document.getElementById('img-insp-cutout');
  const bi = document.getElementById('img-insp-bg');
  if (vl?.cutout_image) ci.src = vl.cutout_image;
  if (vl?.clean_bg_image) bi.src = vl.clean_bg_image;

  const sc = state.scenes[state.selectedSceneIdx];
  document.getElementById('swap-selected-label').textContent = sc ? `Target: ${sc.label}` : 'Select a Scene first';
  renderMonitorOverlay();
}

async function refreshSwapSharedAssets() {
  const host = document.getElementById('swap-shared-list');
  const shared = (await listStoreAssets()).filter((a) => a.kind === 'image' || a.kind === 'video').slice(0, 12);
  if (!shared.length) {
    host.innerHTML = '<div class="empty-box">No Photo 3D / Video assets yet.</div>';
    return;
  }
  host.innerHTML = '';
  for (const a of shared) {
    const row = document.createElement('div');
    row.className = 'swap-item';
    row.innerHTML = `${a.thumb_url ? `<img src="${a.thumb_url}" alt="${a.name}">` : '<div class="vc-thumb">V</div>'}<span>${a.name}</span>`;
    row.addEventListener('click', () => {
      const sc = state.scenes[state.selectedSceneIdx];
      if (!sc) return;
      sc.swapped = { asset_id: a.id, url: a.url, thumb_url: a.thumb_url || a.url, kind: a.kind, name: a.name };
      renderScenes();
      showToast(`Swapped ${sc.label} with "${a.name}"!`);
    });
    host.appendChild(row);
  }
}

async function refreshVault() {
  const all = await listVaultItems('all');
  document.getElementById('vault-count-pill').textContent = String(all.length);
  const q = state.vaultQuery.trim().toLowerCase();
  const items = all.filter((i) => {
    if (state.vaultFilter !== 'all' && i.category !== state.vaultFilter) return false;
    if (q && !(`${i.name} ${(i.tags || []).join(' ')}`).toLowerCase().includes(q)) return false;
    return true;
  });

  const host = document.getElementById('vault-items-list');
  if (!items.length) {
    host.innerHTML = '<div class="empty-box">My Vault is empty for this category. Click Save on any clip, stem, cutout, LUT, or blueprint!</div>';
    return;
  }
  host.innerHTML = '';
  for (const it of items) {
    const card = document.createElement('div');
    card.className = 'vault-card';
    const icoMap = { motion_clips: 'V', music_stems: '♫', cutouts_bgs: '◎', color_presets: '◈', blueprints: '⊞' };
    const thumb = it.thumb_url
      ? `<img class="vc-thumb" src="${it.thumb_url}" alt="${it.name}">`
      : `<div class="vc-thumb">${icoMap[it.category] || '•'}</div>`;
    card.innerHTML = `
      <div class="vc-head">${thumb}<div class="vc-meta"><strong>${it.name}</strong><span class="type-badge">${it.category.replace('_', ' ')}</span></div></div>
      <div class="vc-actions">
        <button type="button" class="mini-btn" data-use="1">Use in Remix</button>
        <button type="button" class="mini-btn" data-del="1">Delete</button>
      </div>
    `;
    card.querySelector('[data-use]').addEventListener('click', () => {
      if (it.category === 'color_presets' && it.payload) {
        state.visual_layers = { ...(state.visual_layers || {}), color_preset: it.payload };
        renderInspector();
        showToast(`Applied preset "${it.name}"!`);
      } else if (it.category === 'motion_clips' && it.payload) {
        const sc = state.scenes[state.selectedSceneIdx];
        if (sc) {
          sc.swapped = { asset_id: it.asset_id, url: it.payload.url, thumb_url: it.thumb_url, kind: 'video', name: it.name };
          renderScenes();
          showToast(`Swapped ${sc.label} from Vault!`);
        }
      } else if (it.category === 'blueprints' && it.payload) {
        sendRemixToTimeline({ ...it.payload, title: it.name });
      } else {
        showToast(`Loaded "${it.name}" metadata!`);
      }
    });
    card.querySelector('[data-del]').addEventListener('click', async () => {
      await deleteVaultItem(it.id);
      await refreshVault();
      showToast('Deleted from My Vault.');
    });
    host.appendChild(card);
  }
}

async function applyBreakdownData(data) {
  state.title = data.title || 'Deconstructed Video';
  state.source_url = data.source_url || '';
  state.duration_sec = Number(data.duration_sec || 12);
  state.bpm = Number(data.bpm || 100);
  state.beats_sec = data.beats_sec || [];
  state.scenes = data.scenes || [];
  state.captions = data.captions || [];
  state.visual_layers = data.visual_layers || null;
  state.blueprint = data.blueprint || null;
  state.selectedSceneIdx = 0;

  document.getElementById('decon-source-title').textContent = state.title;
  bpmEl.textContent = String(Math.round(state.bpm));
  if (state.source_url) {
    videoEl.src = state.source_url;
    videoEl.muted = Boolean(data.stems?.length); // Mute original video when playing 4 separated stems
  }
  if (data.stems?.length) {
    await stemMixer.loadStemUrls(data.stems);
  }
  renderScenes();
  renderStems();
  renderCaptions();
  renderInspector();
}

async function loadSampleBreakdown() {
  fbBanner.classList.add('hidden');
  setProgress(35, 'Loading 12s Sample Breakdown (4 scenes + 4 stems + Cutout + LUT)...');
  try {
    const res = await fetch('../api/deconstruct/sample');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    await applyBreakdownData(data);
    setProgress(100, 'Sample ready!', false);
    showToast('Loaded Sample Breakdown! Press Play and test Solo/Mute on each stem.');
  } catch (err) {
    setProgress(0, '', false);
    showToast(`Sample load error: ${err.message}`);
  }
}

async function extractLayersForSelectedScene() {
  const sc = state.scenes[state.selectedSceneIdx];
  if (!sc?.thumb_url) { showToast('No thumbnail on selected scene.'); return; }
  setProgress(45, `Extracting Subject Cutout, Clean BG & LUT for ${sc.label}...`);
  try {
    const vl = await extractVisualLayersBackend(sc.thumb_url);
    state.visual_layers = vl;
    renderInspector();
    setProgress(100, 'Visual layers ready!', false);
    showToast(`Extracted Cutout + Clean BG + ${vl.color_preset?.palette?.length || 5}-color LUT!`);
  } catch (err) {
    const localPreset = await extractColorPresetFromImageUrl(sc.thumb_url);
    if (localPreset) {
      state.visual_layers = { ...(state.visual_layers || {}), color_preset: localPreset };
      renderInspector();
    }
    setProgress(0, '', false);
    showToast(`Used local Canvas color extractor (${err.message})`);
  }
}

async function handleLocalVideoUpload(file) {
  if (!file) return;
  fbBanner.classList.add('hidden');
  const mode = document.getElementById('select-decon-mode').value;
  setProgress(10, `Running instant browser-side scene detection on ${file.name}...`);
  try {
    const localRes = await analyzeLocalVideoScenes(file, (pct, msg) => setProgress(pct * 0.65, msg));
    const bandRes = await stemMixer.buildLocalBandStemsFromFile(file);
    const firstThumb = localRes.scenes[0]?.thumb_url;
    const localPreset = firstThumb ? await extractColorPresetFromImageUrl(firstThumb) : null;

    state.title = localRes.title;
    state.source_url = localRes.source_url;
    state.duration_sec = localRes.duration_sec;
    state.bpm = bandRes.bpm || 100;
    state.beats_sec = bandRes.beats || [];
    state.scenes = localRes.scenes;
    state.captions = localRes.scenes.map((s) => ({ start: s.start_sec, end: s.end_sec, text: `${s.label} • ${s.motion}` }));
    state.visual_layers = localPreset ? { color_preset: localPreset } : null;
    state.selectedSceneIdx = 0;

    document.getElementById('decon-source-title').textContent = state.title;
    bpmEl.textContent = String(state.bpm);
    videoEl.src = state.source_url;
    videoEl.muted = Boolean(bandRes.stems.length);
    renderScenes();
    renderStems();
    renderCaptions();
    renderInspector();

    // Optionally run deeper backend separation in background if file <= 25 MB
    if (mode === 'deep' && file.size <= 25 * 1024 * 1024) {
      setProgress(70, 'Uploading to Backend FFmpeg/OpenCV for real MP4 clips + 4 WAV stems...');
      const b64 = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result || ''));
        fr.onerror = reject;
        fr.readAsDataURL(file);
      });
      const jr = await fetch('../api/deconstruct/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ video_b64: b64, title: localRes.title, mode }),
      });
      if (jr.ok) {
        const jd = await jr.json();
        if (jd.job_id) await pollDeconJob(jd.job_id);
      }
    }
    setProgress(100, 'Complete!', false);
    showToast(`Analyzed "${localRes.title}" (${localRes.scenes.length} scenes, ${state.bpm} BPM)!`);
  } catch (err) {
    setProgress(0, '', false);
    showToast(`Analyze error: ${err.message}`);
  }
}

async function pollDeconJob(jobId) {
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 700));
    const r = await fetch(`../api/jobs/${encodeURIComponent(jobId)}`);
    if (!r.ok) continue;
    const j = await r.json();
    setProgress(j.progress || 50, j.message || 'Processing...');
    if (j.status === 'done' && j.result) {
      await applyBreakdownData(j.result);
      return;
    }
    if (j.status === 'error') throw new Error(j.error || 'Deconstruct job failed');
  }
}

async function handleYoutubeAnalyze() {
  const url = document.getElementById('input-yt-url').value.trim();
  const mode = document.getElementById('select-decon-mode').value;
  if (!url) { showToast('Paste a YouTube URL or click "+ Upload MP4 / MOV".'); return; }
  setProgress(20, 'Inspecting YouTube URL via backend adapter...');
  try {
    const r = await fetch('../api/deconstruct/youtube', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, mode }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.message || `HTTP ${r.status}`);
    if (d.status === 'queued' && d.job_id) {
      await pollDeconJob(d.job_id);
      setProgress(100, 'YouTube video deconstructed!', false);
      return;
    }
    setProgress(0, '', false);
    const meta = d.metadata || {};
    fbInfo.innerHTML = `${meta.thumbnail_url ? `<img src="${meta.thumbnail_url}" alt="Thumbnail">` : ''}<div><strong>${meta.title || 'YouTube Video'}</strong><br><span class="type-body">${d.env_hint}</span></div>`;
    fbBanner.classList.remove('hidden');
  } catch (err) {
    setProgress(0, '', false);
    showToast(`YouTube error: ${err.message}`);
  }
}

function togglePlayback() {
  isPlaying = !isPlaying;
  btnPlay.innerHTML = isPlaying ? '&#10074;&#10074; Pause' : '&#9654; Play';
  if (isPlaying) {
    videoEl.play().catch(() => {});
    stemMixer.play(videoEl.currentTime || 0);
  } else {
    videoEl.pause();
    stemMixer.stop();
  }
}

function tick() {
  const t = videoEl.currentTime || 0;
  timecodeEl.textContent = `${fmtTime(t)} / ${fmtTime(state.duration_sec)}`;
  const onBeat = isPlaying && state.beats_sec.some((b) => Math.abs(b - t) < 0.08);
  beatLedEl.classList.toggle('pulse', onBeat);
  rafId = requestAnimationFrame(tick);
}

// Event bindings
btnPlay.addEventListener('click', togglePlayback);
document.getElementById('btn-load-sample').addEventListener('click', loadSampleBreakdown);
document.getElementById('btn-fb-sample').addEventListener('click', loadSampleBreakdown);
document.getElementById('btn-fb-upload').addEventListener('click', () => document.getElementById('input-local-video').click());
document.getElementById('btn-fb-close').addEventListener('click', () => fbBanner.classList.add('hidden'));
document.getElementById('btn-analyze-video').addEventListener('click', handleYoutubeAnalyze);
document.getElementById('input-local-video').addEventListener('change', (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  handleLocalVideoUpload(f);
});

document.querySelectorAll('.monitor-modes .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.monitor-modes .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.viewMode = btn.dataset.vmode;
    renderMonitorOverlay();
  });
});

document.getElementById('tab-btn-inspector').addEventListener('click', () => {
  document.getElementById('tab-btn-inspector').classList.add('active');
  document.getElementById('tab-btn-vault').classList.remove('active');
  document.getElementById('pane-inspector').classList.remove('hidden');
  document.getElementById('pane-vault').classList.add('hidden');
});
document.getElementById('tab-btn-vault').addEventListener('click', () => {
  document.getElementById('tab-btn-vault').classList.add('active');
  document.getElementById('tab-btn-inspector').classList.remove('active');
  document.getElementById('pane-vault').classList.remove('hidden');
  document.getElementById('pane-inspector').classList.add('hidden');
  refreshVault();
});

document.querySelectorAll('.vf-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.vf-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.vaultFilter = btn.dataset.vcat;
    refreshVault();
  });
});
document.getElementById('vault-search').addEventListener('input', (e) => {
  state.vaultQuery = e.target.value;
  refreshVault();
});

document.getElementById('btn-extract-selected').addEventListener('click', extractLayersForSelectedScene);
document.getElementById('btn-save-color-preset').addEventListener('click', async () => {
  const preset = state.visual_layers?.color_preset;
  if (!preset) { showToast('No color preset extracted yet.'); return; }
  await saveVaultItem({ category: 'color_presets', name: `${state.title} — LUT`, tags: [preset.lut || 'lut'], payload: preset });
  await refreshVault();
  showToast('Saved Color Preset to My Vault!');
});
document.getElementById('btn-save-cutout').addEventListener('click', async () => {
  const img = state.visual_layers?.cutout_image;
  if (!img) { showToast('No subject cutout yet.'); return; }
  await saveVaultItem({ category: 'cutouts_bgs', name: `${state.title} — Cutout`, tags: ['cutout', 'png'], thumb_url: img, payload: { image: img, kind: 'cutout' } });
  await refreshVault();
  showToast('Saved Subject Cutout to My Vault!');
});
document.getElementById('btn-save-bg').addEventListener('click', async () => {
  const img = state.visual_layers?.clean_bg_image;
  if (!img) { showToast('No clean background yet.'); return; }
  await saveVaultItem({ category: 'cutouts_bgs', name: `${state.title} — Clean BG`, tags: ['background'], thumb_url: img, payload: { image: img, kind: 'clean_bg' } });
  await refreshVault();
  showToast('Saved Clean Background to My Vault!');
});
document.getElementById('btn-save-blueprint').addEventListener('click', async () => {
  const bp = {
    title: `${state.title} — Blueprint`,
    bpm: state.bpm,
    beats_sec: state.beats_sec,
    scenes: state.scenes.map((s) => ({ label: s.label, start_sec: s.start_sec, end_sec: s.end_sec, duration_sec: s.duration_sec, motion: s.motion, asset_id: s.asset_id, url: s.url, swapped: s.swapped || null })),
    stems: stemMixer.stems.map((s) => ({ id: s.id, label: s.label, role: s.role, url: s.url || '', asset_id: s.asset_id || null, color: s.color, duration_sec: s.duration_sec, volume: s.volume, muted: s.muted, solo: s.solo })),
    captions: state.captions,
    color_preset: state.visual_layers?.color_preset || null,
  };
  await saveVaultItem({ category: 'blueprints', name: bp.title, tags: ['blueprint', `${state.scenes.length}scenes`], thumb_url: state.scenes[0]?.thumb_url || null, payload: bp });
  await refreshVault();
  showToast('Saved Remix Blueprint to My Vault!');
});
document.getElementById('btn-open-timeline').addEventListener('click', () => {
  const remix = {
    title: `${state.title} (Remix)`,
    bpm: state.bpm,
    beats_sec: state.beats_sec,
    scenes: state.scenes.map((s, i) => ({
      label: s.swapped?.name || s.label,
      start_sec: s.start_sec,
      duration_sec: s.duration_sec,
      transition: i > 0 ? 'crossfade' : 'none',
      asset_id: s.swapped?.asset_id || s.asset_id || null,
      url: s.swapped?.url || s.url || '',
      kind: s.swapped?.kind || 'video',
    })),
    stems: stemMixer.stems.filter((s) => s.url && !s.muted).map((s) => ({
      label: s.label, role: s.role, url: s.url, asset_id: s.asset_id || null, color: s.color, duration_sec: s.duration_sec, volume: s.volume,
    })),
    captions: state.captions,
    color_preset: state.visual_layers?.color_preset || null,
  };
  sendRemixToTimeline(remix);
});

document.getElementById('input-swap-file').addEventListener('change', (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  const sc = state.scenes[state.selectedSceneIdx];
  if (!f || !sc) return;
  const objUrl = URL.createObjectURL(f);
  sc.swapped = { url: objUrl, thumb_url: f.type.startsWith('image/') ? objUrl : sc.thumb_url, kind: f.type.startsWith('image/') ? 'image' : 'video', name: f.name };
  renderScenes();
  showToast(`Swapped ${sc.label} with local file "${f.name}"!`);
});

document.getElementById('btn-decon-env-guide').addEventListener('click', () => document.getElementById('decon-env-modal').classList.remove('hidden'));
document.getElementById('btn-close-decon-env').addEventListener('click', () => document.getElementById('decon-env-modal').classList.add('hidden'));

async function boot() {
  initI18n();
  fetch('../api/health').then((r) => (r.ok ? r.json() : null)).then((h) => {
    const dp = h?.deconstruct_providers;
    if (!dp) return;
    document.getElementById('btn-decon-env-guide').textContent = dp.external_worker_configured || dp.ytdlp_local ? 'Adapter: Worker Ready' : 'Adapter: Local Engine';
    document.getElementById('decon-provider-detail').textContent = `yt-dlp local: ${dp.ytdlp_local} • External GPU Worker: ${dp.external_worker_configured} • Demucs: ${dp.demucs_model} • Fallback: ${dp.local_fallback}`;
  }).catch(() => {});

  await refreshVault();
  await refreshSwapSharedAssets();
  await loadSampleBreakdown();
  rafId = requestAnimationFrame(tick);
}

boot();
