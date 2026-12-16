# Kosmik — démo VR contemplative

Expérience WebXR contemplative : un treillis organique raymarché, replié en
mandala autour du spectateur, sur une musique composée en code (Web Audio) et
spatialisée. Pas de gameplay, aucun déplacement forcé.

Stack : Three.js + TypeScript + shaders GLSL, servie par Vite. Testée pour le
Steam Frame en streaming PC VR (SteamVR), fonctionne avec tout casque OpenXR.

## Voir la démo dans le casque (chez l'ami)

Le dépôt est privé : GitHub Pages ne se déploie pas tant qu'il ne passe pas en
public. Deux options :

- **Le rendre public la veille** (`gh repo edit --visibility public
  --accept-visibility-change-consequences`), puis activer Pages
  (Settings → Pages → Source : GitHub Actions). Le site est alors à
  `https://iginecci.github.io/kosmik-vr/`.
- **Le garder privé** : sur le PC de l'ami, installer Node.js LTS et Git, se
  connecter (`gh auth login`), cloner, puis `npm install` et `npm run dev`, et
  ouvrir http://localhost:5173.

Avec le site publié, rien à installer :

1. Lancer **SteamVR** avec le casque connecté (streaming PC VR).
2. Vérifier que SteamVR est le **runtime OpenXR actif** :
   SteamVR → Paramètres → OpenXR → « Définir SteamVR comme runtime OpenXR ».
3. Ouvrir l'URL GitHub Pages du dépôt dans **Chrome** (ou Edge) sur le PC.
4. Cliquer sur **ENTER VR** en bas de la page.

Si le bouton affiche « VR NOT SUPPORTED » : SteamVR n'est pas lancé, ou n'est
pas le runtime OpenXR actif (point 2).

## Réglages par l'URL

| Paramètre | Effet | Défaut |
|---|---|---|
| `t` | Instant de départ dans la partition, en secondes | 0 |
| `scale` | Résolution de rendu en VR (0.3–1.5) | 0.8 |
| `steps` | Itérations max de raymarching (16–160) | 64 |
| `auto=0` | Désactive la qualité automatique | activée |

Hors VR, au clavier : Espace = pause, ←/→ = ±5 s, Début = retour à 0.
Les paramètres propres à chaque tableau (secteurs du mandala, teinte, vitesse)
se règlent dans la partition, `src/score.ts`.

Exemple, si ça saccade : `…/?scale=0.6&steps=48`.

La qualité automatique baisse les itérations dès qu'une image dépasse le budget
(11,1 ms à 90 Hz). La résolution, elle, est fixée à l'entrée en VR : pour la
changer, modifier `scale` puis recharger la page.

## Aperçus sans casque

| URL | Usage |
|---|---|
| `?` | Vue mono, glisser à la souris pour regarder autour |
| `?view=sbs` | Deux yeux côte à côte (vision parallèle) |
| `?view=cross` | Deux yeux inversés (vision en yeux croisés) |
| `?view=anaglyph` | Lunettes rouge/cyan |
| `?emulate` | Casque simulé (IWER) : vrai chemin WebXR, bouton ENTER VR actif |
| `?bench` | Rendu à la résolution du Steam Frame (2 × 2160² × `scale`) avec chrono GPU, verdict 90 i/s |

Le bench fait un tour complet en ~20 s et affiche le pire temps GPU. Il mesure
le GPU de la machine qui l'exécute : relancer le bench sur le PC de l'ami pour
un chiffre qui compte.

## Studio musical

`?studio` ajoute un panneau d'écoute à la vue (se combine avec `t`, `view`…) ;
`?studio&image=0` l'affiche seul, sans rendu 3D. Le son démarre au premier clic.

- Transport : retour au début, ±5 s, lecture/pause, frise des tableaux
  cliquable, **Boucle** sur le tableau en cours.
- **M**/**S** : muet et solo par couche (bourdon, nappe, cloches…).
- Vumètre gauche/droite (crête et efficace, en dBFS).
- Carte des sources sonores vue de dessus, avec la direction du regard.
  Glisser la vue pour tourner la tête : avec des écouteurs, le son doit
  rester accroché au monde.
- **Rendu mesuré** : rend un tableau hors ligne (même moteur, mêmes notes),
  puis affiche la crête, le volume (LUFS), la montée la plus rapide, la
  répartition grave/médium/aigu, les clics possibles, un spectrogramme et la
  courbe de volume. `&measure=trame` ou `&measure=all` lance la mesure au
  chargement.

Les chiffres guident ; c'est l'écoute qui décide.

## Développer

Prérequis : Node.js LTS.

```powershell
npm install
npm run dev
```

Puis ouvrir http://localhost:5173. La page se recharge à chaque sauvegarde.
En développement, sans casque détecté, le casque simulé s'installe tout seul.

```powershell
npm run build   # vérification des types + build dans dist/
```

## Structure

- `src/clock.ts` : horloge maîtresse de la pièce, calée sur l'horloge audio.
- `src/score.ts` : la partition, c'est-à-dire la suite des tableaux et leurs
  transitions par la brume.
- `src/effects/` : les effets. `gyroid.glsl` est le premier (gyroïdes, repli en
  mandala, bulle vide de 1,3 m autour de la tête) ; `common.glsl` et `main.glsl`
  fournissent le fond, la brume et la sortie communs.
- `src/shaders/stereoRay.vert.glsl` : reconstruit origine et direction des rayons
  à partir des matrices de projection et de vue **de chaque œil** (vraie stéréo).
- `src/reactive.ts` : pont son → image. Les graves, l'intensité et les aigus de
  la musique font respirer les formes, le halo et les reflets.
- `src/main.ts` : scène, modes d'aperçu, boucle de rendu.
- `src/music/` : le moteur musical. Instruments en synthèse pure, ordonnanceur
  calé sur l'horloge, réverbération et écho, spatialisation (ambisonie d'ordre 1
  décodée sur 8 haut-parleurs virtuels HRTF), studio et rendu mesuré. Une
  section musicale par fichier dans `src/music/sections/`.
- `src/perf.ts` : chrono GPU et qualité automatique.
- `src/emulator.ts` : casque simulé.

## Confort

- Le monde évolue autour d'un point fixe : l'effet est centré une fois sur la
  tête à l'entrée en VR, puis ne bouge plus. Un anneau au sol sert de repère.
- Pas de clignotement : les couleurs tournent sur ~50 s, le motif dérive à
  quelques centimètres par seconde.
- Son : attaques en rampe. À chaque saut, pause ou entrée en VR, le son
  s'éteint en 0,4 s puis remonte en 2 s. Écrêteur doux en sortie, sources
  toujours à plus de 1,3 m de la tête.
