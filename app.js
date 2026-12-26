'use strict';
/*
 * Bangla Voice Clone Ready Maker
 * One mixed engine. Original implementation.
 * Inspiration (rules only, no copied code):
 *  - BanglaBox: Bangladeshi Bangla needs a clean short reference.
 *  - Maya: emotion tags map to exaggeration / temperature.
 *  - OmniVoice: chunk, duration and silence handling.
 *  - IndicF5: reference preprocessing, RMS normalising, smooth edges.
 * Everything runs in the browser. The voice file never leaves the device.
 */

const TARGET_SAMPLE_RATE = 24000;
const MIN_SECONDS = 3;
const MAX_SECONDS = 10;

const EMOTIONS = {
  normal:  { exaggeration: 0.50, temperature: 0.70 },
  happy:   { exaggeration: 0.75, temperature: 0.85 },
  sad:     { exaggeration: 0.35, temperature: 0.55 },
  whisper: { exaggeration: 0.25, temperature: 0.45 },
  laugh:   { exaggeration: 0.90, temperature: 0.95 },
  angry:   { exaggeration: 0.85, temperature: 0.80 },
  calm:    { exaggeration: 0.40, temperature: 0.60 }
};

/* ---------- emotion tags (Maya-inspired rule) ---------- */
// Known tags set the emotion, the last known tag wins, unknown tags are
// removed so they are never spoken as words.
function parseEmotionTags(text) {
  const input = String(text == null ? '' : text);
  let emotion = 'normal';
  const cleanText = input.replace(/<\s*([a-zA-Z_-]+)\s*>/g, (whole, name) => {
    const key = name.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(EMOTIONS, key)) emotion = key;
    return ' ';
  }).replace(/\s+/g, ' ').trim();
  const preset = EMOTIONS[emotion];
  return {
    cleanText,
    emotion,
    exaggeration: preset.exaggeration,
    temperature: preset.temperature
  };
}

/* ---------- basic audio maths ---------- */
function clamp01(v) { return Math.max(0, Math.min(1, v)); }

function frameRmsList(samples, sampleRate, frameSeconds) {
  const frame = Math.max(1, Math.round(sampleRate * (frameSeconds || 0.02)));
  const out = [];
  for (let start = 0; start < samples.length; start += frame) {
    const end = Math.min(samples.length, start + frame);
    let sum = 0;
    for (let i = start; i < end; i++) sum += samples[i] * samples[i];
    out.push(Math.sqrt(sum / Math.max(1, end - start)));
  }
  return out;
}

function analyzeSamples(samples, sampleRate) {
  const n = samples.length;
  const duration = sampleRate > 0 ? n / sampleRate : 0;
  let sum = 0, peak = 0, clipped = 0;
  for (let i = 0; i < n; i++) {
    const v = samples[i];
    sum += v * v;
    const a = Math.abs(v);
    if (a > peak) peak = a;
    if (a >= 0.999) clipped++;
  }
  const rms = n ? Math.sqrt(sum / n) : 0;
  const frames = frameRmsList(samples, sampleRate, 0.02);
  const sorted = frames.slice().sort((a, b) => a - b);
  // Noise floor: quietest 10% of frames. Speech level: loudest 25%.
  const noiseFloor = sorted.length ? sorted[Math.floor(sorted.length * 0.10)] : 0;
  const speechLevel = sorted.length ? sorted[Math.floor(sorted.length * 0.75)] : 0;
  const silenceThreshold = Math.max(0.008, Math.min(noiseFloor * 2.5, speechLevel * 0.35), speechLevel * 0.08);
  let silentFrames = 0;
  for (const f of frames) if (f < silenceThreshold) silentFrames++;
  const silenceRatio = frames.length ? silentFrames / frames.length : 1;
  const snrDb = noiseFloor > 0 && speechLevel > 0
    ? 20 * Math.log10(speechLevel / noiseFloor)
    : (speechLevel > 0 ? 60 : 0);
  return {
    duration,
    rms,
    peak,
    clippingRatio: n ? clipped / n : 0,
    silenceRatio,
    speechRatio: 1 - silenceRatio,
    noiseFloor,
    speechLevel,
    snrDb
  };
}

/* ---------- window scoring (BanglaBox + OmniVoice rules) ---------- */
// A good clone reference: 3-10s, mostly speech, loud enough, not clipped,
// low noise. Longer clean speech is better, up to 10 seconds.
function scoreWindow(stats) {
  if (!stats || stats.duration <= 0) return 0;
  let score = 100;
  if (stats.duration < MIN_SECONDS) score -= (MIN_SECONDS - stats.duration) * 18;
  if (stats.duration > MAX_SECONDS) score -= (stats.duration - MAX_SECONDS) * 6;
  score -= stats.silenceRatio * 45;
  score -= Math.min(40, stats.clippingRatio * 400);
  if (stats.rms < 0.02) score -= 30;
  else if (stats.rms < 0.05) score -= 14;
  else if (stats.rms > 0.45) score -= 10;
  // SNR is only measurable when the clip has quiet moments. Continuous
  // speech with almost no silence gives no noise floor to judge.
  if (stats.silenceRatio >= 0.05) {
    if (stats.snrDb < 12) score -= 22;
    else if (stats.snrDb < 20) score -= 10;
  }
  // Small bonus for more usable speech, capped at 10s.
  score += Math.min(stats.duration, MAX_SECONDS) * 0.8;
  return Math.max(0, Math.min(100, Math.round(score)));
}

function chooseBestWindow(samples, sampleRate) {
  const totalSeconds = samples.length / sampleRate;
  if (totalSeconds <= MAX_SECONDS) {
    const stats = analyzeSamples(samples, sampleRate);
    return { start: 0, end: samples.length, startSeconds: 0, endSeconds: totalSeconds, stats, score: scoreWindow(stats) };
  }
  const lengths = [10, 9, 8, 7, 6, 5, 4, 3];
  const stepSeconds = 0.5;
  let best = null;
  for (const len of lengths) {
    const winLen = Math.round(len * sampleRate);
    const step = Math.round(stepSeconds * sampleRate);
    for (let start = 0; start + winLen <= samples.length; start += step) {
      const slice = samples.subarray ? samples.subarray(start, start + winLen) : samples.slice(start, start + winLen);
      const stats = analyzeSamples(slice, sampleRate);
      const score = scoreWindow(stats);
      if (!best || score > best.score) {
        best = { start, end: start + winLen, startSeconds: start / sampleRate, endSeconds: (start + winLen) / sampleRate, stats, score };
      }
    }
    // A near-perfect long window is enough; stop searching shorter ones.
    if (best && best.score >= 96) break;
  }
  return best;
}

/* ---------- silence compression (OmniVoice-inspired rule) ---------- */
// Long pauses inside the reference waste clone time. Compress any silence
// run longer than maxSilenceSeconds down to that length. Speech is untouched.
function removeLongSilence(samples, sampleRate, maxSilenceSeconds) {
  const maxSilence = maxSilenceSeconds == null ? 0.35 : maxSilenceSeconds;
  const frame = Math.max(1, Math.round(sampleRate * 0.02));
  const frames = frameRmsList(samples, sampleRate, 0.02);
  const sorted = frames.slice().sort((a, b) => a - b);
  const noiseFloor = sorted.length ? sorted[Math.floor(sorted.length * 0.10)] : 0;
  const speechLevel = sorted.length ? sorted[Math.floor(sorted.length * 0.75)] : 0;
  const threshold = Math.max(0.008, Math.min(noiseFloor * 2.5, speechLevel * 0.35), speechLevel * 0.08);
  const maxSilentFrames = Math.max(1, Math.round(maxSilence / 0.02));
  const keep = new Array(frames.length).fill(true);
  let runStart = -1;
  for (let i = 0; i <= frames.length; i++) {
    const silent = i < frames.length && frames[i] < threshold;
    if (silent && runStart < 0) runStart = i;
    if (!silent && runStart >= 0) {
      const runLength = i - runStart;
      if (runLength > maxSilentFrames) {
        // Keep a little silence at both edges of the pause, drop the middle.
        const keepHead = Math.ceil(maxSilentFrames / 2);
        const keepTail = maxSilentFrames - keepHead;
        for (let j = runStart + keepHead; j < i - keepTail; j++) keep[j] = false;
      }
      runStart = -1;
    }
  }
  const out = [];
  for (let f = 0; f < frames.length; f++) {
    if (!keep[f]) continue;
    const start = f * frame;
    const end = Math.min(samples.length, start + frame);
    for (let i = start; i < end; i++) out.push(samples[i]);
  }
  return Float32Array.from(out);
}

/* ---------- loudness + edges (IndicF5-inspired rule) ---------- */
function normalizeAndFade(samples, sampleRate, targetPeak) {
  const out = Float32Array.from(samples);
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  const target = targetPeak == null ? 0.89 : targetPeak;
  if (peak > 0) {
    const gain = target / peak;
    for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, Math.min(1, out[i] * gain));
  }
  const fade = Math.min(Math.round(sampleRate * 0.03), Math.floor(out.length / 2));
  for (let i = 0; i < fade; i++) {
    const g = i / fade;
    out[i] *= g;
    out[out.length - 1 - i] *= g;
  }
  return out;
}

function resampleLinear(samples, fromRate, toRate) {
  if (fromRate === toRate) return Float32Array.from(samples);
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.round(samples.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const lo = Math.floor(pos);
    const hi = Math.min(samples.length - 1, lo + 1);
    const frac = pos - lo;
    out[i] = samples[lo] * (1 - frac) + samples[hi] * frac;
  }
  return out;
}

/* ---------- WAV writer ---------- */
function encodeWav(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeText = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeText(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);            // PCM
  view.setUint16(22, 1, true);            // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, Math.round(v * 32767), true);
  }
  return new Uint8Array(buffer);
}

/* ---------- stored ZIP writer (no dependencies) ---------- */
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function createStoredZip(files) {
  const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  const nameBytes = (name) => encoder ? encoder.encode(name) : Uint8Array.from(name, (c) => c.charCodeAt(0) & 0xFF);
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const file of files) {
    const name = nameBytes(file.name);
    const data = file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true);      // stored, no compression
    local.setUint16(10, 0, true);
    local.setUint16(12, 0x21, true);   // 1980-01-01
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    chunks.push(new Uint8Array(local.buffer), name, data);

    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true);
    cen.setUint16(12, 0, true);
    cen.setUint16(14, 0x21, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, data.length, true);
    cen.setUint32(24, data.length, true);
    cen.setUint16(28, name.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const centralSize = central.reduce((sum, c) => sum + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const all = chunks.concat(central, [new Uint8Array(end.buffer)]);
  const total = all.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const chunk of all) { out.set(chunk, pos); pos += chunk.length; }
  return out;
}

/* ---------- one mixed pipeline ---------- */
function processVoice(samples, sampleRate, emotionText) {
  const original = analyzeSamples(samples, sampleRate);
  const best = chooseBestWindow(samples, sampleRate);
  let clip = samples.slice(best.start, best.end);
  clip = removeLongSilence(clip, sampleRate, 0.35);
  const maxLen = MAX_SECONDS * sampleRate;
  if (clip.length > maxLen) clip = clip.slice(0, maxLen);
  clip = normalizeAndFade(clip, sampleRate, 0.89);
  const ready = resampleLinear(clip, sampleRate, TARGET_SAMPLE_RATE);
  const readyStats = analyzeSamples(ready, TARGET_SAMPLE_RATE);
  const score = scoreWindow(readyStats);
  const emotion = parseEmotionTags(emotionText || '');
  const reasons = [];
  if (readyStats.duration < MIN_SECONDS) reasons.push('Voice 3 second er kom. Aro lomba clean voice dao.');
  else if (readyStats.duration >= 8) reasons.push('Lomba clean voice paise. Clone bhalo hobe.');
  else reasons.push('Voice er lomba thik ase.');
  if (original.clippingRatio > 0.005) reasons.push('Ager voice fete gesilo. Clean ongsho nise.');
  if (original.silenceRatio > 0.35) reasons.push('Chup ongsho beshi chilo. Lombha chup kete dise.');
  if (original.snrDb < 12) reasons.push('Noise beshi. Shanto jaygay abar record korle aro bhalo hobe.');
  else reasons.push('Noise kom ase.');
  if (original.rms < 0.02) reasons.push('Voice aste chilo. Sound bariye dise.');
  reasons.push('Sound soman kore dise, age-pore smooth kore dise.');
  const report = {
    tool: 'Bangla Voice Clone Ready Maker',
    engine: 'one mixed engine (BanglaBox + Maya + OmniVoice + IndicF5 rules)',
    score,
    emotion: emotion.emotion,
    exaggeration: emotion.exaggeration,
    temperature: emotion.temperature,
    cleanText: emotion.cleanText,
    original: roundStats(original),
    chosenWindow: {
      startSeconds: round2(best.startSeconds),
      endSeconds: round2(best.endSeconds)
    },
    ready: Object.assign(roundStats(readyStats), {
      sampleRate: TARGET_SAMPLE_RATE,
      channels: 1,
      format: 'WAV 16-bit PCM'
    }),
    reasons
  };
  return { ready, sampleRate: TARGET_SAMPLE_RATE, score, report, reasons };
}

function round2(v) { return Math.round(v * 100) / 100; }
function roundStats(s) {
  return {
    durationSeconds: round2(s.duration),
    rms: round2(s.rms * 1000) / 1000,
    peak: round2(s.peak),
    clippingPercent: round2(s.clippingRatio * 100),
    silencePercent: round2(s.silenceRatio * 100),
    speechPercent: round2(s.speechRatio * 100),
    snrDb: round2(s.snrDb)
  };
}

function buildZipPackage(result) {
  const encoder = new TextEncoder();
  const wav = encodeWav(result.ready, result.sampleRate);
  const reportJson = encoder.encode(JSON.stringify(result.report, null, 2));
  const readme = encoder.encode([
    'Bangla Voice Clone Ready Maker',
    '',
    'ready.wav  = clone bananor ready voice file (mono, 24kHz)',
    'report.json = score, emotion, sound er khobor',
    '',
    'Score: ' + result.score + '/100',
    'Emotion: ' + result.report.emotion,
    'Exaggeration: ' + result.report.exaggeration,
    'Temperature: ' + result.report.temperature,
    '',
    'Ai file ta voice clone model e reference hisebe dao.',
    'Voice file browser er baire jay nai.'
  ].join('\n'));
  return createStoredZip([
    { name: 'ready.wav', data: wav },
    { name: 'report.json', data: reportJson },
    { name: 'README.txt', data: readme }
  ]);
}

/* ---------- browser UI ---------- */
if (typeof document !== 'undefined') {
  const $ = (id) => document.getElementById(id);
  let lastResult = null;
  let selectedEmotion = 'normal';

  document.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('.chip').forEach((c) => c.classList.remove('on'));
      chip.classList.add('on');
      selectedEmotion = chip.dataset.emotion;
    });
  });

  $('file').addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    $('status').textContent = 'Voice check kortase...';
    $('download').disabled = true;
    try {
      const arrayBuffer = await file.arrayBuffer();
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const audio = await ctx.decodeAudioData(arrayBuffer);
      // Mix every channel down to mono.
      const mono = new Float32Array(audio.length);
      for (let ch = 0; ch < audio.numberOfChannels; ch++) {
        const data = audio.getChannelData(ch);
        for (let i = 0; i < audio.length; i++) mono[i] += data[i] / audio.numberOfChannels;
      }
      const tagText = $('tagText').value.trim();
      const emotionInput = tagText || ('<' + selectedEmotion + '>');
      lastResult = processVoice(mono, audio.sampleRate, emotionInput);
      showResult(lastResult);
      const wav = encodeWav(lastResult.ready, lastResult.sampleRate);
      $('player').src = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
      $('playerWrap').hidden = false;
      $('download').disabled = false;
      $('status').textContent = 'Ready hoise. Shune dekho, tarpor download koro.';
      if (ctx.close) ctx.close();
    } catch (err) {
      lastResult = null;
      $('status').textContent = 'Ai file ta pora gelo na. Wav ba mp3 voice dao.';
    }
  });

  function showResult(result) {
    $('score').textContent = result.score;
    $('scoreBox').hidden = false;
    const r = result.report;
    $('stats').innerHTML = [
      ['Lomba', r.ready.durationSeconds + ' sec'],
      ['Speech', r.ready.speechPercent + '%'],
      ['Noise', r.snrDbText || (r.ready.snrDb + ' dB')],
      ['Emotion', r.emotion]
    ].map(([k, v]) => '<div class="stat"><span>' + k + '</span><strong>' + v + '</strong></div>').join('');
    $('reasons').innerHTML = result.reasons.map((t) => '<li>' + t + '</li>').join('');
  }

  $('download').addEventListener('click', () => {
    if (!lastResult) return;
    const zip = buildZipPackage(lastResult);
    const url = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'bangla-voice-clone-ready.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    EMOTIONS,
    TARGET_SAMPLE_RATE,
    parseEmotionTags,
    analyzeSamples,
    scoreWindow,
    chooseBestWindow,
    removeLongSilence,
    normalizeAndFade,
    resampleLinear,
    encodeWav,
    crc32,
    createStoredZip,
    processVoice,
    buildZipPackage
  };
}
