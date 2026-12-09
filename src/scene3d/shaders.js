/** GLSL ES 3.00 kaynakları. */
export const SHADOW_VS = `#version 300 es
layout(location=0) in vec3 aPos;
uniform mat4 uLight, uModel;
void main(){ gl_Position = uLight * uModel * vec4(aPos,1.0); }`;
export const SHADOW_FS = `#version 300 es
precision mediump float; void main(){}`;

export const MAIN_VS = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNormal; layout(location=2) in vec3 aColor; layout(location=3) in float aMat;
uniform mat4 uVP, uModel;
out vec3 vPos; out vec3 vN; out vec3 vCol; flat out int vMat;
void main(){
  vec4 p = uModel * vec4(aPos,1.0);
  vPos = p.xyz; vN = mat3(uModel) * aNormal; vCol = aColor; vMat = int(aMat + 0.5);
  gl_Position = uVP * p;
}`;

const COMMON = `
uniform mat4 uLight; uniform highp sampler2DShadow uShadow; uniform float uTexel;
float shadowTap(vec3 p){
  vec3 q = (uLight * vec4(p,1.0)).xyz * 0.5 + 0.5;
  if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return 1.0;
  return texture(uShadow, vec3(q.xy, min(q.z, 1.0)));
}
vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.0,1.0); }
`;

export const MAIN_FS = `#version 300 es
precision highp float; precision highp int;
in vec3 vPos; in vec3 vN; in vec3 vCol; flat in int vMat;
out vec4 outColor;
uniform vec3 uSunDir, uSunCol, uSkyCol, uGroundCol, uEye, uFog;
uniform sampler2D uLightMap; uniform vec4 uLightRect;
uniform sampler2D uHeat; uniform vec4 uHeatRect; uniform float uHeatMix;
uniform float uExposure, uIndoorBoost, uGlass;
${COMMON}
const vec2 POISSON[8] = vec2[8](vec2(-.326,-.406),vec2(-.840,-.074),vec2(-.696,.457),vec2(-.203,.621),vec2(.962,-.195),vec2(.473,-.480),vec2(.519,.767),vec2(.185,-.893));
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
float shadowPCF(vec3 p, vec3 n){
  vec3 o = p + n * 0.018 + uSunDir * 0.012;
  vec3 q = (uLight * vec4(o,1.0)).xyz * 0.5 + 0.5;
  if (q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return 1.0;
  float a = hash(gl_FragCoord.xy) * 6.283, c = cos(a), s = sin(a), sum = 0.0;
  for (int i=0;i<8;i++){ vec2 d = mat2(c,s,-s,c) * POISSON[i] * uTexel * 1.7; sum += texture(uShadow, vec3(q.xy + d, min(q.z,1.0))); }
  return sum / 8.0;
}
// Çizgi deseni: mesafe büyüdükçe kaybolur (moire önleme)
float groove(float x, float w){ float f = abs(fract(x) - 0.5) * 2.0; float aa = fwidth(x) * 2.0 + 1e-4; return smoothstep(1.0 - w - aa, 1.0 - w + aa, f); }
vec3 surface(){
  vec3 c = vCol; vec2 p = vPos.xz;
  if (vMat == 1) {                                   // ahşap parke
    float row = floor(p.y / 0.14); float off = hash(vec2(row, 3.0)) * 1.3; float col = floor((p.x + off) / 1.3);
    float tone = hash(vec2(row, col)); float grain = noise(vec2(p.x * 3.0 + tone * 40.0, p.y * 60.0));
    c *= 0.86 + tone * 0.22 + grain * 0.08;
    float g = max(groove(p.y / 0.14, 0.02), groove((p.x + off) / 1.3, 0.003));
    float far = clamp(1.0 - fwidth(p.y) / 0.05, 0.0, 1.0);
    c *= 1.0 - 0.28 * g * far;
  } else if (vMat == 2 || vMat == 7) {               // seramik / taş
    float s = vMat == 2 ? 0.45 : 0.6; vec2 q = p / s; vec2 id = floor(q);
    c *= 0.95 + hash(id) * 0.07 + (vMat == 7 ? noise(p * 9.0) * 0.08 : 0.0);
    float g = max(groove(q.x, 0.014), groove(q.y, 0.014)), far = clamp(1.0 - fwidth(p.x) / 0.06, 0.0, 1.0);
    c *= 1.0 - 0.2 * g * far;
  } else if (vMat == 11) {                           // balkon kaplaması
    c *= 0.9 + hash(vec2(floor(p.y / 0.12), 1.0)) * 0.16; c *= 1.0 - 0.4 * groove(p.y / 0.12, 0.05) * clamp(1.0 - fwidth(p.y) / 0.05, 0.0, 1.0);
  } else if (vMat == 9 && vPos.y < 2.1) {            // ıslak hacim seramiği
    float u = abs(vN.x) > 0.5 ? vPos.z : vPos.x; vec2 q = vec2(u / 0.3, vPos.y / 0.3);
    c *= 0.97 + hash(floor(q)) * 0.05; c *= 1.0 - 0.13 * max(groove(q.x, 0.016), groove(q.y, 0.016)) * clamp(1.0 - fwidth(u) / 0.05, 0.0, 1.0);
  } else if (vMat == 4) c *= 0.97 + noise(vPos.xz * 30.0 + vPos.y * 27.0) * 0.05;
  else if (vMat == 8) c *= 0.92 + noise(vec2((vPos.x + vPos.z) * 28.0, vPos.y * 1.6)) * 0.14;
  else if (vMat == 5) c *= 0.95 + noise(p * 0.6) * 0.07 + noise(p * 5.0) * 0.04;
  return c;
}
void main(){
  if (vMat == 12) { outColor = vec4(vCol, 1.0); return; }
  vec3 N = normalize(vN), V = normalize(uEye - vPos);
  if (uGlass > 0.5) {
    float f = pow(1.0 - abs(dot(N, V)), 4.0);
    vec3 refl = uSkyCol * 1.1 + uSunCol * pow(max(dot(reflect(-V, dot(N,V) < 0.0 ? -N : N), uSunDir), 0.0), 600.0) * 3.0;
    outColor = vec4(aces(mix(vCol * uSkyCol, refl, 0.35 + f) * uExposure), 0.13 + 0.5 * f); outColor.rgb = pow(outColor.rgb, vec3(1.0/2.2)); return;
  }
  vec3 base = pow(surface(), vec3(1.7));
  float ndl = max(dot(N, uSunDir), 0.0);
  float sh = ndl > 0.0 && uSunDir.y > 0.0 ? shadowPCF(vPos, N) : 0.0;

  // Ortam ışığı: gün ışığı faktörü dokusu (pencereden uzaklaştıkça azalır)
  vec2 uv = (vPos.xz + N.xz * 0.16 - uLightRect.xy) / uLightRect.zw;
  vec3 lm = (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? vec3(1.0, 0.0, 1.0) : texture(uLightMap, uv).rgb;
  float df = lm.r * lm.r;
  float outdoor = smoothstep(0.35, 0.6, lm.r);
  float hemi = 0.5 + 0.5 * N.y;
  vec3 outAmb = mix(uGroundCol, uSkyCol, hemi) * mix(0.75, 1.0, df);
  float inL = 0.30 + 1.45 * pow(df, 0.42);
  float vert = N.y < 0.5 && N.y > -0.5 ? mix(0.80, 1.0, smoothstep(0.0, 0.35, vPos.y)) * mix(1.0, 0.9, smoothstep(2.2, 2.7, vPos.y)) : 1.0;
  float side = 1.0 + 0.05 * N.x - 0.06 * N.z;                  // komşu duvarlar ayrışsın
  vec3 inAmb = (mix(uSkyCol, vec3(1.04,1.0,0.94) * dot(uSkyCol, vec3(0.333)), 0.85) * inL * uIndoorBoost + uSunCol * vec3(1.0,0.85,0.66) * lm.g * 0.11) * vert * side * (N.y > 0.5 ? lm.b : N.y < -0.5 ? 0.86 : 1.0);
  vec3 amb = vMat == 5 ? mix(uSkyCol, vec3(dot(uSkyCol, vec3(0.333))), 0.55) : mix(inAmb, outAmb, outdoor);

  bool isFloor = N.y > 0.9 && vPos.y < 0.01 && vPos.y > -0.05;
  vec3 col;
  if (vMat == 6) col = vec3(0.016,0.028,0.037) * (0.8 + length(uSkyCol) * 0.4);     // kesit yüzeyi
  else col = base * (amb + uSunCol * ndl * sh);
  if (isFloor && uHeatMix > 0.0) {
    vec2 hv = (vPos.xz - uHeatRect.xy) / uHeatRect.zw;
    vec3 h = pow(texture(uHeat, hv).rgb, vec3(2.2));
    col = mix(col, h * (0.85 + 0.25 * sh * ndl) / uExposure, uHeatMix);
  }
  if (vMat == 5) col = mix(col, uFog, smoothstep(25.0, 85.0, length(vPos.xz - uLightRect.xy - uLightRect.zw * 0.5)));
  col = aces(col * uExposure);
  outColor = vec4(pow(col, vec3(1.0/2.2)), 1.0);
}`;

export const SHAFT_VS = `#version 300 es
layout(location=0) in vec4 aPos; uniform mat4 uVP; out vec3 vPos; out float vK;
void main(){ vPos = aPos.xyz; vK = aPos.w; gl_Position = uVP * vec4(aPos.xyz,1.0); }`;
export const SHAFT_FS = `#version 300 es
precision highp float; in vec3 vPos; in float vK; out vec4 outColor;
uniform vec3 uSunCol; uniform float uStrength;
${COMMON}
void main(){
  float s = shadowTap(vPos);
  if (s < 0.05) discard;
  outColor = vec4(uSunCol * s * uStrength * mix(1.0, 0.35, vK), 1.0);
}`;

export const SKY_VS = `#version 300 es
out vec2 vUv; void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); vUv = p * 2.0 - 1.0; gl_Position = vec4(vUv, 1.0, 1.0); }`;
export const SKY_FS = `#version 300 es
precision highp float; in vec2 vUv; out vec4 outColor;
uniform mat4 uInvVP; uniform vec3 uEye, uZenith, uFog, uSunDir, uSunCol; uniform float uExposure, uDisc;
vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.0,1.0); }
void main(){
  vec4 f = uInvVP * vec4(vUv, 1.0, 1.0); vec3 d = normalize(f.xyz / f.w - uEye);
  vec3 c = mix(uFog, uZenith, pow(clamp(d.y, 0.0, 1.0), 0.55));
  float s = max(dot(d, uSunDir), 0.0);
  c += uSunCol * (pow(s, 12.0) * 0.06 + pow(s, 180.0) * 0.16 + smoothstep(0.9994, 0.9998, s) * 4.0 * uDisc);
  c = aces(c * uExposure);
  outColor = vec4(pow(c, vec3(1.0/2.2)) + (fract(sin(dot(gl_FragCoord.xy, vec2(12.98,78.23))) * 43758.5) - 0.5) / 255.0, 1.0);
}`;
