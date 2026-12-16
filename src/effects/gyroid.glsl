// Treillis organique : gyroïde déformé, ajouré en rubans, replié en mandala
// autour de l'axe vertical du spectateur.

uniform float uFold; // nombre de secteurs du mandala
uniform float uHue;  // décalage de teinte du tableau

const float CLEAR_RADIUS = 1.3; // bulle vide autour de la tête : rien ne traverse le visage
const float MAX_DIST = 24.0;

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
  d = max(d, CLEAR_RADIUS - length(p - uCenter));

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
  bool hit = false;
  int used = 0;

  for (int i = 0; i < uSteps; i++) {
    used = i;
    float d = map(ro + rd * t, detail);
    if (d < 0.0005 + 0.0015 * t) { hit = true; break; }
    glow += 0.02 / (1.0 + 40.0 * d * d);
    t += d;
    if (t > far) break;
  }

  vec3 bg = background(rd);
  vec3 col = bg;
  float hue = 0.02 * uTime + uHue; // cycle de couleur lent (~50 s), jamais de clignotement

  if (hit) {
    vec3 p = ro + rd * t;
    vec3 n = calcNormal(p, 0.001 + 0.001 * t);
    float r = length(p - uCenter);

    // Lumière fixe dans le monde : cohérente entre les deux yeux.
    float diff = 0.5 + 0.5 * dot(n, normalize(vec3(0.3, 0.8, 0.4)));
    float fres = pow(1.0 - max(dot(n, -rd), 0.0), 3.0);
    float ao = 1.0 - 0.7 * float(used) / float(uSteps);

    vec3 base = palette(0.35 * detail + 0.08 * r + hue);
    col = base * (0.08 + 0.92 * diff * diff) * ao;
    // Les cloches et les aigus ravivent les reflets en bord de forme.
    col += 0.6 * (1.0 + 1.2 * uShimmer) * fres * palette(0.08 * r + hue + 0.5);
    col = mix(bg, col, exp(-0.11 * t));
  } else {
    t = far;
  }

  // Le halo suit l'intensité d'ensemble de la musique.
  col += 0.25 * (0.6 + 0.8 * uEnergy) * glow * palette(hue + 0.25);
  return vec4(col, t);
}
