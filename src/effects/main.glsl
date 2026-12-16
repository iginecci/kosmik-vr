// Pied commun à tous les effets. Placé après le code de l'effet, qui définit :
//   vec4 effect(vec3 ro, vec3 rd)  ->  rgb = couleur (fond compris), a = distance parcourue

void main() {
  vec3 rd = normalize(vRayDir);
  vec4 e = effect(vRayOrigin, rd);

  // Brume de transition : dépend de la distance, donc cohérente en stéréo.
  vec3 col = mix(background(rd), e.rgb, exp(-e.a * mistDensity()));
  col = col / (1.0 + col);

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
