// Triangle plein écran dont les rayons sont reconstruits à partir des matrices
// de la caméra en cours de rendu. En WebXR, Three.js rend la scène une fois par
// œil et fournit projectionMatrix / viewMatrix de CET œil : chaque œil obtient
// donc sa propre origine et ses propres directions (vraie stéréo, projection
// asymétrique comprise).

varying vec3 vRayOrigin;
varying vec3 vRayDir; // non normalisé : l'interpolation linéaire reste exacte

void main() {
  // Point du plan proche (z NDC = -1), ramené en espace œil puis en espace monde.
  vec4 eye = inverse(projectionMatrix) * vec4(position.xy, -1.0, 1.0);
  mat3 eyeToWorld = transpose(mat3(viewMatrix));

  vRayDir = eyeToWorld * (eye.xyz / eye.w);
  vRayOrigin = -(eyeToWorld * viewMatrix[3].xyz);

  gl_Position = vec4(position.xy, 0.0, 1.0);
}
