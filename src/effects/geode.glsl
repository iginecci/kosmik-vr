// Géode fractale : un archipel de cathédrales de cristal, qu'on traverse.
//
// Fractal kaléidoscopique (KIFS) de la famille de l'éponge de Menger. À chaque
// niveau, l'espace est replié dans un domaine fondamental du cube (48 copies
// miroir), légèrement tourné, puis agrandi trois fois. La torsion entre deux
// niveaux brise les cubes en éclats de cristal. Elle évolue très lentement : les
// facettes glissent et se réorganisent de quelques cm/s, mais l'ensemble ne se
// déplace jamais d'un bloc, car chaque copie miroir bouge en sens inverse de sa
// voisine.
//
// Le cube de 20 m est répété en miroir dans les trois directions, un tous les
// uCell mètres : un archipel sans fin, séparé par du vide. Chaque cube est percé
// de tunnels de 6,7 m qui se croisent en son centre ; on y plonge par l'ouverture
// d'une face et on en ressort par une autre. Les axes des cubes sont ceux du
// parcours (uTravelFrame) et un centre de cube est à son origine (uTravelAnchor) :
// le parcours de src/score.ts va de centre en centre, le long des tunnels.
// Un tunnel garde ≥ 2,9 m libres autour de son axe, torsion comprise ; virages
// compris, le parcours de « trame » reste à ≥ 2,16 m de toute matière (bulle :
// 1,3 m). La torsion ne fait jamais déborder le cristal jusqu'au milieu du vide.
//
// Replis et tri sont des isométries par morceaux, la torsion une rotation ; seul
// l'agrandissement change les distances, et la division finale le compense. Le
// champ est 1-lipschitzien : on avance à pas plein (le gyroïde avance à 0,55).
// À l'intérieur de la matière, en revanche, ce n'est pas une distance signée
// (voir le calcul de la normale).

uniform float uHue;   // décalage de teinte dans la gamme froide
uniform float uTwist; // torsion entre deux niveaux, en radians : 0 = éponge droite, ~0,4 = éclats
uniform float uCell;  // période de l'archipel, en mètres (2 × SIZE = cubes jointifs, sans vide)

const float CLEAR_RADIUS = 1.3; // bulle vide autour du spectateur : rien ne traverse le visage
const float SIZE = 10.0;        // demi-largeur d'un cube, en mètres
const int LEVELS = 4;           // plus petits cristaux : 2 × SIZE / 3^4 ≈ 25 cm
// L'archipel est sans fin : on marche jusqu'ici, et tout se fond dans le fond
// sombre à partir de 60 % de cette distance (pas de coupure visible).
const float MAX_DIST = 28.0;

const vec3 LIGHT = vec3(0.333, 0.833, 0.442); // normalisé : lumière fixe dans le monde, venue d'en haut
const vec3 GOLD = vec3(1.0, 0.62, 0.18);

// Identiques pour tous les pixels, mais recalculés par chaque pixel, une seule
// fois, au début d'effect() (voir setup()).
mat3 gTwist;  // torsion entre niveaux
mat3 gFrame;  // colonnes : axes x, y, z du cube, en espace monde (orthonormés)
vec3 gOrigin; // centre d'un cube (un carrefour), en espace monde

// Fondu dans le fond sombre avec la distance, complet avant MAX_DIST : la mousse
// sans fin se perd dans la nuit au lieu de s'arrêter net. Appliqué aux surfaces
// et, pas à pas, au halo (sinon un anneau de halo cerne le fond de chaque tunnel).
float distFade(float t) {
  return exp(-0.045 * t) * (1.0 - smoothstep(0.6 * MAX_DIST, MAX_DIST, t));
}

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

// q : coordonnées du cube (1 = SIZE mètres), centrées sur son carrefour.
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
  // Les plus petits cristaux s'épaississent un peu avec les graves (≈ 1,5 cm) : la dentelle respire.
  vec3 b = abs(q) - (1.0 + 0.12 * uBass);
  return (length(max(b, 0.0)) + min(max(b.x, max(b.y, b.z)), 0.0)) / s;
}

float map(vec3 p, out vec3 trap) {
  vec3 q = ((p - gOrigin) * gFrame) / SIZE; // coordonnées dans le repère du cube
  // Répétition miroir, plans de miroir au milieu du vide : continue et
  // 1-lipschitzienne. Comme l'éponge est symétrique, le miroir est une simple
  // répétition, et le cube voisin n'est jamais plus près que le sien.
  float h = uCell / (2.0 * SIZE); // demi-période, en unités du cube
  q = abs(mod(q - h, 4.0 * h) - 2.0 * h) - h;
  float d = sponge(q, trap) * SIZE;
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
  vec3 n = vec3(0.0);
  float sum = 0.0;
  // Borne liée à un uniforme : la boucle n'est pas déroulée, et le champ n'est
  // copié qu'une fois dans le code compilé au lieu de quatre.
  for (int i = min(uSteps, 0); i < 4; i++) {
    // Sommets du tétraèdre : (1,−1,−1), (−1,−1,1), (−1,1,−1), (1,1,1).
    vec3 e = 2.0 * vec3(((i + 3) >> 1) & 1, (i >> 1) & 1, i & 1) - 1.0;
    float v = mapOnly(p + e * eps);
    n += e * v;
    sum += v;
  }
  curv = (sum - 4.0 * d0) / eps;
  return normalize(n);
}

void setup() {
  // Torsion qui dérive sur plusieurs minutes (périodes de 5 et 6 min). Le second
  // angle ne passe jamais par zéro (≥ 0,4 × sa valeur maximale) : sans lui, faces
  // et parois des tunnels deviendraient des plans exacts, qui fourmillent de loin
  // et coûtent cher aux rayons rasants. tools/clearance.ts en tient une copie.
  gTwist = rotXY(uTwist * (0.8 + 0.2 * sin(0.021 * uTime)), 0.5 * uTwist * (0.7 + 0.3 * cos(0.017 * uTime)));

  // Les cubes sont alignés sur le repère du parcours, un centre à son origine.
  gFrame = uTravelFrame;
  gOrigin = uCenter + uTravelAnchor;
}

vec4 effect(vec3 ro, vec3 rd) {
  setup();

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
    glow += distFade(t) * 0.2 * min(d, 0.25) / (1.0 + 200.0 * d * d);
    t += d;
    if (t > far) break;
  }
  // Rayon à court d'itérations (rasant, ou qualité auto au plus bas) : couvert
  // en douceur selon sa distance restante, plutôt que de basculer d'un seuil
  // entre surface et trou, à un endroit différent pour chaque œil.
  float cover = hit ? 1.0 : (t < far ? 1.0 - smoothstep(0.005 * t, 0.03 * t, d) : 0.0);

  vec3 bg = background(rd);
  vec3 col = bg;
  float hue = uHue + 0.006 * uTime; // dérive de teinte très lente (~170 s par tour), jamais de clignotement

  if (cover > 0.0) {
    vec3 p = ro + rd * t;

    // Normale et courbure se mesurent hors de la matière : à l'intérieur, la face
    // commune de deux cristaux jointifs vaut 0 au lieu d'être négative, ce qui
    // dessinerait de faux liserés. Une première normale sert à s'écarter de 2 eps
    // (les sondes, à √3 eps, restent dehors même si elle penche de 20°) ; sa
    // courbure ne sert pas.
    // Le liseré obtenu fait ~2 à 3 eps : ~2,5 cm à 3,5 m, ~5 cm à 10 m (3 à 5 pixels).
    float eps = 0.004 + 0.0012 * t;
    float curv;
    vec3 n = calcNormal(p, eps, 0.0, curv);
    vec3 po = p + n * (2.0 * eps);
    vec3 trap;
    n = calcNormal(po, eps, map(po, trap), curv);

    // Occlusion géométrique (deux sondes le long de la normale), identique pour les deux yeux.
    float ao = clamp(1.0 - 2.0 * ((0.15 - mapOnly(p + n * 0.15)) + 0.5 * (0.5 - mapOnly(p + n * 0.5))), 0.0, 1.0);

    float diff = max(dot(n, LIGHT), 0.0);
    float fill = 0.5 - 0.5 * n.y; // rebond froid venu d'en bas
    float spec = pow(max(dot(n, normalize(LIGHT - rd)), 0.0), 80.0);
    float fres = pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
    // Arêtes saillantes en or. L'or s'éteint au loin, où le liseré deviendrait
    // trop fin pour un seul échantillon par pixel et fourmillerait. Il est atténué
    // de moitié tout près : c'est le contraste le plus fort de l'image, et les
    // parois proches défilent à ~20 °/s pendant le voyage.
    float edge = smoothstep(0.06, 0.35, curv) * mix(0.5, 1.0, smoothstep(2.0, 5.0, t))
      * (1.0 - smoothstep(7.0, 13.0, t));
    // Creux entre deux cristaux : un liseré aussi fin que l'or, éteint au loin pour la même raison.
    float crease = smoothstep(0.15, 0.6, -curv) * (1.0 - smoothstep(10.0, 18.0, t));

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
    col = mix(bg, col, cover * distFade(t));
  } else {
    t = far;
  }

  // Halo près des cristaux, qui suit l'intensité d'ensemble de la musique (déjà
  // fondu pas à pas ; 0,28 compense ce fondu sur les parois proches).
  col += 0.28 * (0.6 + 0.8 * uEnergy) * glow * mineral(hue + 0.33);
  return vec4(col, t);
}
