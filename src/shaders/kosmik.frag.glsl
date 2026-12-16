// Premier effet : treillis organique (gyroïde déformé) replié en mandala autour
// de l'axe vertical du spectateur. Tout est exprimé en mètres, en espace monde.

uniform float uTime;   // secondes, déjà multipliées par la vitesse
uniform int uSteps;    // budget d'itérations de raymarching
uniform float uFold;   // nombre de secteurs du mandala
uniform vec3 uCenter;  // position de la tête au démarrage (point d'appui)

varying vec3 vRayOrigin;
varying vec3 vRayDir;

const float PI = 3.14159265359;
const float CLEAR_RADIUS = 1.3; // bulle vide autour de la tête : rien ne traverse le visage
const float MAX_DIST = 24.0;

vec3 palette(float t) {
  return 0.5 + 0.5 * cos(6.28318 * (vec3(1.0, 0.9, 0.8) * t + vec3(0.02, 0.35, 0.62)));
}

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

  float d = (abs(g1) - 0.1) / 1.4;   // paroi mince qui suit la surface du gyroïde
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

void main() {
  vec3 ro = vRayOrigin;
  vec3 rd = normalize(vRayDir);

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
    if (t > MAX_DIST) break;
  }

  vec3 bg = mix(vec3(0.01, 0.0, 0.03), vec3(0.05, 0.01, 0.08), 0.5 + 0.5 * rd.y);
  vec3 col = bg;
  float hue = 0.02 * uTime; // cycle de couleur lent (~50 s), jamais de clignotement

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
    col += 0.6 * fres * palette(0.08 * r + hue + 0.5);
    col = mix(bg, col, exp(-0.11 * t));
  }

  col += 0.25 * glow * palette(hue + 0.25);
  col = col / (1.0 + col);

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
