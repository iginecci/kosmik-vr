import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { AnaglyphEffect } from 'three/addons/effects/AnaglyphEffect.js';
import vertexShader from './shaders/stereoRay.vert.glsl?raw';
import fragmentShader from './shaders/kosmik.frag.glsl?raw';
import { createSoundscape } from './audio';
import { maybeInstallEmulator } from './emulator';
import { AutoQuality, GpuTimer } from './perf';

// --- Réglages par l'URL ---------------------------------------------------------
//   scale   résolution de rendu en VR (et en mode bench)        0.3–1.5, défaut 0.8
//   steps   itérations max de raymarching                       16–160,  défaut 64
//   fold    secteurs du mandala                                 1–16,    défaut 6
//   speed   vitesse d'évolution                                 0–3,     défaut 1
//   view    mono | sbs | cross | anaglyph   (aperçu bureau)
//   bench   rendu à la résolution du Steam Frame + chrono GPU
//   emulate casque simulé (IWER), même en production
//   auto=0  désactive la qualité automatique
const query = new URLSearchParams(location.search);
function param(name: string, fallback: number, min: number, max: number): number {
  const v = parseFloat(query.get(name) ?? '');
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
}
const xrScale = param('scale', 0.8, 0.3, 1.5);
const maxSteps = Math.round(param('steps', 64, 16, 160));
const fold = Math.round(param('fold', 6, 1, 16));
const speed = param('speed', 1, 0, 3);
const bench = query.has('bench');
const viewParam = query.get('view');
const view: 'mono' | 'sbs' | 'cross' | 'anaglyph' = bench
  ? 'sbs'
  : viewParam === 'sbs' || viewParam === 'cross' || viewParam === 'anaglyph'
    ? viewParam
    : 'mono';
const autoEnabled = query.get('auto') !== '0';

// Steam Frame : 2160 × 2160 par œil.
const FRAME_EYE_PX = 2160;

async function main() {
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

  // --- Effet raymarché : un triangle qui couvre l'écran de chaque œil --------------
  const uniforms = {
    uTime: { value: 0 },
    uSteps: { value: maxSteps },
    uFold: { value: fold },
    uCenter: { value: new THREE.Vector3(0, 1.6, 0) },
  };
  const fullscreen = new THREE.BufferGeometry();
  fullscreen.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
  );
  const effect = new THREE.Mesh(
    fullscreen,
    new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, depthTest: false, depthWrite: false }),
  );
  effect.frustumCulled = false;
  effect.renderOrder = -1;
  scene.add(effect);

  // --- Point d'appui stable : un anneau discret au sol, immobile -------------------
  const anchor = new THREE.Mesh(
    new THREE.RingGeometry(0.55, 0.58, 96),
    new THREE.MeshBasicMaterial({ color: 0x6a5a8a, depthTest: false }),
  );
  anchor.rotation.x = -Math.PI / 2;
  anchor.position.y = 0.01;
  scene.add(anchor);

  // --- Son ------------------------------------------------------------------------
  // À l'entrée en VR, l'effet est centré une fois sur la tête (assis ou debout),
  // puis ne bouge plus : c'est le spectateur qui reste le repère fixe.
  let centerPending = false;
  const sound = createSoundscape(camera, scene);
  addEventListener('pointerdown', () => sound.start(), { capture: true });
  renderer.xr.addEventListener('sessionstart', () => {
    sound.start();
    centerPending = true;
  });
  renderer.xr.addEventListener('sessionend', resize);

  // --- Vue bureau : glisser pour tourner la tête ------------------------------------
  let dragging = false;
  addEventListener('pointerup', () => (dragging = false));
  addEventListener('pointermove', (e) => {
    if (e.buttons !== 1 || renderer.xr.isPresenting) return;
    dragging = true;
    camera.rotation.y -= e.movementX * 0.003;
    camera.rotation.x = THREE.MathUtils.clamp(camera.rotation.x - e.movementY * 0.003, -1.5, 1.5);
  });

  // --- Performance ------------------------------------------------------------------
  const timer = new GpuTimer(renderer.getContext() as WebGL2RenderingContext);
  const quality = new AutoQuality(maxSteps);
  const hud = document.getElementById('hud')!;
  let lastHud = 0;
  let lastTime = 0;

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

  let frames = 0;
  let fps = 0;

  function updateHud(now: number, budgetMs: number) {
    frames++;
    if (now - lastHud < 500) return;
    fps = (frames * 1000) / (now - lastHud);
    frames = 0;
    lastHud = now;
    const s = timer.samples;
    const lines = [
      `mode : ${renderer.xr.isPresenting ? (emulated ? 'VR simulée' : 'VR') : view}${bench ? ' · bench' : ''}`,
      `images/s : ${fps.toFixed(0)}${renderer.xr.isPresenting && !emulated ? '' : ' (plafonné par l’écran)'}`,
    ];
    if (bench) {
      const eye = Math.round(FRAME_EYE_PX * xrScale);
      lines.push(`rendu : 2 × ${eye}² px (scale ${xrScale})`);
    }
    lines.push(`itérations : ${uniforms.uSteps.value} / ${maxSteps}`);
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
  renderer.setAnimationLoop((timeMs: number, frame?: XRFrame) => {
    const seconds = timeMs / 1000;
    const dt = lastTime ? Math.min(0.1, seconds - lastTime) : 0;
    const intervalMs = dt * 1000;
    lastTime = seconds;

    if (centerPending && frame) {
      const space = renderer.xr.getReferenceSpace();
      const pose = space && frame.getViewerPose(space);
      if (pose) {
        const p = pose.transform.position;
        uniforms.uCenter.value.set(p.x, p.y, p.z);
        centerPending = false;
      }
    }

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
      const measured = gpu.length ? Math.max(...gpu) : timer.available ? 0 : intervalMs;
      if (measured > 0) uniforms.uSteps.value = quality.update(measured, budgetMs, dt);
    }

    // Banc d'essai : tour complet en ~20 s pour mesurer le pire cas, sauf si on tient la vue.
    if (bench && !dragging) camera.rotation.y += dt * 0.31;

    uniforms.uTime.value = seconds * speed;
    sound.update(seconds);

    if (syncBench) timer.beginSync();
    else timer.begin();
    if (renderer.xr.isPresenting || view === 'mono') renderer.render(scene, camera);
    else if (anaglyph) anaglyph.render(scene, camera);
    else renderStereo(view === 'cross');
    if (syncBench) {
      const ms = timer.endSync();
      if (autoEnabled) uniforms.uSteps.value = quality.update(ms, budgetMs, dt);
    } else timer.end();

    updateHud(timeMs, budgetMs);
  });
}

void main();
