# Kosmik — démo VR immersive

Expérience contemplative de 5 à 10 minutes pour le Steam Frame (PC VR en
streaming via SteamVR), façon « Ayahuasca – Kosmik Journey ». Pas de gameplay.
La bande-son est **composée par nous, en code** (Web Audio). L'image suit une
**partition calée sur la musique** et réagit au son.

Stack : WebXR + Three.js + TypeScript + GLSL, servi par Vite. Dépôt **public**
`iginecci/kosmik-vr` ; chaque push sur `main` déploie
https://iginecci.github.io/kosmik-vr/ (GitHub Pages). Le casque est chez un ami : presque tout se développe et
se vérifie sans casque.

## Contraintes, à respecter dans chaque changement

1. **Vraie stéréo.** Tout effet part des rayons de chaque œil
   (`src/shaders/stereoRay.vert.glsl`, à réutiliser tel quel). Rien de plaqué en
   espace écran : pas de bruit, de tramage ni de masque en coordonnées d'écran.
   L'éclairage est fixe dans le monde.
2. **90 images/s, deux yeux.** Budget 11,1 ms. Leviers : `?scale`, itérations
   (`uSteps`, qualité automatique dans `src/perf.ts`), brume qui raccourcit la
   distance de marche. Un seul effet raymarché rendu à la fois.
3. **Confort.** Le spectateur **voyage** dans chaque tableau (choix de
   l'utilisateur) et reste libre de bouger la tête : champs `travel` (voyage
   droit, éventuellement en hélice : `spiral`) ou `route` (parcours en ligne
   brisée aux coins arrondis sans à-coup) de `src/score.ts`, appliqués aux
   rayons par `uTravel`. Le voyage suit `TRAVEL_LIMITS`, vérifiées au
   chargement sur la trajectoire réelle : vitesse ≤ 0,8 m/s, mise en route et
   arrêt en 10 s ; voyage droit ou hélice : accélération ≤ 0,12 m/s², virage
   apparent ≤ 3 °/s (la direction du déplacement ne tourne pas plus vite) ;
   parcours : 0,25 m/s² et 20 °/s, plafonds relevés à la demande de
   l'utilisateur pour les virages vifs de l'archipel (« plus vif ») : ne pas
   les relever davantage sans son accord. Jamais de
   rotation de la vue (pas de lacet, pas de roulis) ; l'anneau au sol voyage
   avec le spectateur comme repère. `?still` le supprime (mode confort). Bulle
   vide d'au moins 1,3 m autour du spectateur (`viewer()` dans
   `common.glsl`, pas `uCenter`). Pas de clignotement : aucune variation
   rapide de la luminosité globale, y compris via la réaction au son.
   Transitions lentes, par la brume (`uPresence`).
4. **Son.** Moitié de l'immersion. Spatialisé (HRTF), sans clic ni saturation.

## Claude n'entend pas

Ne jamais affirmer qu'une musique « sonne bien ». Toute section musicale passe
par le rendu mesuré (crête, volume moyen, spectre) et c'est l'utilisateur qui
juge à l'écoute, au studio.

## Commandes

```powershell
npm run dev        # http://localhost:5173, rechargement à chaud
npm run build      # vérification des types + build
npm run typecheck
npm run check:clearance   # dégagement des voyages dans la géode (copie JS du champ)
```

`check:clearance` est à relancer après tout changement de parcours, de durée
ou de paramètres d'un tableau qui utilise la géode, ou de son champ
(`tools/clearance.ts` en tient une copie à mettre à jour avec le shader).

Node, Git et gh sont installés mais absents du PATH des shells déjà ouverts :
préfixer avec
`$env:Path = "C:\Program Files\nodejs;C:\Program Files\Git\cmd;C:\Program Files\GitHub CLI;$env:Path"`.

## Vérifier sans casque

| URL | Sert à |
|---|---|
| `?t=75` | Démarrer la partition à 75 s (se combine avec tout le reste) |
| `?view=sbs` / `cross` / `anaglyph` | Contrôler la stéréo |
| `?still` | Sans voyage : le spectateur reste immobile dans chaque tableau |
| `?emulate` | Casque simulé (IWER) : vrai chemin WebXR |
| `?bench` | Rendu à la résolution du Steam Frame + temps GPU |
| `?studio` | Studio musical : transport, boucle, muet/solo, vumètre, carte des sources, rendu mesuré |
| `?studio&image=0` | Studio sans image (léger, idéal dans l'aperçu intégré) |
| `?studio&image=0&measure=trame` | Mesure un tableau dès le chargement (`measure=all` : toute la pièce) |

Clavier (hors VR) : Espace = pause, ←/→ = ±5 s, Début = retour à 0.

L'aperçu intégré à Claude **n'a pas de GPU** (rendu logiciel, ~7 images/s) :
il sert à vérifier que ça s'affiche sans erreur, jamais la performance. Les
chiffres de performance viennent du Chrome de l'utilisateur.

## Architecture

- `src/clock.ts` : horloge maîtresse, calée sur l'horloge audio. Tout ce qui
  dépend du temps lit `clock.tick()`, jamais `performance.now()` ni le temps
  de la boucle de rendu.
- `src/score.ts` : la partition (sections, durées, effet, paramètres, brume).
- `src/effects/` : un effet = un fichier GLSL qui définit
  `vec4 effect(vec3 ro, vec3 rd)` (couleur, distance). `common.glsl` fournit les
  uniformes, le fond et la brume ; `main.glsl` applique la brume et la sortie.
  Enregistrer l'effet dans `src/effects/index.ts`. Un effet dont les premières
  surfaces sont loin y déclare `mistReach` (2 = deux fois plus loin que le
  gyroïde) : sinon il émerge de la brume trop brusquement.
  Un effet borné ou percé de couloirs aligne ses espaces libres sur le trajet
  grâce à `uTravelAnchor` (ancre du voyage : origine d'un parcours, arrivée
  d'un voyage droit) et `uTravelFrame` (repère du voyage) : la bulle ne doit
  jamais découper la matière.
  Effets : `gyroid` (treillis organique), `geode` (archipel de cubes de
  cristal KIFS séparés par du vide ; le parcours de « trame » y plonge trois
  fois, de centre de cube en centre de cube, le long des tunnels).
- `src/reactive.ts` : pont son → image. Trois signaux 0–1 (`uBass`, `uEnergy`,
  `uShimmer`), calculés d'avance à partir des notes (pas d'analyse du son),
  lissés, à vitesse de variation plafonnée (`CAPS`). Dans un effet, ils font
  respirer les formes et la lumière ; ils ne modulent jamais fortement la
  luminosité de toute l'image. Ne pas contourner `CAPS`.
- `src/main.ts` : scène, modes d'aperçu, boucle.
- `src/music/` : le moteur musical, qui tourne aussi hors ligne
  (`BaseAudioContext`).
  - `engine.ts` : ordonnanceur à anticipation (1 s), voix, bus, réverbération
    et écho (`bus.ts`), spatialisation. Il suit l'horloge par `TimeMap` : sauts,
    pauses et entrée en VR éteignent tout en 0,4 s, puis les notes en cours
    reprennent et la sortie générale remonte en 2 s.
  - `instruments.ts` : `drone`, `pad`, `bell`, `sub`, `air`, en synthèse pure.
  - `types.ts` : le format d'une section. `sections/*.ts` : une section par
    fichier, enregistrée dans `sections/index.ts` et reliée à un tableau par le
    champ `music` de `src/score.ts` (obligatoire).
  - `space.ts` : les sources spatiales (10 au plus) et leurs trajectoires.
  - `timeline.ts` : toutes les notes de la pièce, validées et triées.
  - `measure.ts` : le rendu mesuré. `studio.ts` : le studio (`?studio`).
- `src/perf.ts`, `src/emulator.ts` : mesure GPU, qualité auto, casque simulé.

**Spatialisation.** Les sources sont encodées en ambisonie d'ordre 1, puis
décodées sur 8 haut-parleurs virtuels fixes (sommets d'un cube), chacun rendu
par un `PannerNode` HRTF immobile. La rotation de la tête ne change que les
gains du décodeur. Le son suit la rotation de la tête, pas sa translation.

**Composer.** L'agent `compositeur` (`.claude/agents/compositeur.md`) écrit les
sections, lance le rendu mesuré et rapporte les chiffres (crête, LUFS, montée,
spectre, clics possibles). Seuils dans `LIMITS` (`src/music/measure.ts`).

## Pièges connus

- IWER : utiliser `device.installDevUI(DevUI)` (pas `new DevUI`), et régler
  `device.ipd` **après**, car l'interface le remet à zéro.
- PowerShell 5.1 : `Set-Content` et `Get-Content -Raw` cassent l'UTF-8. Modifier
  les fichiers avec les outils d'édition, pas avec PowerShell.
- Messages de commit accentués : les écrire dans un fichier puis `git commit -F`.
- GLSL ES : `half` est un mot réservé.
- GitHub Pages ne se déploie que si le dépôt est public (voir le README) : le
  repasser en privé coupe le site.
- Web Audio, Chrome : un `PannerNode` HRTF dont la direction change (source
  qui bouge ou tête qui tourne) crépite, environ 35 dB sous le signal, quelle
  que soit la méthode d'automatisation. D'où l'ambisonie sur haut-parleurs
  fixes : ne jamais déplacer un panoramique HRTF.
- Deux oscillateurs de même niveau légèrement désaccordés battent et
  s'annulent : pulsation de volume. Les voix d'unisson ont des poids inégaux
  (`UNISON`, `instruments.ts`).
- Le son ne démarre qu'après un clic ou une touche (politique des navigateurs).
- `preview_start` peut annoncer le port 5174 : Vite reste sur 5173.

## Organisation

Une session par étape ou par tableau. Plan en cours :
`C:\Users\Laurent\.claude\plans\un-audit-de-cette-generic-cake-of-2e1d27c8-9bb4-48c4-98d5-3988875df545.md`.
Agents dans `.claude/agents/` : `revue-confort`, `revue-shader`, à lancer sur
chaque nouvel effet ou transition ; `compositeur`, pour chaque section
musicale.
