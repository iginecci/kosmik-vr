// Géode fractale : une cathédrale de cristal autour du spectateur.
//
// Fractal kaléidoscopique (KIFS) de la famille de l'éponge de Menger. À chaque
// niveau, l'espace est replié dans un domaine fondamental du cube (48 copies
// miroir), légèrement tourné, puis agrandi trois fois. La torsion entre deux
// niveaux brise les cubes en éclats de cristal. Elle évolue très lentement : les
// facettes glissent et se réorganisent de quelques cm/s, mais l'ensemble ne se
// déplace jamais d'un bloc, car chaque copie miroir bouge en sens inverse de sa
// voisine.
//
// La diagonale du cube est verticale : sous les pieds et au-dessus de la tête,
// un sommet de cristal (une coupe), jamais l'ouverture d'un tunnel sur le vide.
//
// Replis et tri sont des isométries par morceaux, la torsion une rotation ; seul
// l'agrandissement change les distances, et la division finale le compense. Le
// champ est 1-lipschitzien : on avance à pas plein (le gyroïde avance à 0,55).
// À l'intérieur de la matière, en revanche, ce n'est pas une distance signée
// (voir le calcul de la normale).

uniform float uHue;   // décalage de teinte dans la gamme froide
uniform float uTwist; // torsion entre deux niveaux, en radians : 0 = éponge droite, ~0,4 = éclats

const float CLEAR_RADIUS = 1.3; // bulle vide autour de la tête : rien ne traverse le visage
const float SIZE = 7.5;         // demi-largeur de la géode, en mètres ; premières parois à ~3,5 m
const int LEVELS = 4;           // plus petits cristaux : 2 × SIZE / 3^4 ≈ 19 cm
// Toute la géode tient dans 1,74 × SIZE ≈ 13 m autour du centre, quelle que soit
// la torsion, plus 1,3 m si la tête s'est écartée du centre.
const float MAX_DIST = 14.5;

// Repère de la géode : la diagonale (1,1,1) du cube pointe vers le haut du monde.
const mat3 ORIENT = mat3(
  0.70711, -0.70711, 0.0,
  0.57735, 0.57735, 0.57735,
  -0.40825, -0.40825, 0.81650
);

const vec3 LIGHT = vec3(0.333, 0.833, 0.442); // normalisé : lumière fixe dans le monde, venue d'en haut
const vec3 GOLD = vec3(1.0, 0.62, 0.18);

// Torsion entre niveaux : identique pour tous les pixels, mais recalculée par
// chaque pixel, une seule fois, au début d'effect().
mat3 gTwist;

mat3 rotXY(float ax, float ay) {
  float cx = cos(ax), sx = sin(ax), cy = cos(ay), sy = sin(ay);
  return mat3(1.0, 0.0, 0.0, 0.0, cx, sx, 0.0, -sx, cx) * mat3(cy, 0.0, -sy, 0.0, 1.0, 0.0, sy, 0.0, cy);
}

// Bleu profond → cyan → violet → bleu profond : une boucle sans couture.
vec3 mineral(float x) {
  const vec3 deep = vec3(0.02, 0.06, 0.34);
  const vec3 cyan = vec3(0.04, 0.48, 0.72);
  const vec3 violet = vec3(0.32, 0.08, 0.62);
  float k = fract(x) * 3.0;
  vec3 c = mix(deep, cyan, smoothstep(0.0, 1.0, k));
  c = mix(c, violet, smoothstep(1.0, 2.0, k));
  return mix(c, deep, smoothstep(2.0, 3.0, k));
}

// q : coordonnées locales (1 = SIZE mètres), centrées sur la tête.
// Renvoie la distance en unités locales ; trap (piège d'orbite) distingue les cristaux.
float sponge(vec3 q, out vec3 trap) {
  float s = 1.0;
  trap = vec3(1e3);
  for (int i = 0; i < LEVELS; i++) {
    q = abs(q);
    // Tri x ≥ y ≥ z : repli dans le domaine fondamental du cube.
    q.xy = vec2(max(q.x, q.y), min(q.x, q.y));
    q.xz = vec2(max(q.x, q.z), min(q.x, q.z));
    q.yz = vec2(max(q.y, q.z), min(q.y, q.z));
    q = gTwist * q;
    q.xy = 3.0 * q.xy - 2.0;
    q.z = 1.0 - abs(3.0 * q.z - 1.0); // repli miroir, continu (pas de saut de distance)
    s *= 3.0;
    trap = min(trap, abs(q));
  }
  // Les plus petits cristaux s'épaississent un peu avec les graves (≈ 1 cm) : la dentelle respire.
  vec3 b = abs(q) - (1.0 + 0.12 * uBass);
  return (length(max(b, 0.0)) + min(max(b.x, max(b.y, b.z)), 0.0)) / s;
}

float map(vec3 p, out vec3 trap) {
  vec3 rel = p - uCenter;
  float d = sponge(ORIENT * rel / SIZE, trap) * SIZE;
  return max(d, CLEAR_RADIUS - length(p - viewer()));
}

float mapOnly(vec3 p) {
  vec3 unused;
  return map(p, unused);
}

// Normale par quatre sondes en tétraèdre (à √3·eps du point). Les mêmes sondes
// donnent la courbure (laplacien × eps) : positive près d'une arête saillante,
// négative près d'un creux, nulle sur une facette plane. d0 = champ au point.
vec3 calcNormal(vec3 p, float eps, float d0, out float curv) {
  const vec2 k = vec2(1.0, -1.0);
  float a = mapOnly(p + k.xyy * eps);
  float b = mapOnly(p + k.yyx * eps);
  float c = mapOnly(p + k.yxy * eps);
  float d = mapOnly(p + k.xxx * eps);
  curv = (a + b + c + d - 4.0 * d0) / eps;
  return normalize(k.xyy * a + k.yyx * b + k.yxy * c + k.xxx * d);
}

vec4 effect(vec3 ro, vec3 rd) {
  // Torsion qui dérive sur plusieurs minutes (périodes de 5 et 6 min).
  gTwist = rotXY(uTwist * (0.8 + 0.2 * sin(0.021 * uTime)), 0.5 * uTwist * cos(0.017 * uTime));

  float far = mistFar(MAX_DIST);
  float t = 0.0;
  float d = 1.0;
  float glow = 0.0;
  bool hit = false;

  for (int i = 0; i < uSteps; i++) {
    d = mapOnly(ro + rd * t);
    // Un dernier pas, gratuit, ramène le point au ras de la surface : le liseré
    // doré ne dépend plus de la hauteur d'arrêt, qui diffère d'un œil à l'autre.
    if (d < 0.0005 + 0.0012 * t) { t += d; hit = true; break; }
    // Pondéré par la longueur du pas : le halo ne dépend pas du nombre d'itérations.
    glow += 0.2 * min(d, 0.25) / (1.0 + 200.0 * d * d);
    t += d;
    if (t > far) break;
  }
  // Rayon à court d'itérations (rasant, ou qualité auto au plus bas) : on le
  // traite comme touché plutôt que d'afficher un trou différent dans chaque œil.
  if (!hit && t < far && d < 0.02 * t) hit = true;

  vec3 bg = background(rd);
  vec3 col = bg;
  float hue = uHue + 0.006 * uTime; // dérive de teinte très lente (~170 s par tour), jamais de clignotement

  if (hit) {
    vec3 p = ro + rd * t;
    vec3 trap;
    float d0 = map(p, trap);

    // Normale et courbure se mesurent hors de la matière : à l'intérieur, la face
    // commune de deux cristaux jointifs vaut 0 au lieu d'être négative, ce qui
    // dessinerait de faux liserés. Une première normale sert à s'écarter de 2 eps
    // (les sondes, à √3 eps, restent dehors même si elle penche de 20°).
    // Le liseré obtenu fait ~2 à 3 eps : ~2,5 cm à 3,5 m, ~5 cm à 10 m (≥ 5 pixels).
    float eps = 0.004 + 0.0012 * t;
    float curv;
    vec3 n = calcNormal(p, eps, d0, curv);
    vec3 po = p + n * (2.0 * eps);
    n = calcNormal(po, eps, mapOnly(po), curv);

    // Occlusion géométrique (deux sondes le long de la normale), identique pour les deux yeux.
    float ao = clamp(1.0 - 2.0 * ((0.15 - mapOnly(p + n * 0.15)) + 0.5 * (0.5 - mapOnly(p + n * 0.5))), 0.0, 1.0);

    float diff = max(dot(n, LIGHT), 0.0);
    float fill = 0.5 - 0.5 * n.y; // rebond froid venu d'en bas
    float spec = pow(max(dot(n, normalize(LIGHT - rd)), 0.0), 80.0);
    float fres = pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
    // Arêtes saillantes en or ; l'or s'éteint au loin, où le liseré deviendrait
    // trop fin pour un seul échantillon par pixel et fourmillerait.
    float edge = smoothstep(0.06, 0.35, curv) * (1.0 - smoothstep(7.0, 13.0, t));
    float crease = smoothstep(0.15, 0.6, -curv); // creux entre deux cristaux

    // Teinte par cristal (piège d'orbite) et par facette (orientation) : un éclat de gemme.
    float tone = 0.35 * dot(trap, vec3(0.5, 0.3, 0.2)) + 0.12 * dot(n, vec3(0.6, 0.3, -0.4)) + hue;
    vec3 base = mineral(tone);
    col = base * (0.03 + 0.8 * diff * diff + 0.12 * fill) * ao;
    col += vec3(0.75, 0.9, 1.0) * 0.6 * spec * ao;
    // Liserés dorés sur les arêtes qui prennent la lumière. Les cloches les avivent
    // modérément (+35 %) : l'or couvre une part notable de l'image.
    col += GOLD * (0.9 * edge * (0.3 + 0.7 * diff) * (1.0 + 0.35 * uShimmer) + 0.08 * fres) * (0.4 + 0.6 * ao);
    // Lumière intérieure : les creux et fissures profondes luisent, un peu plus avec les graves.
    col += 0.16 * (0.8 + 0.2 * uBass) * max(1.0 - ao, 0.6 * crease) * mineral(hue + 0.45);
    col = mix(bg, col, exp(-0.045 * t));
  } else {
    t = far;
  }

  // Halo près des cristaux, qui suit l'intensité d'ensemble de la musique.
  col += 0.25 * (0.6 + 0.8 * uEnergy) * glow * mineral(hue + 0.33);
  return vec4(col, t);
}
