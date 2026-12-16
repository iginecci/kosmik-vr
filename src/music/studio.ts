// Studio (?studio) : écouter et mesurer la musique hors casque, section par
// section. Lecture, pause, saut, boucle sur un tableau, muet/solo par couche,
// vumètre, carte des sources, et rendu mesuré (?measure=<tableau>|all pour le
// lancer dès le chargement).
//
// Claude lit les rapports dans la page (texte), l'utilisateur écoute et juge.

import type { Clock } from '../clock';
import { sectionAt, sections, totalDuration } from '../score';
import type { MusicEngine } from './engine';
import { formatReport, LIMITS, measureSection, mmss, type Report } from './measure';
import { MUSIC } from './sections';
import { SOURCES, type SourceId } from './space';
import { timeline } from './timeline';

declare global {
  interface Window {
    /** Accès console et outils : kosmik.measure('trame'), kosmik.reports… */
    kosmik?: {
      clock: Clock;
      engine: MusicEngine;
      measure: (id: string) => Promise<Report[]>;
      reports: Report[];
    };
  }
}

const CSS = `
.studio { position: fixed; left: 12px; bottom: 12px; z-index: 1000; width: 470px;
  max-height: calc(100vh - 110px); overflow: auto; box-sizing: border-box;
  font: 12px/1.45 system-ui, sans-serif; color: #d6cdf0; background: rgba(8, 4, 16, 0.88);
  border: 1px solid #3a2d55; border-radius: 8px; padding: 8px 10px; }
.studio header { display: flex; align-items: center; gap: 8px; font-weight: 600; color: #efe8ff; }
.studio header span { font-weight: 400; color: #8f84ad; flex: 1; }
.studio.folded .body { display: none; }
.studio h4 { margin: 10px 0 4px; font-size: 11px; font-weight: 600; letter-spacing: .04em;
  text-transform: uppercase; color: #9d8fc4; }
.studio button { font: inherit; color: #efe8ff; background: #2a2040; border: 1px solid #4a3a6e;
  border-radius: 4px; padding: 2px 8px; cursor: pointer; }
.studio button:hover { background: #3a2d58; }
.studio button.on { background: #8a5cff; border-color: #a88aff; color: #fff; }
.studio button:disabled { opacity: .5; cursor: default; }
.studio .row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.studio .time { font-family: ui-monospace, Consolas, monospace; min-width: 120px; }
.studio .timeline { position: relative; display: flex; height: 22px; margin-top: 6px;
  border-radius: 4px; overflow: hidden; cursor: pointer; }
.studio .seg { display: flex; align-items: center; justify-content: center; font-size: 11px;
  color: #cfc4ee; background: #241a38; border-right: 1px solid #0a0612; white-space: nowrap; overflow: hidden; }
.studio .seg.current { background: #3d2c63; color: #fff; }
.studio .seg.loop { box-shadow: inset 0 0 0 2px #a88aff; }
.studio .head { position: absolute; top: 0; bottom: 0; width: 2px; background: #ffd38a; pointer-events: none; }
.studio .title { margin-top: 4px; color: #b9addb; }
.studio .layer { display: grid; grid-template-columns: 1fr auto auto; gap: 4px; align-items: center; }
.studio .layers { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 14px; }
.studio .meter { display: grid; grid-template-columns: 14px 1fr 64px; gap: 3px 6px; align-items: center;
  font-family: ui-monospace, Consolas, monospace; }
.studio .bar { position: relative; height: 9px; background: #1a1328; border-radius: 2px; overflow: hidden; }
.studio .bar .rms { position: absolute; left: 0; top: 0; bottom: 0; background: linear-gradient(90deg, #4b7bff, #8a5cff 70%, #ff9b5c 92%); }
.studio .bar .pk { position: absolute; top: 0; bottom: 0; width: 2px; background: #fff; }
.studio .bar .mark { position: absolute; top: 0; bottom: 0; width: 1px; background: rgba(255,255,255,.25); }
.studio .note { color: #8f84ad; }
.studio pre { white-space: pre-wrap; margin: 6px 0; font: 11px/1.4 ui-monospace, Consolas, monospace; color: #e6defa; }
.studio canvas { display: block; width: 100%; border-radius: 3px; }
.studio .report { border-top: 1px solid #3a2d55; margin-top: 8px; padding-top: 4px; }
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

/** Bouton qui ne prend pas le focus : Espace reste le raccourci de pause. */
function button(label: string, onClick: () => void, title = ''): HTMLButtonElement {
  const b = el('button', '', label);
  b.tabIndex = -1;
  if (title) b.title = title;
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', onClick);
  return b;
}

const dbOf = (x: number) => (x > 1e-6 ? 20 * Math.log10(x) : -120);

export interface Studio {
  update(t: number): void;
}

export function mountStudio(clock: Clock, engine: MusicEngine): Studio {
  const style = el('style');
  style.textContent = CSS;
  document.head.append(style);

  const root = el('div', 'studio');
  root.id = 'studio';
  // Glisser dans le panneau ne doit pas faire tourner la vue.
  root.addEventListener('pointermove', (e) => e.stopPropagation());
  document.body.append(root);

  // --- En-tête --------------------------------------------------------------------------
  const header = el('header');
  header.append('Studio', el('span', '', 'Espace = pause · ←/→ = ±5 s · Début = 0'));
  header.append(button('–', () => root.classList.toggle('folded'), 'Replier'));
  const body = el('div', 'body');
  root.append(header, body);

  // --- Transport --------------------------------------------------------------------------
  const time = el('span', 'time');
  const playBtn = button('⏸', () => (clock.playing ? clock.pause() : clock.play()), 'Lecture / pause');
  let loopId: string | null = null;
  const loopBtn = button('Boucle', () => {
    loopId = loopId ? null : sectionAt(clock.time).id;
  }, 'Rejouer le tableau en cours en boucle');
  const transport = el('div', 'row');
  transport.append(
    button('⏮', () => clock.seek(0), 'Retour au début'),
    button('−5', () => clock.seek(clock.time - 5)),
    playBtn,
    button('+5', () => clock.seek(clock.time + 5)),
    time,
    loopBtn,
  );

  const bar = el('div', 'timeline');
  const segs = sections.map((s) => {
    const seg = el('div', 'seg', s.id);
    seg.style.width = `${(100 * s.duration) / totalDuration}%`;
    seg.title = `${s.id} — ${MUSIC[s.music].title}`;
    bar.append(seg);
    return seg;
  });
  const head = el('div', 'head');
  bar.append(head);
  bar.addEventListener('click', (e) => {
    const r = bar.getBoundingClientRect();
    const t = ((e.clientX - r.left) / r.width) * totalDuration;
    const s = sectionAt(t);
    // Un clic dans la première seconde d'un tableau ramène à son début exact.
    const target = t - s.start < 1 ? s.start : t;
    if (loopId) loopId = s.id;
    clock.seek(target);
  });
  const title = el('div', 'title');
  const audioState = el('div', 'note');
  body.append(transport, bar, title, audioState);

  // --- Couches -----------------------------------------------------------------------------
  body.append(el('h4', '', 'Couches'));
  const layersBox = el('div', 'layers');
  const layerButtons: Array<{ layer: string; mute: HTMLButtonElement; solo: HTMLButtonElement }> = [];
  for (const layer of engine.layers) {
    const row = el('div', 'layer');
    const mute = button('M', () => engine.setLayer(layer, { mute: !engine.layerState.get(layer)!.mute }), 'Muet');
    const solo = button('S', () => engine.setLayer(layer, { solo: !engine.layerState.get(layer)!.solo }), 'Solo');
    row.append(el('span', '', layer), mute, solo);
    layersBox.append(row);
    layerButtons.push({ layer, mute, solo });
  }
  body.append(layersBox);
  if (timeline.warnings.length) {
    const w = el('pre', '', timeline.warnings.map((x) => `⚠ ${x}`).join('\n'));
    body.append(w);
  }

  // --- Vumètre ------------------------------------------------------------------------------
  body.append(el('h4', '', 'Sortie (crête · efficace, dBFS)'));
  const meterBox = el('div', 'meter');
  const channels = ['G', 'D'].map((name) => {
    const b = el('div', 'bar');
    const rms = el('div', 'rms');
    const pk = el('div', 'pk');
    for (const db of [-18, LIMITS.peakWarn]) {
      const m = el('div', 'mark');
      m.style.left = `${((db + 60) / 60) * 100}%`;
      b.append(m);
    }
    b.append(rms, pk);
    const value = el('span');
    meterBox.append(el('span', '', name), b, value);
    return { rms, pk, value };
  });
  const holdLine = el('div', 'note');
  body.append(meterBox, holdLine);
  let hold = -120;
  let holdAt = 0;

  // --- Carte des sources ------------------------------------------------------------------
  body.append(el('h4', '', 'Espace (vu de dessus, devant = haut, cercles : 1,3 m · 5 m · 10 m)'));
  const map = el('canvas');
  map.width = 450;
  map.height = 200;
  body.append(map);
  const mapCtx = map.getContext('2d')!;

  // --- Mesure ---------------------------------------------------------------------------------
  body.append(el('h4', '', 'Rendu mesuré (hors ligne, tête immobile face à l’avant)'));
  const measureOne = button('Mesurer', () => void run([sectionAt(clock.time).id]));
  const measureAll = button('Tout mesurer', () => void run(sections.map((s) => s.id)));
  const status = el('span', 'note');
  status.id = 'measure-status';
  const measureRow = el('div', 'row');
  measureRow.append(measureOne, measureAll, status);
  const reportsBox = el('div');
  body.append(measureRow, el('div', 'note', 'Respecte le muet/solo des couches. Les chiffres guident, l’oreille décide.'), reportsBox);

  const reports: Report[] = [];
  async function run(ids: string[]): Promise<Report[]> {
    measureOne.disabled = measureAll.disabled = true;
    reportsBox.textContent = '';
    reports.length = 0;
    document.body.dataset.measure = 'running';
    try {
      for (const [i, id] of ids.entries()) {
        status.textContent = `rendu de « ${id} »… (${i + 1}/${ids.length})`;
        const r = await measureSection(id, engine.layerState);
        reports.push(r);
        reportsBox.append(renderReport(r));
      }
      if (ids.length > 1) reportsBox.prepend(el('pre', '', summary(reports)));
      status.textContent = 'mesure terminée';
    } catch (err) {
      console.error(err);
      status.textContent = `échec de la mesure : ${String(err)}`;
    }
    document.body.dataset.measure = 'done';
    measureOne.disabled = measureAll.disabled = false;
    return reports;
  }

  window.kosmik = {
    clock,
    engine,
    reports,
    measure: (id) => run(id === 'all' ? sections.map((s) => s.id) : [id]),
  };
  const auto = new URLSearchParams(location.search).get('measure');
  if (auto) void window.kosmik.measure(auto);

  // --- Mise à jour, à chaque image -----------------------------------------------------
  let lastSection = '';
  return {
    update(t) {
      if (loopId) {
        const s = sections.find((x) => x.id === loopId)!;
        if (t >= s.end || t < s.start - 1) clock.seek(s.start);
      }
      const current = sectionAt(t);
      time.textContent = `${mmss(t)} / ${mmss(totalDuration)}`;
      head.style.left = `${Math.min(100, (100 * t) / totalDuration)}%`;
      playBtn.textContent = clock.playing ? '⏸' : '▶';
      loopBtn.classList.toggle('on', loopId !== null);
      if (current.id !== lastSection) {
        lastSection = current.id;
        title.textContent = `« ${current.id} » — ${MUSIC[current.music].title}`;
        measureOne.textContent = `Mesurer « ${current.id} »`;
      }
      segs.forEach((seg, i) => {
        seg.classList.toggle('current', sections[i] === current);
        seg.classList.toggle('loop', sections[i].id === loopId);
      });
      for (const { layer, mute, solo } of layerButtons) {
        const s = engine.layerState.get(layer)!;
        mute.classList.toggle('on', s.mute);
        solo.classList.toggle('on', s.solo);
      }

      audioState.textContent = engine.running
        ? `son : actif · ${engine.voices} voix${engine.dropped ? ` · ${engine.dropped} notes perdues (trop de voix)` : ''}`
        : 'son : cliquer n’importe où (ou une touche) pour démarrer';

      const levels = engine.meter();
      const now = performance.now();
      levels.forEach((lv, i) => {
        const pk = dbOf(lv.peak);
        const rms = dbOf(lv.rms);
        channels[i].rms.style.width = `${Math.max(0, ((rms + 60) / 60) * 100)}%`;
        channels[i].pk.style.left = `${Math.max(0, Math.min(99.5, ((pk + 60) / 60) * 100))}%`;
        channels[i].value.textContent = `${pk.toFixed(1)} · ${rms.toFixed(1)}`;
        if (pk > hold || now - holdAt > 3000) {
          hold = pk;
          holdAt = now;
        }
      });
      holdLine.textContent = `crête des 3 dernières secondes : ${hold.toFixed(1)} dBFS${hold > LIMITS.peakWarn ? `  ⚠ au-dessus de ${LIMITS.peakWarn}` : ''}`;

      drawMap(mapCtx, t, engine);
    },
  };
}

function drawMap(g: CanvasRenderingContext2D, t: number, engine: MusicEngine) {
  const { width: w, height: h } = g.canvas;
  const cx = w / 2;
  const cy = h / 2;
  const s = 9; // pixels par mètre
  g.clearRect(0, 0, w, h);
  g.strokeStyle = 'rgba(160, 140, 220, 0.25)';
  for (const r of [1.3, 5, 10]) {
    g.beginPath();
    g.arc(cx, cy, r * s, 0, Math.PI * 2);
    g.stroke();
  }
  // Le spectateur et la direction de son regard.
  const a = engine.heading;
  g.fillStyle = '#ffd38a';
  g.beginPath();
  g.moveTo(cx + Math.sin(a) * 9, cy - Math.cos(a) * 9);
  g.lineTo(cx + Math.sin(a + 2.5) * 6, cy - Math.cos(a + 2.5) * 6);
  g.lineTo(cx + Math.sin(a - 2.5) * 6, cy - Math.cos(a - 2.5) * 6);
  g.fill();

  const active = engine.activeSources();
  g.font = '10px system-ui, sans-serif';
  for (const id of Object.keys(SOURCES) as SourceId[]) {
    const p = SOURCES[id](t);
    const x = cx + p.x * s;
    const y = cy + p.z * s;
    const on = active.has(id);
    g.fillStyle = on ? '#b48cff' : 'rgba(150, 130, 200, 0.35)';
    g.beginPath();
    g.arc(x, y, Math.max(2, 3.5 + p.y * 0.8), 0, Math.PI * 2);
    g.fill();
    g.fillStyle = on ? '#e8ddff' : 'rgba(200, 190, 230, 0.45)';
    g.fillText(id, x + 6, y + 3);
  }
}

function summary(reports: Report[]): string {
  const pad = Math.max(...reports.map((r) => r.id.length));
  const f = (x: number) => (Number.isFinite(x) ? x.toFixed(1).padStart(5) : '  −∞ ');
  const lines = reports.map((r) => {
    const flag = r.verdicts.some((v) => v.startsWith('✖')) ? '✖' : r.verdicts.some((v) => v.startsWith('⚠')) ? '⚠' : '✔';
    const b = r.bands;
    return `${r.id.padEnd(pad)}  ${f(r.peakPre)} dBFS  ${f(r.lufs)} LUFS  ${f(r.shortMax)} LUFS  ${Math.round(b.low * 100)}/${Math.round(b.mid * 100)}/${Math.round(b.high * 100)} %  ${flag}`;
  });
  const global = timeline.warnings.filter((w) => !reports.some((r) => w.includes(`« ${r.id} »`)));
  return [
    `Résumé : crête · volume intégré · max sur 3 s · grave/médium/aigu`,
    ...lines,
    ...global.map((w) => `⚠ ${w}`),
  ].join('\n');
}

function renderReport(r: Report): HTMLElement {
  const box = el('div', 'report');
  box.append(el('pre', '', formatReport(r)));

  // Spectrogramme : fréquence en échelle logarithmique, graves en bas.
  const { cols, rows, db, fMin, fMax } = r.spectrogram;
  const img = new ImageData(cols, rows);
  for (let c = 0; c < cols; c++) {
    for (let row = 0; row < rows; row++) {
      const v = Math.min(1, Math.max(0, (db[c * rows + row] + 110) / 90));
      const [R, G, B] = colormap(v);
      const i = ((rows - 1 - row) * cols + c) * 4;
      img.data[i] = R;
      img.data[i + 1] = G;
      img.data[i + 2] = B;
      img.data[i + 3] = 255;
    }
  }
  const raw = el('canvas');
  raw.width = cols;
  raw.height = rows;
  raw.getContext('2d')!.putImageData(img, 0, 0);

  const spec = el('canvas');
  spec.width = 900;
  spec.height = 220;
  const g = spec.getContext('2d')!;
  g.imageSmoothingEnabled = true;
  g.drawImage(raw, 0, 0, spec.width, spec.height);
  g.font = '18px system-ui, sans-serif';
  g.fillStyle = 'rgba(255, 255, 255, 0.75)';
  g.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  for (const f of [100, 1000, 10000]) {
    const y = spec.height * (1 - Math.log(f / fMin) / Math.log(fMax / fMin));
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(spec.width, y);
    g.stroke();
    g.fillText(f >= 1000 ? `${f / 1000} kHz` : `${f} Hz`, 6, y - 4);
  }
  const endX = (spec.width * (r.end - r.from)) / (r.to - r.from);
  markEnd(g, endX, spec.height);

  // Volume sur 3 s : seuil d'alerte en rouge, repère à −23 LUFS en gris.
  const loud = el('canvas');
  loud.width = 900;
  loud.height = 90;
  const l = loud.getContext('2d')!;
  l.fillStyle = '#120c1e';
  l.fillRect(0, 0, loud.width, loud.height);
  const yOf = (lufs: number) => loud.height * (1 - (Math.max(-60, Math.min(-10, lufs)) + 60) / 50);
  for (const [lv, color] of [
    [LIMITS.shortTermMax, 'rgba(255, 110, 90, 0.7)'],
    [-23, 'rgba(255, 255, 255, 0.25)'],
  ] as const) {
    l.strokeStyle = color;
    l.setLineDash([6, 6]);
    l.beginPath();
    l.moveTo(0, yOf(lv));
    l.lineTo(loud.width, yOf(lv));
    l.stroke();
  }
  l.setLineDash([]);
  l.strokeStyle = '#b48cff';
  l.lineWidth = 2;
  l.beginPath();
  const st = r.shortTerm;
  for (let i = 0; i < st.length; i++) {
    const x = (loud.width * (i + 1)) / 10 / (r.to - r.from);
    if (i === 0) l.moveTo(x, yOf(st[i]));
    else l.lineTo(x, yOf(st[i]));
  }
  l.stroke();
  l.font = '16px system-ui, sans-serif';
  l.fillStyle = 'rgba(255, 255, 255, 0.6)';
  l.fillText('volume sur 3 s (−60 à −10 LUFS)', 6, 18);
  markEnd(l, endX, loud.height);

  box.append(spec, loud);
  return box;
}

function markEnd(g: CanvasRenderingContext2D, x: number, h: number) {
  g.strokeStyle = 'rgba(255, 211, 138, 0.8)';
  g.setLineDash([4, 4]);
  g.beginPath();
  g.moveTo(x, 0);
  g.lineTo(x, h);
  g.stroke();
  g.setLineDash([]);
}

/** Du noir au jaune pâle, en passant par le violet et l'orange. */
function colormap(v: number): [number, number, number] {
  const stops: Array<[number, number, number, number]> = [
    [0, 0, 0, 4],
    [0.25, 50, 10, 95],
    [0.5, 140, 30, 110],
    [0.75, 230, 90, 50],
    [1, 252, 250, 170],
  ];
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      const [a, ...c0] = stops[i - 1];
      const [b, ...c1] = stops[i];
      const k = (v - a) / (b - a);
      return [0, 1, 2].map((j) => Math.round(c0[j] + (c1[j] - c0[j]) * k)) as [number, number, number];
    }
  }
  return [252, 250, 170];
}
