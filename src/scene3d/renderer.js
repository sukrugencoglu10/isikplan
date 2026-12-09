/** Ham WebGL2 çizici: gölge haritası → gökyüzü → opak → ışık huzmeleri → cam. */
import { STRIDE } from './meshBuilder.js';
import * as M from './math3d.js';
import { SHADOW_VS, SHADOW_FS, MAIN_VS, MAIN_FS, SHAFT_VS, SHAFT_FS, SKY_VS, SKY_FS } from './shaders.js';

export function createRenderer(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' });
  if (!gl) return null;

  const prog = {
    shadow: program(gl, SHADOW_VS, SHADOW_FS), main: program(gl, MAIN_VS, MAIN_FS),
    shaft: program(gl, SHAFT_VS, SHAFT_FS), sky: program(gl, SKY_VS, SKY_FS),
  };
  const emptyVao = gl.createVertexArray();
  const buffers = new Map();
  const I = M.identity();

  /* gölge haritası */
  const SIZE = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  const shadowTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, shadowTex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SIZE, SIZE);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
  gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  const tex2d = () => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  };
  const lightTex = tex2d(), heatTex = tex2d();

  function setMesh(name, data, floats = STRIDE) {
    let b = buffers.get(name);
    if (!b) {
      b = { vao: gl.createVertexArray(), vbo: gl.createBuffer(), count: 0 };
      gl.bindVertexArray(b.vao); gl.bindBuffer(gl.ARRAY_BUFFER, b.vbo);
      const layout = floats === STRIDE ? [3, 3, 3, 1] : [floats];
      let off = 0;
      layout.forEach((n, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, floats * 4, off * 4); off += n; });
      gl.bindVertexArray(null);
      buffers.set(name, b);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, b.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    b.count = data.length / floats;
  }
  function dropMeshes(prefix) {
    for (const [k, b] of buffers) if (k.startsWith(prefix)) { gl.deleteBuffer(b.vbo); gl.deleteVertexArray(b.vao); buffers.delete(k); }
  }
  function draw(name) {
    const b = buffers.get(name);
    if (!b?.count) return;
    gl.bindVertexArray(b.vao); gl.drawArrays(gl.TRIANGLES, 0, b.count);
  }

  function renderShadow(light, leaves) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, SIZE, SIZE);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    const p = prog.shadow;
    gl.useProgram(p.id);
    gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3);
    gl.uniformMatrix4fv(p.u.uLight, false, light);
    gl.uniformMatrix4fv(p.u.uModel, false, I);
    draw('shadow');
    for (const l of leaves) { gl.uniformMatrix4fv(p.u.uModel, false, l.matrix); draw(`leaf:${l.id}:shadow`); }
    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  const lightMatrix = (dir, center, radius) => M.multiply(M.ortho(-radius, radius, -radius, radius, 0.1, radius * 4), M.lookAt(M.add(center, M.scale(dir, radius * 2)), center));

  /** f: kare verisi — bkz. view3d.js */
  function render(f) {
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const hasSun = f.sunDir[1] > 0.005;
    const light = lightMatrix(hasSun ? f.sunDir : [0, 1, 0], f.center, f.radius);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND);
    // Gölge haritası yalnızca güneş, geometri ya da kapılar değişince yenilenir
    if (hasSun && f.sunCol[0] > 0.001 && f.shadowDirty) renderShadow(light, f.leaves);

    gl.viewport(0, 0, w, h);
    gl.clearColor(...f.fog, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const vp = M.multiply(f.proj, f.view);

    /* gökyüzü */
    gl.depthMask(false); gl.disable(gl.DEPTH_TEST);
    let p = prog.sky;
    gl.useProgram(p.id);
    gl.uniformMatrix4fv(p.u.uInvVP, false, M.invert(vp));
    gl.uniform3fv(p.u.uEye, f.eye); gl.uniform3fv(p.u.uZenith, f.zenith); gl.uniform3fv(p.u.uFog, f.fog);
    gl.uniform3fv(p.u.uSunDir, f.sunDir); gl.uniform3fv(p.u.uSunCol, f.sunCol);
    gl.uniform1f(p.u.uExposure, f.exposure); gl.uniform1f(p.u.uDisc, f.sunDisc ? 1 : 0);
    gl.bindVertexArray(emptyVao); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true);

    /* ana geçiş */
    p = prog.main;
    gl.useProgram(p.id);
    bind(0, shadowTex, p.u.uShadow); bind(1, lightTex, p.u.uLightMap); bind(2, heatTex, p.u.uHeat);
    gl.uniformMatrix4fv(p.u.uVP, false, vp); gl.uniformMatrix4fv(p.u.uLight, false, light); gl.uniformMatrix4fv(p.u.uModel, false, I);
    gl.uniform3fv(p.u.uSunDir, f.sunDir); gl.uniform3fv(p.u.uSunCol, hasSun ? f.sunCol : [0, 0, 0]);
    gl.uniform3fv(p.u.uSkyCol, f.skyCol); gl.uniform3fv(p.u.uGroundCol, f.groundCol); gl.uniform3fv(p.u.uFog, f.fog); gl.uniform3fv(p.u.uEye, f.eye);
    gl.uniform4fv(p.u.uLightRect, f.lightRect); gl.uniform4fv(p.u.uHeatRect, f.heatRect); gl.uniform1f(p.u.uHeatMix, f.heatMix);
    gl.uniform1f(p.u.uExposure, f.exposure); gl.uniform1f(p.u.uIndoorBoost, f.indoorBoost); gl.uniform1f(p.u.uTexel, 1 / SIZE); gl.uniform1f(p.u.uGlass, 0);
    draw('visible');
    for (const l of f.leaves) { gl.uniformMatrix4fv(p.u.uModel, false, l.matrix); draw(`leaf:${l.id}:mesh`); }
    gl.uniformMatrix4fv(p.u.uModel, false, I);
    draw('ground');                       // en son: binanın örttüğü pikseller boyanmaz
    if (f.sunPath) {
      draw('sunpath');
      if (f.sunBall) { gl.uniformMatrix4fv(p.u.uModel, false, f.sunBall); draw('sunball'); }
      gl.uniformMatrix4fv(p.u.uModel, false, I);
    }

    /* ışık huzmeleri */
    gl.enable(gl.BLEND); gl.depthMask(false);
    if (f.shafts > 0 && hasSun) {
      const q = prog.shaft;
      gl.useProgram(q.id);
      bind(0, shadowTex, q.u.uShadow);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.uniformMatrix4fv(q.u.uVP, false, vp); gl.uniformMatrix4fv(q.u.uLight, false, light);
      gl.uniform3fv(q.u.uSunCol, M.normalize(f.sunCol)); gl.uniform1f(q.u.uStrength, f.shafts);
      draw('shafts');
    }

    /* cam */
    p = prog.main;
    gl.useProgram(p.id);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniform1f(p.u.uGlass, 1);
    draw('glass');
    for (const l of f.leaves) { gl.uniformMatrix4fv(p.u.uModel, false, l.matrix); draw(`leaf:${l.id}:glass`); }
    gl.depthMask(true); gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
    return vp;
  }

  function bind(unit, tex, loc) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(loc, unit); }

  return {
    gl, setMesh, dropMeshes, render,
    setLightMap({ data, w, h }) { gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, lightTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data); },
    setHeat(canvasEl) { gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, heatTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvasEl); },
  };
}

function program(gl, vs, fs) {
  const id = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Gölgelendirici derlenemedi: ${gl.getShaderInfoLog(s)}`);
    gl.attachShader(id, s);
  }
  gl.linkProgram(id);
  if (!gl.getProgramParameter(id, gl.LINK_STATUS)) throw new Error(`Program bağlanamadı: ${gl.getProgramInfoLog(id)}`);
  const u = {};
  for (let i = 0; i < gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(id, i); u[name] = gl.getUniformLocation(id, name); }
  return { id, u };
}
