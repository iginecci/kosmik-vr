import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { AnaglyphEffect } from 'three/addons/effects/AnaglyphEffect.js';
import { bindKeys, Clock } from './clock';
import { createEffect, type SharedUniforms } from './effects';
import { maybeInstallEmulator } from './emulator';
import { MusicEngine } from './music/engine';
import { mountStudio } from './music/studio';
import { AutoQuality, GpuTimer } from './perf';
import { Reactive } from './reactive';
import { presenceOf, sectionAt, sections, totalDuration, travelAnchorOf, travelFrame, travelOf } from './score';

// --- Réglages par l'URL ---------------------------------------------------------
//   t       instant de départ dans la partition, en secondes
//   scale   résolution de rendu en VR (et en mode bench)        0.3–1.5, défaut 0.8
//   steps   itérations max de raymarching                       16–160,  défaut 64
//   view    mono | sbs | cross | anaglyph   (aperçu bureau)
//   bench   rendu à la résolution du Steam Frame + chrono GPU
//   emulate casque simulé (IWER), même en production
//   auto=0  désactive la qualité automatique
//   studio  panneau d'écoute et de mesure de la musique ; studio&image=0 : sans image
//   measure (avec studio) mesure un tableau dès le chargement : measure=trame, measure=all
//   still   mode confort : pas de voyage, le spectateur reste immobile dans chaque tableau
// Clavier (hors VR) : Espace = pause, ←/→ = ±5 s, Début = retour à 0.
const query = new URLSearchParams(location.search);
function param(name: string, fallback: number, min: number, max: number): number {
  const v = parseFloat(query.get(name) ?? '');
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}
const startAt = param('t', 0, 0, totalDuration);
const xrScale = param('scale', 0.8, 0.3, 1.5);
const maxSteps = Math.round(param('steps', 64, 16, 160));
const bench = query.has('bench');
const viewParam = query.get('view');
const view: 'mono' | 'sbs' | 'cross' | 'anaglyph' = bench
  ? 'sbs'
  : viewParam === 'sbs' || viewParam === 'cross' || viewParam === 'anaglyph'
    ? viewParam
    : 'mono';
const autoEnabled = query.get('auto') !== '0';
const studio = query.has('studio');
const imageOff = studio && query.get('image') === '0';
const still = query.has('still');
const NO_TRAVEL = [0, 0, 0] as const;

// Steam Frame : 2160 × 2160 par œil.
const FRAME_EYE_PX = 2160;

const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

async function main() {
  // --- Horloge et musique -------------------------------------------------------------
  // Le contexte audio reste suspendu jusqu'au premier geste (règle des navigateurs).
  const engine = new MusicEngine(new AudioContext());
  const clock = new Clock(engine.ctx as AudioContext, startAt);
  engine.attach(clock);
  for (const type of ['pointerdown', 'keydown'] as const) {
    addEventListener(type, () => engine.start(), { capture: true });
  }

  if (imageOff) {
    // Studio seul : pas de rendu, la tête reste au centre, face à l'avant.
    const panel = mountStudio(clock, engine);
    bindKeys(clock);
    const loop = () => {
      panel.update(clock.tick());
      requestAnimationFrame(loop);
    };
    loop();
    return;
  }

  const emulated = await maybeInstallEmulator(query.has('emulate'));

  // --- Rendu ----------------------------------------------------------------------
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local-floor');
  renderer.xr.setFramebufferScaleFactor(xrScale); // doit être fixé avant l'entrée en VR
  document.body.append(renderer.domElement, VRButton.createButton(renderer));

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(80, innerWidth / innerHeight, 0.05, 100);
  camera.position.set(0, 1.6, 0);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  // Vue stéréo de contrôle : mêmes matrices par œil que le casque (axes parallèles,
  // frustums asymétriques), donc même chemin de shader qu'en VR.
  const stereo = new THREE.StereoCamera();
  stereo.eyeSep = 0.064;
  const anaglyph = view === 'anaglyph' ? new AnaglyphEffect(renderer) : null;

  function resize() {
    if (renderer.xr.isPresenting) return;
    const canvas = renderer.domElement;
    if (bench) {
      const eye = Math.round(FRAME_EYE_PX * xrScale);
      renderer.setPixelRatio(1);
      renderer.setSize(eye * 2, eye, false);
      // Affichage réduit dans la fenêtre, rapport 2:1 conservé.
      const w = Math.min(innerWidth, innerHeight * 2);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${w / 2}px`;
      canvas.style.margin = `${(innerHeight - w / 2) / 2}px auto 0`;
      camera.aspect = 1;
    } else {
      renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
      if (anaglyph) anaglyph.setSize(innerWidth, innerHeight);
      else renderer.setSize(innerWidth, innerHeight);
      camera.aspect = view === 'sbs' || view === 'cross' ? innerWidth / 2 / innerHeight : innerWidth / innerHeight;
    }
    camera.updateProjectionMatrix();
  }
  resize();
  addEventListener('resize', resize);

  // --- Tableaux : un effet par section de la partition ---------------------------------
  const shared: SharedUniforms = {
    uSteps: { value: maxSteps },
    uCenter: { value: new THREE.Vector3(0, 1.6, 0) },
    uBass: { value: 0 },
    uEnergy: { value: 0 },
    uShimmer: { value: 0 },
  };
  const reactive = new Reactive();
  const tableaux = sections.map((section) => {
    const plan = { anchor: travelAnchorOf(section), frame: travelFrame(section) };
    const fx = createEffect(section.effect, section.params, shared, plan);
    scene.add(fx.mesh);
    return { section, fx };
  });

  // --- Point d'appui stable : un anneau discret au sol, immobile -------------------
  const anchor = new THREE.Mesh(
    new THREE.RingGeometry(0.55, 0.58, 96),
    new THREE.MeshBasicMaterial({ color: 0x6a5a8a, depthTest: false }),
  );
  anchor.rotation.x = -Math.PI / 2;
  anchor.position.y = 0.01;
  scene.add(anchor);

  // Tous les shaders sont compilés maintenant, pas au premier fondu : une
  // compilation en pleine transition ferait sauter des images dans le casque.
  await renderer.compileAsync(scene, camera);

  // À l'entrée en VR, la pièce repart du début et l'effet est centré une fois sur
  // la tête (assis ou debout), puis ne bouge plus : le spectateur reste le repère fixe.
  // Les sources sonores sont placées par rapport au même centre.
  let centerPending = false;
  renderer.xr.addEventListener('sessionstart', () => {
    engine.start();
    clock.seek(startAt);
    clock.play();
    centerPending = true;
  });
  renderer.xr.addEventListener('sessionend', resize);

  const panel = studio ? mountStudio(clock, engine) : null;
  const headQuat = new THREE.Quaternion();

  // --- Vue bureau : souris pour la tête, clavier pour le temps ----------------------
  let dragging = false;
  addEventListener('pointerup', () => (dragging = false));
  addEventListener('pointermove', (e) => {
    if (e.buttons !== 1 || renderer.xr.isPresenting) return;
    dragging = true;
    camera.rotation.y -= e.movementX * 0.003;
    camera.rotation.x = THREE.MathUtils.clamp(camera.rotation.x - e.movementY * 0.003, -1.5, 1.5);
  });
  bindKeys(clock, () => !renderer.xr.isPresenting || emulated);

  // --- Performance ------------------------------------------------------------------
  const timer = new GpuTimer(renderer.getContext() as WebGL2RenderingContext);
  const quality = new AutoQuality(maxSteps);
  const hud = document.getElementById('hud')!;
  let lastHud = 0;
  let lastFrame = 0;
  let frames = 0;
  let fps = 0;

  function renderStereo(swap: boolean) {
    const size = renderer.getSize(new THREE.Vector2());
    const half = Math.floor(size.x / 2);
    camera.updateMatrixWorld();
    stereo.update(camera);
    const [left, right] = swap ? [stereo.cameraR, stereo.cameraL] : [stereo.cameraL, stereo.cameraR];
    renderer.setScissorTest(true);
    renderer.setViewport(0, 0, half, size.y);
    renderer.setScissor(0, 0, half, size.y);
    renderer.render(scene, left);
    renderer.setViewport(half, 0, half, size.y);
    renderer.setScissor(half, 0, half, size.y);
    renderer.render(scene, right);
    renderer.setScissorTest(false);
  }

  function updateHud(now: number, t: number, budgetMs: number) {
    frames++;
    if (now - lastHud < 500) return;
    fps = (frames * 1000) / (now - lastHud);
    frames = 0;
    lastHud = now;
    const s = timer.samples;
    const state = t >= totalDuration ? 'fin' : `« ${sectionAt(t).id} »`;
    const lines = [
      `mode : ${renderer.xr.isPresenting ? (emulated ? 'VR simulée' : 'VR') : view}${bench ? ' · bench' : ''}${still ? ' · immobile' : ''}`,
      `temps : ${mmss(t)} / ${mmss(totalDuration)} · ${state}${clock.playing ? '' : ' · PAUSE'}`,
      `images/s : ${fps.toFixed(0)}${renderer.xr.isPresenting && !emulated ? '' : ' (plafonné par l’écran)'}`,
    ];
    if (bench) {
      const eye = Math.round(FRAME_EYE_PX * xrScale);
      lines.push(`rendu : 2 × ${eye}² px (scale ${xrScale})`);
    }
    lines.push(`itérations : ${shared.uSteps.value} / ${maxSteps}`);
    lines.push(engine.running ? `son : ${engine.voices} voix` : 'son : cliquer pour démarrer');
    const pct = (v: number) => `${Math.round(v * 100)} %`;
    lines.push(
      `réaction : graves ${pct(shared.uBass.value)} · énergie ${pct(shared.uEnergy.value)} · éclat ${pct(shared.uShimmer.value)}`,
    );
    if (!timer.available && !bench) {
      lines.push('chrono GPU indisponible ici (le mode bench mesure quand même)');
    } else if (s.length) {
      const recent = s.slice(-60);
      const avg = recent.reduce((a, b) => a + b, 0) / recent.length;
      // Pire cas sur un tour complet, sans les 30 premières images (compilation des shaders).
      const worst = Math.max(...(s.length > 60 ? s.slice(30) : s));
      const label = timer.available ? 'GPU' : 'GPU (approx.)';
      lines.push(`${label} : ${avg.toFixed(1)} ms moy · ${worst.toFixed(1)} ms pire (budget ${budgetMs.toFixed(1)} ms)`);
      if (bench) {
        const verdict =
          worst < budgetMs * 0.8 ? '✔ marge confortable' : worst < budgetMs ? '≈ juste' : '✖ trop lent pour 90 i/s';
        lines.push(verdict);
        if (quality.starved(budgetMs)) lines.push(`→ essayer ?scale=${Math.max(0.3, xrScale - 0.2).toFixed(1)}`);
      }
    }
    hud.textContent = lines.join('\n');
  }

  // --- Boucle -------------------------------------------------------------------------
  renderer.setAnimationLoop((frameMs: number, frame?: XRFrame) => {
    // frameMs ne sert qu'aux mesures. Le temps de la pièce vient de l'horloge maîtresse.
    const dt = lastFrame ? Math.min(0.1, (frameMs - lastFrame) / 1000) : 0;
    lastFrame = frameMs;
    const t = clock.tick();

    // Orientation de la tête, pour le son : celle du casque en VR, sinon celle de la caméra.
    const space = frame && renderer.xr.getReferenceSpace();
    const pose = space ? frame.getViewerPose(space) : null;
    if (pose) {
      const { position: p, orientation: o } = pose.transform;
      headQuat.set(o.x, o.y, o.z, o.w);
      if (centerPending) {
        shared.uCenter.value.set(p.x, p.y, p.z);
        centerPending = false;
      }
    } else {
      camera.updateMatrixWorld();
      camera.getWorldQuaternion(headQuat);
    }
    engine.setHead(headQuat);

    // Budget : fréquence réelle du casque si connue, sinon 90 Hz.
    const session = renderer.xr.getSession();
    const budgetMs = 1000 / (session?.frameRate ?? 90);

    // Qualité auto : temps GPU si mesurable ; sinon chrono synchrone en bench,
    // ou intervalle entre images en VR.
    const syncBench = bench && !timer.available && !renderer.xr.isPresenting;
    const gpu = timer.poll();
    // En VR simulée, l'intervalle entre images est celui du moniteur, pas du casque :
    // la qualité auto y descendrait au minimum sans raison.
    if (autoEnabled && ((renderer.xr.isPresenting && !emulated) || bench) && !syncBench) {
      const measured = gpu.length ? Math.max(...gpu) : timer.available ? 0 : dt * 1000;
      if (measured > 0) shared.uSteps.value = quality.update(measured, budgetMs, dt);
    }

    // Banc d'essai : tour complet en ~20 s pour mesurer le pire cas, sauf si on tient la vue.
    if (bench && !dragging) camera.rotation.y += dt * 0.31;

    for (const { section, fx } of tableaux) {
      fx.update(t, presenceOf(section, t), still ? NO_TRAVEL : travelOf(section, t));
    }
    const signals = reactive.sample(t, dt);
    shared.uBass.value = signals.bass;
    shared.uEnergy.value = signals.energy;
    shared.uShimmer.value = signals.shimmer;
    engine.tick();
    panel?.update(t);

    if (syncBench) timer.beginSync();
    else timer.begin();
    if (renderer.xr.isPresenting || view === 'mono') renderer.render(scene, camera);
    else if (anaglyph) anaglyph.render(scene, camera);
    else renderStereo(view === 'cross');
    if (syncBench) {
      const ms = timer.endSync();
      if (autoEnabled) shared.uSteps.value = quality.update(ms, budgetMs, dt);
    } else timer.end();

    updateHud(frameMs, t, budgetMs);
  });
}

void main();
