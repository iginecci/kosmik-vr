// Rendu mesuré. Claude n'entend pas : chaque section passe par un rendu hors
// ligne (OfflineAudioContext, même moteur, mêmes notes que le direct) dont on
// tire des chiffres lisibles. C'est l'utilisateur qui juge à l'écoute.
//
// Rendu à 48 kHz, tête immobile au centre, face à −z. Quatre canaux : avant et
// après l'écrêteur doux, pour savoir s'il a dû travailler.

import { sections } from '../score';
import { MusicEngine, SAFETY_KNEE, type LayerState } from './engine';
import { MUSIC } from './sections';
import { polyphony, timeline } from './timeline';

export const SAMPLE_RATE = 48000;
/** Secondes rendues après la fin du tableau : extinctions, et début du suivant. */
export const TAIL = 8;

/** Seuils d'alerte du rapport. Repères, pas des lois : l'oreille décide. */
export const LIMITS = {
  /** Crête au-dessus de laquelle la marge devient faible (dBFS). */
  peakWarn: -6,
  /** Crête au-dessus de laquelle l'écrêteur travaille, donc distord (dBFS, ≈ −3,1) : à corriger. */
  peakFail: 20 * Math.log10(SAFETY_KNEE),
  /** Volume sur 3 s à ne pas dépasser (LUFS). */
  shortTermMax: -14,
  /** Montée de volume la plus rapide tolérée, en LU gagnés en 1 s. */
  riseMax: 10,
  /** Part d'énergie au-dessus de 4 kHz. */
  highMax: 0.2,
  /** Part d'énergie entre 2 et 5 kHz (zone où l'oreille est la plus sensible). */
  harshMax: 0.12,
  /** Silence : sous ce niveau (dBFS)… */
  silenceDb: -60,
  /** … pendant au moins tant de secondes. */
  silenceMin: 1.5,
};

export interface Spectrogram {
  cols: number;
  rows: number;
  /** dBFS, colonne par colonne (rows valeurs par colonne, des graves aux aigus). */
  db: Float32Array;
  fMin: number;
  fMax: number;
}

export interface Report {
  id: string;
  title: string;
  /** Fenêtre rendue [from, to] et fin du tableau, en temps de partition. */
  from: number;
  end: number;
  to: number;
  /** Couches coupées (muet/solo) pendant la mesure. */
  muted: string[];
  renderMs: number;
  peakPre: number;
  peakPost: number;
  /** Durée pendant laquelle l'écrêteur a travaillé, en secondes. */
  clipSec: number;
  rms: number;
  lufs: number;
  shortMax: number;
  shortMaxAt: number;
  rise: { lu: number; at: number };
  bands: { low: number; mid: number; high: number; harsh: number };
  centroid: number;
  silences: Array<[number, number]>;
  /** Clics possibles nets (à moins de 30 dB sous le signal), et faibles (30 à 50 dB). */
  clicks: number[];
  faintClicks: number[];
  notes: number;
  polyphony: { count: number; at: number };
  /** Notes que le moteur n'a pas jouées, faute de voix libres (plafond MAX_VOICES). */
  dropped: number;
  /** Lignes de verdict (✔, ⚠ à surveiller, ✖ à corriger). */
  verdicts: string[];
  spectrogram: Spectrogram;
  /** Volume sur 3 s (LUFS), toutes les 100 ms depuis `from`. */
  shortTerm: Float32Array;
}

/** Rend et mesure un tableau de la partition, avec l'état muet/solo donné. */
export async function measureSection(id: string, layers?: ReadonlyMap<string, LayerState>): Promise<Report> {
  const s = sections.find((x) => x.id === id);
  if (!s) throw new Error(`Tableau inconnu : « ${id} »`);
  const from = s.start;
  const to = s.end + TAIL;
  const t0 = performance.now();
  const ctx = new OfflineAudioContext({
    numberOfChannels: 4,
    length: Math.ceil((to - from) * SAMPLE_RATE),
    sampleRate: SAMPLE_RATE,
  });
  const engine = new MusicEngine(ctx, { measure: true });
  if (layers) for (const [layer, state] of layers) engine.setLayer(layer, state);
  engine.renderWindow(from, to);
  const buffer = await ctx.startRendering();
  const renderMs = performance.now() - t0;

  const muted = engine.layers.filter((l) => {
    const states = [...engine.layerState.values()];
    const st = engine.layerState.get(l)!;
    return states.some((x) => x.solo) ? !st.solo : st.mute;
  });
  const inWindow = timeline.notes.filter((n) => n.start < to && n.end > from);
  return analyse(buffer, {
    id,
    title: MUSIC[s.music].title,
    from,
    end: s.end,
    to,
    muted,
    renderMs,
    notes: timeline.notes.filter((n) => n.section === id).length,
    polyphony: polyphony(inWindow, from, to),
    dropped: engine.dropped,
  });
}

type Context = Pick<Report, 'id' | 'title' | 'from' | 'end' | 'to' | 'muted' | 'renderMs' | 'notes' | 'polyphony' | 'dropped'>;

const dB = (x: number) => (x > 0 ? 20 * Math.log10(x) : -Infinity);
const lufsOf = (power: number) => (power > 0 ? -0.691 + 10 * Math.log10(power) : -Infinity);

function biquad(x: Float32Array, b: readonly number[], a: readonly number[]): Float32Array {
  const y = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

/** Pondération K de la norme UIT-R BS.1770 (coefficients à 48 kHz). */
function kWeight(x: Float32Array): Float32Array {
  const shelf = biquad(
    x,
    [1.53512485958697, -2.69169618940638, 1.19839281085285],
    [-1.69065929318241, 0.73248077421585],
  );
  return biquad(shelf, [1, -2, 1], [-1.99004745483398, 0.99007225036621]);
}

/** Passe-haut de Butterworth du 2e ordre, d'après le « cookbook » de R. Bristow-Johnson. */
function highpass(x: Float32Array, f0: number, q: number): Float32Array {
  const w = (2 * Math.PI * f0) / SAMPLE_RATE;
  const alpha = Math.sin(w) / (2 * q);
  const cos = Math.cos(w);
  const a0 = 1 + alpha;
  return biquad(
    x,
    [(1 + cos) / 2 / a0, -(1 + cos) / a0, (1 + cos) / 2 / a0],
    [(-2 * cos) / a0, (1 - alpha) / a0],
  );
}

/** FFT complexe en place, radix 2. */
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k;
        const b = a + half;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
}

function analyse(buffer: AudioBuffer, c: Context): Report {
  const sr = buffer.sampleRate;
  const [preL, preR, postL, postR] = [0, 1, 2, 3].map((ch) => buffer.getChannelData(ch));
  const len = buffer.length;
  const bodyLen = Math.min(len, Math.round((c.end - c.from) * sr));
  const at = (sample: number) => c.from + sample / sr;

  // --- Crêtes ---------------------------------------------------------------------------
  let peakPre = 0;
  let peakPost = 0;
  let clipped = 0;
  for (let i = 0; i < len; i++) {
    const a = Math.max(Math.abs(preL[i]), Math.abs(preR[i]));
    peakPre = Math.max(peakPre, a);
    peakPost = Math.max(peakPost, Math.abs(postL[i]), Math.abs(postR[i]));
    if (a > SAFETY_KNEE) clipped++;
  }

  // --- Volume (BS.1770) -------------------------------------------------------------------
  const zL = kWeight(postL);
  const zR = kWeight(postR);
  const B = Math.round(sr / 10); // blocs de 100 ms
  const nb = Math.floor(len / B);
  const pw = new Float64Array(nb); // puissance pondérée K par bloc
  const blockRms = new Float64Array(nb); // efficace non pondéré (moyenne des deux canaux)
  for (let j = 0; j < nb; j++) {
    let k = 0;
    let r = 0;
    for (let i = j * B; i < (j + 1) * B; i++) {
      k += zL[i] * zL[i] + zR[i] * zR[i];
      r += postL[i] * postL[i] + postR[i] * postR[i];
    }
    pw[j] = k / B;
    blockRms[j] = Math.sqrt(r / (2 * B));
  }
  const windowed = (j: number, n: number) => {
    let s = 0;
    const first = Math.max(0, j - n + 1);
    for (let i = first; i <= j; i++) s += pw[i];
    return s / (j - first + 1);
  };
  const momentary = Float64Array.from({ length: nb }, (_, j) => lufsOf(windowed(j, 4)));
  const shortTerm = Float32Array.from({ length: nb }, (_, j) => lufsOf(windowed(j, 30)));

  // Intégré, avec les deux seuils de la norme (−70 LUFS, puis −10 LU sous la moyenne).
  const bodyBlocks = Math.floor(bodyLen / B);
  const gated: number[] = [];
  for (let j = 3; j < bodyBlocks; j++) if (momentary[j] > -70) gated.push(windowed(j, 4));
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const relative = lufsOf(mean(gated)) - 10;
  const lufs = lufsOf(mean(gated.filter((p) => lufsOf(p) > relative)));

  let shortMax = -Infinity;
  let shortMaxAt = c.from;
  for (let j = 29; j < nb; j++) {
    if (shortTerm[j] > shortMax) {
      shortMax = shortTerm[j];
      shortMaxAt = c.from + (j + 1) / 10;
    }
  }
  // Montée la plus rapide en 1 s. Un fondu depuis le silence n'est pas une
  // attaque brusque : on part d'un plancher à −40 LUFS et on ne regarde que ce
  // qui devient audible (au-dessus de −35 LUFS).
  const rise = { lu: 0, at: c.from };
  for (let j = 4; j < nb; j++) {
    if (momentary[j] < -35) continue;
    let low = Infinity;
    for (let i = Math.max(3, j - 10); i < j; i++) low = Math.min(low, Math.max(-40, momentary[i]));
    if (momentary[j] - low > rise.lu) {
      rise.lu = momentary[j] - low;
      rise.at = c.from + (j + 1) / 10;
    }
  }

  let sq = 0;
  for (let i = 0; i < bodyLen; i++) sq += postL[i] * postL[i] + postR[i] * postR[i];
  const rms = dB(Math.sqrt(sq / (2 * Math.max(1, bodyLen))));

  // --- Spectre (FFT de 2048 points, fenêtre de Hann, pas de 1024) ---------------------------
  const N = 2048;
  const hop = 1024;
  const hann = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const ref = (N / 4) ** 2; // sinus d'amplitude 1 → 0 dBFS
  const frames = Math.max(0, Math.floor((len - N) / hop) + 1);
  const cols = Math.max(1, Math.min(frames, 600));
  const rows = 120;
  const fMin = 30;
  const fMax = 16000;
  const db = new Float32Array(cols * rows).fill(-140);
  const rowOf = new Int16Array(N / 2 + 1).fill(-1);
  for (let k = 1; k <= N / 2; k++) {
    const f = (k * sr) / N;
    if (f < fMin || f > fMax) continue;
    rowOf[k] = Math.min(rows - 1, Math.floor((Math.log(f / fMin) / Math.log(fMax / fMin)) * rows));
  }
  const avg = new Float64Array(N / 2 + 1);
  let bodyFrames = 0;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let fr = 0; fr < frames; fr++) {
    const o = fr * hop;
    for (let i = 0; i < N; i++) {
      re[i] = ((postL[o + i] + postR[o + i]) / 2) * hann[i];
      im[i] = 0;
    }
    fft(re, im);
    const inBody = o + N <= bodyLen;
    if (inBody) bodyFrames++;
    const col = Math.min(cols - 1, Math.floor((fr * cols) / frames));
    for (let k = 1; k <= N / 2; k++) {
      const p = re[k] * re[k] + im[k] * im[k];
      if (inBody) avg[k] += p;
      const r = rowOf[k];
      if (r >= 0) {
        const v = 10 * Math.log10(p / ref + 1e-14);
        const idx = col * rows + r;
        if (v > db[idx]) db[idx] = v;
      }
    }
  }
  // Rangées plus fines que l'écart entre deux raies (graves) : on recopie la voisine.
  for (let col = 0; col < cols; col++) {
    for (let r = 1; r < rows; r++) {
      if (db[col * rows + r] === -140) db[col * rows + r] = db[col * rows + r - 1];
    }
  }

  let total = 0;
  let low = 0;
  let mid = 0;
  let high = 0;
  let harsh = 0;
  let weighted = 0;
  for (let k = 1; k <= N / 2; k++) {
    const f = (k * sr) / N;
    if (f < 20) continue;
    const p = avg[k];
    total += p;
    weighted += p * f;
    if (f < 250) low += p;
    else if (f < 4000) mid += p;
    else high += p;
    if (f >= 2000 && f < 5000) harsh += p;
  }
  const share = (x: number) => (total > 0 && bodyFrames > 0 ? x / total : 0);
  const bands = { low: share(low), mid: share(mid), high: share(high), harsh: share(harsh) };
  const centroid = total > 0 ? weighted / total : 0;

  // --- Silences ----------------------------------------------------------------------------
  const silences: Array<[number, number]> = [];
  const minBlocks = Math.round(LIMITS.silenceMin * 10);
  let run = 0;
  for (let j = 0; j <= bodyBlocks; j++) {
    if (j < bodyBlocks && dB(blockRms[j]) < LIMITS.silenceDb) {
      run++;
      continue;
    }
    if (run >= minBlocks) silences.push([c.from + (j - run) / 10, c.from + j / 10]);
    run = 0;
  }

  // --- Clics possibles -------------------------------------------------------------------
  // Un clic est une bouffée d'énergie très aiguë (> 9 kHz), isolée : 20 dB
  // au-dessus des aigus de son voisinage (±150 ms). On la compare aussi au
  // niveau du signal autour : « net » à moins de 30 dB sous lui, « faible » entre
  // 30 et 50 dB (plus bas, on l'ignore). Repère approximatif : à écouter.
  const hf = [postL, postR].map((x) => highpass(highpass(x, 9000, 0.5412), 9000, 1.3066));
  const W = Math.round(0.005 * sr);
  const nw = Math.floor(len / W);
  const energy = new Float64Array(nw);
  const level = new Float64Array(nw);
  for (let w = 0; w < nw; w++) {
    let e = 0;
    for (const x of hf) {
      let s = 0;
      for (let i = w * W; i < (w + 1) * W; i++) s += x[i] * x[i];
      e = Math.max(e, s / W);
    }
    energy[w] = e;
    let s = 0;
    for (let i = w * W; i < (w + 1) * W; i++) s += postL[i] * postL[i] + postR[i] * postR[i];
    level[w] = s / (2 * W);
  }
  const prefixOf = (x: Float64Array) => {
    const p = new Float64Array(x.length + 1);
    for (let i = 0; i < x.length; i++) p[i + 1] = p[i] + x[i];
    return p;
  };
  const pe = prefixOf(energy);
  const pl = prefixOf(level);
  const clampW = (w: number) => Math.min(nw, Math.max(0, w));
  const sum = (p: Float64Array, a: number, b: number) => p[clampW(b)] - p[clampW(a)];
  const clicks: number[] = [];
  const faint: number[] = [];
  for (let w = 20; w < nw; w++) {
    const count = clampW(w + 31) - clampW(w - 30) - (clampW(w + 3) - clampW(w - 2));
    const base = (sum(pe, w - 30, w + 31) - sum(pe, w - 2, w + 3)) / Math.max(1, count);
    if (energy[w] < 1e-9 || energy[w] < 100 * base) continue;
    const local = sum(pl, w - 10, w + 11) / (clampW(w + 11) - clampW(w - 10));
    const below = 10 * Math.log10(local / energy[w]); // dB sous le signal
    if (below > 50) continue;
    const list = below < 30 ? clicks : faint;
    const t = at(w * W);
    if (!list.length || t - list[list.length - 1] > 0.05) list.push(t);
  }

  const report: Report = {
    ...c,
    peakPre: dB(peakPre),
    peakPost: dB(peakPost),
    clipSec: clipped / sr,
    rms,
    lufs,
    shortMax,
    shortMaxAt,
    rise,
    bands,
    centroid,
    silences,
    clicks,
    faintClicks: faint,
    verdicts: [],
    spectrogram: { cols, rows, db, fMin, fMax },
    shortTerm,
  };
  report.verdicts = judge(report);
  return report;
}

export const mmss = (t: number) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
const pct = (x: number) => `${Math.round(x * 100)} %`;
const fx = (x: number, digits = 1) => (Number.isFinite(x) ? x.toFixed(digits) : '−∞');

function judge(r: Report): string[] {
  const out: string[] = [];
  if (r.dropped) out.push(`✖ ${r.dropped} note(s) non jouée(s) : trop de voix à la fois — mesure incomplète`);
  if (r.peakPre > LIMITS.peakFail) {
    out.push(`✖ crête ${fx(r.peakPre)} dBFS : l'écrêteur a travaillé ${fx(r.clipSec, 2)} s — baisser les vélocités`);
  } else if (r.peakPre > LIMITS.peakWarn) {
    out.push(`⚠ crête ${fx(r.peakPre)} dBFS : marge faible avant l'écrêteur (alerte au-dessus de ${LIMITS.peakWarn} dBFS)`);
  }
  if (r.shortMax > LIMITS.shortTermMax) {
    out.push(`⚠ ${fx(r.shortMax)} LUFS sur 3 s à ${mmss(r.shortMaxAt)} : fort pour une pièce contemplative`);
  }
  if (r.rise.lu > LIMITS.riseMax) {
    out.push(`✖ montée de +${fx(r.rise.lu)} LU en 1 s à ${mmss(r.rise.at)} : attaque brusque (confort)`);
  }
  if (r.bands.harsh > LIMITS.harshMax) {
    out.push(`⚠ ${pct(r.bands.harsh)} de l'énergie entre 2 et 5 kHz : risque d'aigus agressifs`);
  }
  if (r.bands.high > LIMITS.highMax) out.push(`⚠ ${pct(r.bands.high)} de l'énergie au-dessus de 4 kHz`);
  for (const [a, b] of r.silences) out.push(`⚠ silence de ${mmss(a)} à ${mmss(b)} : voulu ?`);
  if (r.clicks.length) {
    out.push(`⚠ ${r.clicks.length} clic(s) possible(s) net(s), à écouter : ${r.clicks.slice(0, 8).map(mmss).join(', ')}`);
  }
  for (const w of timeline.warnings) if (w.includes(`« ${r.id} »`)) out.push(`⚠ ${w}`);
  if (!out.length) out.push('✔ rien à signaler dans les chiffres (reste à écouter)');
  return out;
}

/** Rapport en texte, lisible dans la page et par Claude (get_page_text). */
export function formatReport(r: Report): string {
  const lines = [
    `« ${r.id} » ${mmss(r.from)}–${mmss(r.end)} (+${TAIL} s rendues après) — ${r.title}`,
    r.muted.length ? `  couches coupées pendant la mesure : ${r.muted.join(', ')}` : '',
    `  crête : ${fx(r.peakPre)} dBFS avant écrêteur · ${fx(r.peakPost)} dBFS après`,
    `  volume : intégré ${fx(r.lufs)} LUFS · efficace ${fx(r.rms)} dBFS · max sur 3 s ${fx(r.shortMax)} LUFS à ${mmss(r.shortMaxAt)}`,
    `  montée la plus rapide : +${fx(r.rise.lu)} LU en 1 s, à ${mmss(r.rise.at)}`,
    `  spectre : grave < 250 Hz ${pct(r.bands.low)} · médium ${pct(r.bands.mid)} · aigu > 4 kHz ${pct(r.bands.high)} · zone 2–5 kHz ${pct(r.bands.harsh)} · centroïde ${Math.round(r.centroid)} Hz`,
    `  silences (< ${LIMITS.silenceDb} dBFS pendant ${LIMITS.silenceMin} s) : ${r.silences.length ? r.silences.map(([a, b]) => `${mmss(a)}–${mmss(b)}`).join(', ') : 'aucun'}`,
    `  clics possibles : nets ${r.clicks.length ? r.clicks.slice(0, 8).map(mmss).join(', ') : 'aucun'} · faibles (30–50 dB sous le signal) ${r.faintClicks.length ? `${r.faintClicks.length}, dont ${r.faintClicks.slice(0, 5).map(mmss).join(', ')}` : 'aucun'}`,
    `  notes : ${r.notes} · polyphonie max ${r.polyphony.count} voix (à ${mmss(r.polyphony.at)}) · rendu en ${fx(r.renderMs / 1000)} s`,
    ...r.verdicts.map((v) => `  ${v}`),
  ];
  return lines.filter(Boolean).join('\n');
}
