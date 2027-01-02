/**
 * Lumina AI Video Generator Controller (Phase 4)
 * Connects Shared Media Asset Library (Images from /photo/, Audio from /vocal/, Videos)
 * to 3 async AI Video pipelines:
 *   1. Talking Photo / Lip-Sync
 *   2. Image-to-Video + Audio Sync
 *   3. Auto Story / Beat-Sync + Auto Captions
 * With live Job Queue polling, <video> preview, and 1-click "Open in Timeline Editor ->" handoff!
 */

import {
  listStoreAssets,
  saveAssetToStore,
  deleteStoreAsset,
  getStoreAsset,
  onAssetStoreChange,
} from '../../shared/asset-store.js?v=1';
import { initI18n } from '../../shared/i18n.js?v=1';

let activeMode = 'talking';
let filterKind = '';
let assets = [];
let toastTimer = null;

// Selected inputs per mode
const sel = {
  talkImg: null,
  talkAud: null,
  i2vStart: null,
  i2vEnd: null,
  i2vAud: null,
  i2vMotion: 'zoom_in',
  storyImgs: [],
  storyAud: null,
};

const jobs = new Map();

function showToast(msg) {
  const el = document.getElementById('toast-el');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3400);
}

function renderSlots() {
  const paintImgSlot = (id, asset, placeholder) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (!asset) { el.classList.remove('filled'); el.textContent = placeholder; return; }
    el.classList.add('filled');
    el.innerHTML = `<img src="${asset.thumb_url || asset.url}" alt="${asset.name}"><span>${asset.name}</span>`;
  };
  const paintAudSlot = (id, asset, placeholder) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (!asset) { el.classList.remove('filled'); el.textContent = placeholder; return; }
    el.classList.add('filled');
    const dur = asset.metadata?.duration_sec ? `${Number(asset.metadata.duration_sec).toFixed(1)}s` : '';
    el.innerHTML = `<div style="font-size:20px">&#9835;</div><strong>${asset.name}</strong><span>${dur}</span>`;
  };

  paintImgSlot('slot-talk-img', sel.talkImg, 'Click an Image on the left');
  paintAudSlot('slot-talk-aud', sel.talkAud, 'Click an Audio on the left');
  paintImgSlot('slot-i2v-start', sel.i2vStart, 'Pick Start Image');
  paintImgSlot('slot-i2v-end', sel.i2vEnd, 'Optional End Image');
  paintAudSlot('slot-i2v-aud', sel.i2vAud, 'Pick Audio');
  paintAudSlot('slot-story-aud', sel.storyAud, 'Pick Audio');

  const multiEl = document.getElementById('slot-story-imgs');
  document.getElementById('story-img-count').textContent = String(sel.storyImgs.length);
  if (!sel.storyImgs.length) {
    multiEl.classList.remove('filled');
    multiEl.textContent = 'Click images on the left to add scenes';
  } else {
    multiEl.classList.add('filled');
    multiEl.innerHTML = sel.storyImgs.map((a) => `<img src="${a.thumb_url || a.url}" title="${a.name}" alt="${a.name}">`).join('');
  }
}

function assignAssetToCurrentMode(asset) {
  if (asset.kind === 'image') {
    if (activeMode === 'talking') sel.talkImg = asset;
    else if (activeMode === 'i2v') {
      if (!sel.i2vStart) sel.i2vStart = asset;
      else sel.i2vEnd = asset;
    } else if (activeMode === 'story') {
      if (sel.storyImgs.length < 12) sel.storyImgs.push(asset);
    }
    showToast(`Selected image: ${asset.name}`);
  } else if (asset.kind === 'audio') {
    if (activeMode === 'talking') sel.talkAud = asset;
    else if (activeMode === 'i2v') sel.i2vAud = asset;
    else if (activeMode === 'story') sel.storyAud = asset;
    showToast(`Selected audio: ${asset.name}`);
  }
  renderSlots();
}

function renderAssetList() {
  const listEl = document.getElementById('asset-list');
  if (!listEl) return;
  if (!assets.length) {
    listEl.innerHTML = '<div class="empty-hint">Library empty. Upload media above or click "Save & Send to AI Video" inside Photo / Vocal Studio!</div>';
    return;
  }
  listEl.innerHTML = '';
  for (const a of assets) {
    const card = document.createElement('div');
    card.className = 'asset-card';
    const thumb = a.kind === 'image' || (a.kind === 'video' && a.thumb_url)
      ? `<img class="asset-thumb" src="${a.thumb_url || a.url}" alt="${a.name}">`
      : `<div class="asset-thumb">${a.kind === 'audio' ? '&#9835;' : '&#127916;'}</div>`;
    const sub = a.kind === 'audio'
      ? `${(a.metadata?.duration_sec || 0).toFixed(1)}s • ${a.source_module}`
      : `${a.metadata?.width || '?'}×${a.metadata?.height || '?'} • ${a.source_module}`;
    card.innerHTML = `${thumb}<div class="asset-meta"><strong>${a.name}</strong><small>${sub}</small></div><button class="asset-del" type="button" title="Delete">&times;</button>`;
    card.addEventListener('click', (e) => {
      if (e.target.classList.contains('asset-del')) return;
      assignAssetToCurrentMode(a);
    });
    card.querySelector('.asset-del').addEventListener('click', async () => {
      await deleteStoreAsset(a.id);
      await loadAssets();
    });
    listEl.appendChild(card);
  }
}

async function loadAssets() {
  assets = await listStoreAssets(filterKind);
  renderAssetList();
}

function renderJobs() {
  const host = document.getElementById('jobs-list');
  if (!host) return;
  const list = Array.from(jobs.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (!list.length) {
    host.innerHTML = '<div class="empty-hint">No jobs yet. Choose an Image + Audio and press Generate!</div>';
    return;
  }
  host.innerHTML = '';
  for (const j of list) {
    const card = document.createElement('div');
    card.className = 'job-card';
    const videoHtml = j.status === 'done' && j.output_url
      ? `<video class="job-video" src="${j.output_url}" controls playsinline></video>
         <div class="job-actions">
           <a class="btn-dl" href="${j.output_url}" download="${j.kind}-${j.job_id}.mp4">Download MP4</a>
           <a class="btn-handoff" href="../video/?import_job=${encodeURIComponent(j.job_id)}">Timeline Editor &rarr;</a>
         </div>`
      : '';
    const retryHtml = j.status === 'error' && j._retrySpec
      ? `<button type="button" class="btn-retry" data-retry="${j.job_id}">&#8635; Retry Job</button>`
      : '';
    card.innerHTML = `
      <div class="job-head"><strong>${j.title}</strong><span class="job-badge ${j.status}">${j.status}</span></div>
      <div class="job-bar"><div class="job-bar-fill" style="width:${j.progress || 0}%"></div></div>
      <div class="job-msg">${j.progress || 0}% &bull; ${j.message || ''}</div>
      ${videoHtml}
      ${retryHtml}
    `;
    const rbtn = card.querySelector('[data-retry]');
    if (rbtn && j._retrySpec) {
      rbtn.addEventListener('click', () => {
        const { endpoint, payload, title } = j._retrySpec;
        submitAndPoll(endpoint, payload, title);
      });
    }
    host.appendChild(card);
  }
}

async function submitAndPoll(endpoint, payload, title) {
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.job_id) throw new Error(data.message || `Submit failed (${res.status})`);
    const rec = { ...data, title, createdAt: Date.now(), _retrySpec: { endpoint, payload, title } };
    jobs.set(data.job_id, rec);
    renderJobs();
    showToast(`Queued: ${title}`);

    while (true) {
      await new Promise((r) => setTimeout(r, 600));
      const jr = await fetch(`../api/jobs/${encodeURIComponent(data.job_id)}`);
      if (!jr.ok) continue;
      const jd = await jr.json();
      jobs.set(data.job_id, { ...rec, ...jd });
      renderJobs();
      if (jd.status === 'done') {
        showToast(`Done: ${title}!`);
        await loadAssets();
        break;
      }
      if (jd.status === 'error') {
        showToast(`Failed: ${jd.error || 'Unknown error'}`);
        break;
      }
    }
  } catch (err) {
    showToast(`Error: ${err.message}`);
  }
}

function switchMode(mode) {
  activeMode = mode;
  document.querySelectorAll('.mode-tab').forEach((t) => t.classList.toggle('active', t.dataset.mode === mode));
  document.getElementById('pane-talking').classList.toggle('hidden', mode !== 'talking');
  document.getElementById('pane-i2v').classList.toggle('hidden', mode !== 'i2v');
  document.getElementById('pane-story').classList.toggle('hidden', mode !== 'story');
}

document.querySelectorAll('.mode-tab').forEach((t) => t.addEventListener('click', () => switchMode(t.dataset.mode)));
document.querySelectorAll('.filter-tab').forEach((t) => t.addEventListener('click', async () => {
  document.querySelectorAll('.filter-tab').forEach((b) => b.classList.remove('active'));
  t.classList.add('active');
  filterKind = t.dataset.filter || '';
  await loadAssets();
}));
document.getElementById('btn-refresh-assets').addEventListener('click', loadAssets);
document.getElementById('btn-clear-story-imgs').addEventListener('click', () => { sel.storyImgs = []; renderSlots(); });
document.querySelectorAll('#i2v-motion-chips .motion-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#i2v-motion-chips .motion-chip').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    sel.i2vMotion = btn.dataset.motion;
  });
});

document.getElementById('asset-upload-input').addEventListener('change', async (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  const maxBytes = 100 * 1024 * 1024;
  let uploaded = 0;
  for (const f of files) {
    if (!f.type || (!f.type.startsWith('image/') && !f.type.startsWith('audio/') && !f.type.startsWith('video/'))) {
      showToast(`Skipped unsupported file: ${f.name}`);
      continue;
    }
    if (f.size > maxBytes) {
      showToast(`Skipped ${f.name}: exceeds 100 MB limit.`);
      continue;
    }
    const kind = f.type.startsWith('image/') ? 'image' : f.type.startsWith('audio/') ? 'audio' : 'video';
    await saveAssetToStore({ blob: f, name: f.name, kind, sourceModule: 'upload' });
    uploaded++;
  }
  if (uploaded) {
    showToast(`Uploaded ${uploaded} file(s) to Asset Store!`);
    await loadAssets();
  }
});

document.getElementById('btn-gen-talking').addEventListener('click', () => {
  if (!sel.talkImg || !sel.talkAud) { showToast('Pick both a Portrait Image and a Voice Audio!'); return; }
  submitAndPoll('../api/jobs/ai-video/talking-photo', {
    image_asset_id: sel.talkImg.id,
    audio_asset_id: sel.talkAud.id,
    aspect: document.getElementById('talk-aspect').value,
    expression_scale: Number(document.getElementById('talk-expr').value),
    head_motion: Number(document.getElementById('talk-head').value),
  }, 'Talking Photo Lip-Sync');
});

document.getElementById('btn-gen-i2v').addEventListener('click', () => {
  if (!sel.i2vStart) { showToast('Pick a Start Image!'); return; }
  submitAndPoll('../api/jobs/ai-video/image-to-video', {
    start_image_asset_id: sel.i2vStart.id,
    end_image_asset_id: sel.i2vEnd?.id || '',
    audio_asset_id: sel.i2vAud?.id || '',
    prompt: document.getElementById('i2v-prompt').value,
    camera_motion: sel.i2vMotion,
    aspect: document.getElementById('i2v-aspect').value,
    duration_sec: Number(document.getElementById('i2v-dur').value || 5),
  }, `I2V ${sel.i2vMotion}`);
});

document.getElementById('btn-gen-story').addEventListener('click', () => {
  if (!sel.storyImgs.length || !sel.storyAud) { showToast('Pick at least 1 Image and 1 Audio track!'); return; }
  submitAndPoll('../api/jobs/ai-video/auto-story', {
    image_asset_ids: sel.storyImgs.map((a) => a.id),
    audio_asset_id: sel.storyAud.id,
    mode: document.getElementById('story-mode').value,
    transition: document.getElementById('story-transition').value,
    aspect: document.getElementById('story-aspect').value,
    script_text: document.getElementById('story-script').value,
    caption_style: document.getElementById('story-cap-style').value,
    burn_captions: Boolean(document.getElementById('chk-story-burn').checked),
  }, `Auto Story (${sel.storyImgs.length} scenes)`);
});

async function loadDemoShowcase(forceSeed = false) {
  try {
    const url = forceSeed ? '../api/demo/seed-showcase' : '../api/demo/showcase';
    const res = await fetch(url, forceSeed ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ force: false }) } : undefined);
    if (!res.ok) return;
    const data = await res.json();
    if (Array.isArray(data.assets) && data.assets.length) {
      assets = data.assets;
      renderAssetList();
    }
    if (data.job && data.job.job_id) {
      jobs.set(data.job.job_id, {
        ...data.job,
        title: data.job.meta?.title || 'Flagship AI Story Reel (Demo)',
        createdAt: Date.now(),
      });
      renderJobs();
    }
    const dm = data.demo || {};
    if (!sel.talkImg && dm.portrait_id) {
      sel.talkImg = assets.find((a) => a.id === dm.portrait_id) || null;
      sel.i2vStart = sel.talkImg;
    }
    if (!sel.storyImgs.length && Array.isArray(dm.story_image_ids)) {
      sel.storyImgs = dm.story_image_ids.map((id) => assets.find((a) => a.id === id)).filter(Boolean);
    }
    if (!sel.talkAud && dm.voice_id) {
      sel.talkAud = assets.find((a) => a.id === dm.voice_id) || null;
    }
    if (!sel.storyAud && (dm.bgm_id || dm.voice_id)) {
      sel.storyAud = assets.find((a) => a.id === (dm.bgm_id || dm.voice_id)) || null;
      sel.i2vAud = sel.storyAud;
    }
    renderSlots();
    if (forceSeed) showToast('Demo Showcase loaded — click "Timeline Editor →" on the right!');
  } catch (err) {
    if (forceSeed) showToast(`Demo load failed: ${err.message}`);
  }
}

document.getElementById('btn-load-aiv-demo')?.addEventListener('click', () => loadDemoShowcase(true));
document.getElementById('provider-status-pill')?.addEventListener('click', () => {
  document.getElementById('env-guide-modal')?.classList.remove('hidden');
});
document.getElementById('btn-close-env-guide')?.addEventListener('click', () => {
  document.getElementById('env-guide-modal')?.classList.add('hidden');
});

// Boot
async function boot() {
  initI18n();
  onAssetStoreChange(() => loadAssets());

  fetch('../api/health')
    .then((r) => (r.ok ? r.json() : null))
    .then((h) => {
      if (!h) return;
      const vg = h.video_gen_providers;
      const cloud = vg?.configured_cloud?.length ? vg.configured_cloud.join(', ') : 'Local OpenCV + FFmpeg';
      document.getElementById('provider-status-pill').textContent = `Engine: ${cloud}`;
      const det = document.getElementById('env-status-detail');
      if (det) {
        det.textContent = vg?.configured_cloud?.length
          ? `Active Cloud Providers: ${vg.configured_cloud.join(', ')}`
          : 'Active Mode: Local OpenCV + Pillow + FFmpeg Engine (No API keys set in .env)';
      }
    })
    .catch(() => {});

  // Deep-link auto-selection from Photo Studio / Voice Studio
  const params = new URLSearchParams(window.location.search);
  const modeParam = params.get('mode');
  if (modeParam && ['talking', 'i2v', 'story'].includes(modeParam)) switchMode(modeParam);
  const imgId = params.get('image');
  const audId = params.get('audio');
  if (imgId) {
    const a = await getStoreAsset(imgId);
    if (a) { sel.talkImg = a; sel.i2vStart = a; sel.storyImgs = [a]; }
  }
  if (audId) {
    const a = await getStoreAsset(audId);
    if (a) { sel.talkAud = a; sel.i2vAud = a; sel.storyAud = a; }
  }

  // Always load showcase demo so library + job queue + default slots are never empty
  await loadDemoShowcase(false);
  if (!assets.length) await loadAssets();
  renderSlots();
  renderJobs();
}

boot();
