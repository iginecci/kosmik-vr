// Treillis organique : gyroïde déformé, ajouré en rubans, replié en mandala
// autour de l'axe vertical du spectateur.

uniform float uFold; // nombre de secteurs du mandala
uniform float uHue;  // décalage de teinte du tableau

const float CLEAR_RADIUS = 1.3; // bulle vide autour de la tête : rien ne traverse le visage
const float MAX_DIST = 24.0;
// Réglés pour garder la luminosité d'avant (mesurée à 64 itérations).
const float AO_K = 1.5;    // force de l'occlusion
const float GLOW_K = 0.1;  // intensité du halo

float gyr(vec3 p) {
  return dot(sin(p), cos(p.zxy));
}

// Symétrie miroir par secteurs angulaires autour de l'axe vertical.
vec3 foldSpace(vec3 p) {
  vec3 q = p - uCenter;
  float seg = PI / uFold;
  float a = atan(q.z, q.x);
  a = abs(mod(a + seg, 2.0 * seg) - seg);
  q.xz = length(q.xz) * vec2(cos(a), sin(a));
  return q;
}

float map(vec3 p, out float detail) {
  vec3 q = foldSpace(p);
  float t = uTime * 0.1;

  float g1 = gyr(q * 1.4 + vec3(t, -0.7 * t, 0.5 * t));
  detail = gyr(q * 4.2 + vec3(-1.3 * t, t, 0.8 * t) + 0.8 * g1);
  float g2 = gyr(q.yzx * 2.9 + vec3(0.6 * t, 0.9 * t, -t));

  // Paroi mince qui suit la surface du gyroïde ; elle s'épaissit avec les graves.
  float d = (abs(g1) - (0.1 + 0.035 * uBass)) / 1.4;
  d = max(d, (0.15 - g2) / 2.9);     // ajourée par un second gyroïde : rubans entrelacés
  d -= 0.025 * detail;               // relief organique
  d = max(d, CLEAR_RADIUS - length(p - viewer()));

  return d * 0.55; // le champ n'est pas une vraie distance : on avance prudemment
}

float mapOnly(vec3 p) {
  float unused;
  return map(p, unused);
}

vec3 calcNormal(vec3 p, float eps) {
  const vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * mapOnly(p + k.xyy * eps) +
    k.yyx * mapOnly(p + k.yyx * eps) +
    k.yxy * mapOnly(p + k.yxy * eps) +
    k.xxx * mapOnly(p + k.xxx * eps)
  );
}

vec4 effect(vec3 ro, vec3 rd) {
  float far = mistFar(MAX_DIST);
  float t = 0.0;
  float detail = 0.0;
  float glow = 0.0;
  float d = 1.0;
  bool hit = false;

  for (int i = 0; i < uSteps; i++) {
    d = map(ro + rd * t, detail);
    if (d < 0.0005 + 0.0015 * t) { hit = true; break; }
    // Pondéré par la longueur du pas : le halo ne dépend pas du nombre d'itérations.
    glow += GLOW_K * min(d, 0.3) / (1.0 + 40.0 * d * d);
    t += d;
    if (t > far) break;
  }
  // Rayon à court d'itérations (qualité auto basse) : s'il approche d'une surface,
  // on la montre quand même, fondue vers le fond selon l'écart restant, plutôt
  // qu'un trou dont l'étendue changerait avec le nombre d'itérations.
  float cover = hit ? 1.0 : (t < far ? 1.0 - smoothstep(0.005 * t, 0.03 * t, d) : 0.0);

  vec3 bg = background(rd);
  vec3 col = bg;
  float hue = 0.02 * uTime + uHue; // cycle de couleur lent (~50 s), jamais de clignotement

  if (cover > 0.0) {
    vec3 p = ro + rd * t;
    vec3 n = calcNormal(p, 0.001 + 0.001 * t);
    float r = length(p - uCenter);

    // Lumière fixe dans le monde : cohérente entre les deux yeux.
    float diff = 0.5 + 0.5 * dot(n, normalize(vec3(0.3, 0.8, 0.4)));
    float fres = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
    // Occlusion géométrique : deux sondes le long de la normale (le champ est
    // ramené à une distance en retirant le facteur de prudence 0,55). Elle ne
    // dépend pas du nombre d'itérations : la qualité auto ne change pas la lumière.
    float ao = clamp(1.0 - AO_K * ((0.12 - mapOnly(p + n * 0.12) / 0.55) + 0.5 * (0.4 - mapOnly(p + n * 0.4) / 0.55)), 0.3, 1.0);

    vec3 base = palette(0.35 * detail + 0.08 * r + hue);
    col = base * (0.08 + 0.92 * diff * diff) * ao;
    // Les cloches et les aigus ravivent les reflets en bord de forme.
    col += 0.6 * (1.0 + 1.2 * uShimmer) * fres * palette(0.08 * r + hue + 0.5);
    col = mix(bg, col, cover * exp(-0.11 * t));
  } else {
    t = far;
  }

  // Le halo suit l'intensité d'ensemble de la musique.
  col += 0.25 * (0.6 + 0.8 * uEnergy) * glow * palette(hue + 0.25);
  return vec4(col, t);
}
