// app.js
// Wires the page together:
//   stroke + sidebar options -> run the models frame by frame -> measure the stroke -> dashboard.
// Before a video is analysed, the dashboard shows example results from a computer-generated stroke.

import { compareToPros, buildFeedback, exportMotion, pickPro } from './analysis.js';
import { STROKES } from './strokes.js';
import { createComparison } from './compare.js';
import { processVideo, loadVideoFile, workSize, isPhone } from './pipeline.js';
import { renderSummary, renderPhases, renderHistory, renderFlow } from './dashboard.js';
import { createViewer } from './viewer.js';
import { makeServe, makeForehand, FPS } from './synthetic.js';

const $ = (id) => document.getElementById(id);
const video = $('video');
const work = document.createElement('canvas');

let refs = null;        // professional reference numbers (data/pros.json)
let lastResult = null;  // the latest real analysis
let shown = null;       // whichever result is on screen (example or real)
let shownMotion = null; // that result's movement, for the stick-figure comparison
const isPreview = Boolean(window.__PREVIEW);
let videoLoaded = false; // a real clip is in the player (so switching stroke keeps it)

// Which stroke is being analysed: 'serve' or 'forehand'. Remembered in this browser.
let stroke = 'serve';
try { stroke = STROKES[localStorage.getItem('stroke')] ? localStorage.getItem('stroke') : 'serve'; } catch { /* ignore */ }
const SK = () => STROKES[stroke];

const viewer = createViewer({
  video, canvas: $('overlay'), range: $('scrub'), markers: $('ticks'), keyJump: $('keyJump'), time: $('time'),
  play: $('play'), back: $('back'), fwd: $('fwd'), speed: $('speed'),
  showPose: $('showPose'), showBall: $('showBall'), showRacket: $('showRacket'), trimShade: $('trimShade'),
});

// ---------- breakdown detail level ----------
const DETAIL_HELP = {
  1: 'Simple: a plain-words verdict for each part of the stroke.',
  2: 'Intermediate: the main measurements, each against the pro range.',
  3: 'Pro depth: every measurement, each reference pro\'s value, scores and key-moment timings.',
};
let detail = 2;
try { detail = Number(localStorage.getItem('detailLevel')) || 2; } catch { /* ignore */ }
function setDetail(d) {
  detail = d;
  try { localStorage.setItem('detailLevel', String(d)); } catch { /* ignore */ }
  document.querySelectorAll('#detailSeg button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.detail) === d)));
  $('detailHelp').textContent = DETAIL_HELP[d];
  drawPhases();
}
function drawPhases() {
  if (!shown) return;
  renderPhases($('phases'), shown.comparison, heightCm(), detail, shown);
  renderFlow($('flow'), $('flowPill'), shown, shown.comparison, heightCm(), detail);
}
document.querySelectorAll('#detailSeg button').forEach((b) => b.addEventListener('click', () => setDetail(Number(b.dataset.detail))));

// ---------- you vs pro ----------
const comparison = createComparison($('compareCanvas'));
viewer.onFrame((t) => { if (!$('comparePanel').classList.contains('hidden')) comparison.draw(t); });
document.querySelectorAll('#comparePanel .seg button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('#comparePanel .seg button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  comparison.setMode(b.dataset.mode);
}));
const motionCache = {};
async function loadMotion(path) {
  if (window.__PRO_MOTIONS && window.__PRO_MOTIONS[path]) return window.__PRO_MOTIONS[path];
  if (!motionCache[path]) motionCache[path] = fetch(path).then((r) => r.json());
  return motionCache[path];
}
async function showComparison(r, motion) {
  const choice = pickPro(refs, { stroke: r.stroke || 'serve', stance: r.stance, view: r.view || 'side', hand: r.hand, heightCm: heightCm() });
  if (!choice || !motion || !motion.frames.length) { $('comparePanel').classList.add('hidden'); return; }
  const proMotion = typeof choice.pro.motion === 'object' ? choice.pro.motion : await loadMotion(choice.pro.motion);
  comparison.set(motion, proMotion, choice.pro.id);
  $('compareTitle').textContent = `You vs ${choice.pro.id}`;
  const p = choice.pro;
  $('compareNotes').innerHTML = `
    <h3>${p.id}</h3>
    <p>${(STROKES[p.stroke || 'serve'].stances[p.stance] || p.stance).split(' (')[0]} stance · ${p.hand}-handed${p.heightCm ? ` · ${p.heightCm} cm` : ''} · filmed ${p.view}-on</p>
    <p class="why">Picked because: ${choice.notes.join(' · ')}.</p>
    <ul>
      <li>Both figures are scaled to the same height, so you compare shape and timing, not size.</li>
      <li>They are lined up on the ${STROKES[r.stroke || 'serve'].alignWords} moments, so a slower ${STROKES[r.stroke || 'serve'].noun} still matches up.</li>
      <li>Hitting arm is shown in orange. Use the timeline or Play above to move both together.</li>
    </ul>`;
  $('comparePanel').classList.remove('hidden');
}

// ---------- trimming ----------
let trim = null; // { start, end } in seconds, or null for the whole clip
function setTrim(next) {
  trim = next;
  viewer.setTrim(trim);
  const a = trim ? trim.start : 0, b = trim ? trim.end : (video.duration || 0);
  $('trimInfo').textContent = trim ? `Analysing ${a.toFixed(2)} s to ${b.toFixed(2)} s (${(b - a).toFixed(2)} s)` : `Whole clip (${b.toFixed(2)} s)`;
}
$('trimStart').addEventListener('click', () => {
  const end = trim ? trim.end : video.duration;
  const t = viewer.now();
  if (t >= end - 0.2) return setStatus('The start must be at least 0.2 s before the end.');
  setTrim({ start: t, end });
});
$('trimEnd').addEventListener('click', () => {
  const start = trim ? trim.start : 0;
  const t = viewer.now();
  if (t <= start + 0.2) return setStatus('The end must be at least 0.2 s after the start.');
  setTrim({ start, end: t });
});
$('trimClear').addEventListener('click', () => setTrim(null));

// ---------- sidebar set-up for the chosen stroke ----------
function buildStrokeOptions() {
  const k = SK();
  $('issues').innerHTML = '';
  for (const [key, issue] of Object.entries(k.issues)) {
    const label = document.createElement('label');
    label.className = 'issue';
    label.innerHTML = `<input type="checkbox" id="issue-${key}" value="${key}"><span>${issue.label}</span>`;
    $('issues').appendChild(label);
  }
  $('stance').innerHTML = '<option value="auto">Detect automatically</option>' +
    Object.entries(k.stances).map(([v, label]) => `<option value="${v}">${label}</option>`).join('');
  const verb = `Analyse ${k.noun}`;
  $('analyse').textContent = verb;
  $('analyse2').textContent = verb;
  $('aboutTitle').textContent = `About this ${k.noun}`;
  $('trimTitle').textContent = `Trim to the ${k.noun}`;
  $('dropSub').textContent = k.dropSub;
  if (!videoLoaded) {
    $('fileName').textContent = `Choose a ${k.noun} video`;
    $('banner').innerHTML = `<b>Example results</b> from a computer-generated ${k.noun}. Upload your own video on the left to replace them.`;
  }
  $('tipsText').textContent = k.tips;
  $('flowHelp').textContent = `${k.flowHelp} Follows the breakdown detail setting above.`;
  document.querySelectorAll('#strokeSeg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.stroke === stroke)));
}
document.querySelectorAll('#strokeSeg button').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.stroke === stroke) return;
  stroke = b.dataset.stroke;
  try { localStorage.setItem('stroke', stroke); } catch { /* ignore */ }
  buildStrokeOptions();
  lastResult = null;
  showExample();
  const h = loadHistory();
  if (h.length) renderHistory($('history'), h);
  if (videoLoaded) {
    $('banner').classList.remove('hidden');
    $('banner').innerHTML = `<b>Switched to ${SK().noun}.</b> Your clip is still loaded. Press Analyse ${SK().noun} to measure it as a ${SK().noun}. The results below are an example.`;
  }
}));
// Player height: optional, remembered in this browser, used to show real distances.
const heightCm = () => {
  const v = Number($('heightCm').value);
  return v >= 100 && v <= 230 ? v : null;
};
try { $('heightCm').value = localStorage.getItem('playerHeightCm') || ''; } catch { /* ignore */ }
$('heightCm').addEventListener('input', () => {
  try { localStorage.setItem('playerHeightCm', $('heightCm').value); } catch { /* ignore */ }
  if (shown) {
    shown.playerHeightCm = heightCm();
    drawPhases();
    showComparison(shown, shownMotion);
  }
  setRefNote();
});

const ticked = () => [...document.querySelectorAll('#issues input:checked')].map((i) => i.value);

// ---------- example dashboard (shown until a real video is analysed) ----------
function showExample() {
  // Shift the stick figure so it sits in the middle of a smaller drawing area.
  const serve = stroke === 'serve';
  const move = (p) => p && { ...p, x: p.x - (serve ? 250 : 220), y: p.y - 300 };
  const frames = (serve ? makeServe() : makeForehand()).map((f) => ({ ...f, pose: f.pose.map(move), ball: move(f.ball), racket: move(f.racket) }));
  const r = SK().analyse(frames, {});
  // Nudge a few numbers so the example shows a typical club player rather than a perfect stroke.
  Object.assign(r.metrics, serve
    ? { kneeFlex: 41, contactHeight: 1.41, tossPlacement: 0.58, armExtension: 157, landing: 0.33 }
    : { contactFront: 0.12, takeBack: 0.3, lowToHigh: 0.45, swingSpeed: 5.2, headStill: 0.09 });
  r.comparison = compareToPros(r, refs, SK().metrics);
  r.feedback = buildFeedback(r.comparison, [serve ? 'net' : 'late'], SK().issues);
  shown = r;
  shownMotion = exportMotion(frames, r);
  showComparison(r, shownMotion);
  renderSummary($('summary'), r);
  drawPhases();
  const weeks = [52, 57, 55, 63, r.comparison.overall];
  renderHistory($('history'), weeks.map((overall, i) => ({ overall, date: Date.now() - (weeks.length - 1 - i) * 7 * 864e5 })));
  if (!videoLoaded) viewer.set({ mode: 'example', frames, keyFrames: r.keyFrames, keyLabels: SK().keyLabels, width: 560, height: 640, duration: frames[frames.length - 1].t, step: 1 / FPS });
  setRefNote();
}

function setRefNote() {
  const placeholders = refs.pros.filter((p) => p.source === 'placeholder' && (p.stroke || 'serve') === stroke).map((p) => p.id);
  $('refNote').textContent = (heightCm() ? `Distances use a player height of ${heightCm()} cm.` : 'H = player height (1.00 H is full height). Enter a height on the left to see cm and metres.') + ' Scoring score-0.1.' +
    (placeholders.length ? ` ${placeholders.join(' and ')} ${placeholders.length > 1 ? 'are placeholder estimates' : 'is a placeholder estimate'} until real pro footage is processed.` : '');
}

// ---------- choosing a video ----------
$('file').addEventListener('change', () => {
  const file = $('file').files[0];
  if (!file) return;
  // Clear the chooser, so picking the same file again still counts as a new choice.
  $('file').value = '';
  $('analyse').disabled = true; // until the new video has opened
  $('fileName').textContent = file.name;
  setStatus('Opening the video…');
  loadVideoFile(video, file, {
    onError: setStatus,
    onReady: () => {
      // Work at up to 1280 px on the long side: enough detail, but not too slow.
      const s = Math.min(1, workSize() / Math.max(video.videoWidth, video.videoHeight));
      work.width = Math.round(video.videoWidth * s);
      work.height = Math.round(video.videoHeight * s);
      videoLoaded = true;
      viewer.set({ mode: 'live', width: work.width, height: work.height, duration: video.duration, step: 1 / Number($('rate').value), keyLabels: SK().keyLabels });
      $('banner').classList.remove('hidden');
      $('banner').innerHTML = `<b>Video loaded.</b> Trim it to the ${SK().noun} under the video, check the options, then press Analyse ${SK().noun}.`;
      $('trimTools').classList.remove('hidden');
      $('comparePanel').classList.add('hidden');
      setTrim(null);
      viewer.seek(0);
      $('analyse').disabled = false;
      setStatus(`${video.duration.toFixed(1)} s clip, ${video.videoWidth}×${video.videoHeight}.`);
      // On a phone the video panel is below the options, so bring it into view for trimming.
      if (isPhone()) document.querySelector('.video-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
  });
});

// ---------- running the analysis ----------
async function getDetectors() {
  if (isPreview) throw new Error('This is a layout preview. Open the live site to analyse your own video.');
  return import('./detectors.js');
}

$('analyse').addEventListener('click', async () => {
  $('analyse').disabled = true;
  $('file').disabled = true; // changing the video mid-analysis would mix two clips
  $('progressWrap').classList.remove('hidden');
  try {
    const det = await getDetectors();
    await det.loadModels(setStatus);
    const frames = await processVideo({
      video, work, det,
      start: trim ? trim.start : 0,
      end: trim ? trim.end : video.duration,
      rate: Number($('rate').value),
      stroke,
      onFrame: (f) => viewer.drawFrame(f),
      onProgress: (i, total) => {
        $('progressBar').style.width = `${(i / total) * 100}%`;
        setStatus(`Analysing frame ${i} of ${total}…`);
      },
    });
    const r = SK().analyse(frames, { hand: $('hand').value, stance: $('stance').value, timeScale: Number($('timeScale').value), heightCm: heightCm(), view: $('view').value });
    r.issues = ticked();
    r.comparison = compareToPros(r, refs, SK().metrics);
    r.feedback = buildFeedback(r.comparison, r.issues, SK().issues);
    r.date = new Date().toISOString();
    lastResult = shown = r;
    shownMotion = r.motion = exportMotion(frames, r);
    showComparison(r, shownMotion);
    renderSummary($('summary'), r);
    drawPhases();
    saveHistory(r);
    viewer.set({ mode: 'live', frames, keyFrames: r.keyFrames, keyLabels: SK().keyLabels, width: work.width, height: work.height, duration: video.duration, step: 1 / Number($('rate').value) });
    viewer.setTrim(trim);
    $('banner').classList.add('hidden');
    setStatus('Done. Click the markers under the video to check each key moment.');
    if (isPhone()) $('summary').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) {
    console.error(err);
    setStatus(err.message);
  } finally {
    $('analyse').disabled = false;
    $('file').disabled = false;
    $('progressWrap').classList.add('hidden');
  }
});

// ---------- download ----------
$('download').addEventListener('click', () => {
  if (!lastResult) return setStatus('Analyse a video first, then download its numbers.');
  const { comparison, feedback, ...core } = lastResult;
  const blob = new Blob([JSON.stringify({ ...core, overall: comparison.overall }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${lastResult.stroke || 'serve'}-analysis-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
});

// ---------- history (saved in this browser only, for now) ----------
// All strokes share one store; each entry records its stroke (older entries are serves).
function loadAllHistory() {
  try { return JSON.parse(localStorage.getItem('serveHistory') || '[]'); } catch { return []; }
}
function loadHistory() { return loadAllHistory().filter((e) => (e.stroke || 'serve') === stroke); }
function saveHistory(r) {
  let h = loadAllHistory();
  h.push({ date: r.date, stroke: r.stroke || 'serve', stance: r.stance, overall: r.comparison.overall, metrics: r.metrics });
  h = h.slice(-100);
  try { localStorage.setItem('serveHistory', JSON.stringify(h)); } catch { /* storage unavailable */ }
  renderHistory($('history'), loadHistory());
}

function setStatus(msg) { $('status').textContent = msg; $('status2').textContent = msg; }
// Show unexpected errors on the page, so problems on phones (where there's no console) are visible.
window.addEventListener('error', (e) => setStatus(`Error: ${e.message}`));
window.addEventListener('unhandledrejection', (e) => setStatus(`Error: ${e.reason && e.reason.message ? e.reason.message : e.reason}`));

// Phone-only copy of the Analyse button next to the trim controls, kept in step with the main one.
$('analyse2').addEventListener('click', () => $('analyse').click());
new MutationObserver(() => { $('analyse2').disabled = $('analyse').disabled; })
  .observe($('analyse'), { attributes: true, attributeFilter: ['disabled'] });

// ---------- start ----------
if (isPhone()) $('rate').value = '30'; // phones are slower; 30 frames/s keeps analysis to a reasonable time
(async () => {
  refs = window.__PROS || await fetch('data/pros.json').then((r) => r.json());
  buildStrokeOptions();
  showExample();
  setDetail(detail);
  const h = loadHistory();
  if (h.length) renderHistory($('history'), h);
  if (isPreview) setStatus('Layout preview with example data. Video analysis runs on the live site.');
})();
