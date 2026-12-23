import * as THREE from 'three';

const FS_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const LEVELS = 6;

export interface PostParams { bloom: number; bloomThreshold: number; bloomRadius: number; vignette: number; saturation: number; contrast: number; tint: THREE.Color; grain: number; chromaticAberration: number }

/** Bloom and colour effects. The scene is drawn to an HDR buffer first, then combined. */
export class PostPipeline {
  private hdr: THREE.WebGLRenderTarget | null = null;
  private down: THREE.WebGLRenderTarget[] = [];
  private up: THREE.WebGLRenderTarget[] = [];
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private size = '';
  private pre: THREE.ShaderMaterial;
  private dn: THREE.ShaderMaterial;
  private upm: THREE.ShaderMaterial;
  private fin: THREE.ShaderMaterial;

  constructor() {
    this.quad.frustumCulled = false;
    const mat = (uniforms: any, frag: string, extra: any = {}) => new THREE.ShaderMaterial({ uniforms, vertexShader: FS_VERT, fragmentShader: `varying vec2 vUv;\n${frag}`, depthTest: false, depthWrite: false, toneMapped: false, ...extra });
    const down = `
      vec3 s(vec2 o) { return min(texture2D(tMap, vUv + o * uTexel).rgb, vec3(60.0)); }
      vec3 down13() {
        vec3 a = s(vec2(-2., 2.)), b = s(vec2(0., 2.)), c = s(vec2(2., 2.)), d = s(vec2(-2., 0.)), e = s(vec2(0.)), f = s(vec2(2., 0.)), g = s(vec2(-2., -2.)), h = s(vec2(0., -2.)), i = s(vec2(2., -2.));
        vec3 j = s(vec2(-1., 1.)), k = s(vec2(1., 1.)), l = s(vec2(-1., -1.)), m = s(vec2(1., -1.));
        return e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
      }`;
    this.pre = mat({ tMap: { value: null }, uTexel: { value: new THREE.Vector2() }, uT: { value: 1 } }, `
      uniform sampler2D tMap; uniform vec2 uTexel; uniform float uT; ${down}
      void main() {
        vec3 c = down13(); float b = max(c.r, max(c.g, c.b)), knee = uT * 0.5 + 1e-4;
        float soft = clamp(b - uT + knee, 0.0, 2.0 * knee); soft = soft * soft / (4.0 * knee + 1e-4);
        gl_FragColor = vec4(c * max(soft, b - uT) / max(b, 1e-4), 1.0);
      }`);
    this.dn = mat({ tMap: { value: null }, uTexel: { value: new THREE.Vector2() } }, `uniform sampler2D tMap; uniform vec2 uTexel; ${down} void main() { gl_FragColor = vec4(down13(), 1.0); }`);
    this.upm = mat({ tMap: { value: null }, tBase: { value: null }, uTexel: { value: new THREE.Vector2() }, uR: { value: 0.7 } }, `
      uniform sampler2D tMap, tBase; uniform vec2 uTexel; uniform float uR;
      void main() {
        vec2 t = uTexel; vec3 c = texture2D(tMap, vUv).rgb * 4.0;
        c += (texture2D(tMap, vUv + vec2(-t.x, 0.)).rgb + texture2D(tMap, vUv + vec2(t.x, 0.)).rgb + texture2D(tMap, vUv + vec2(0., t.y)).rgb + texture2D(tMap, vUv - vec2(0., t.y)).rgb) * 2.0;
        c += texture2D(tMap, vUv + t).rgb + texture2D(tMap, vUv - t).rgb + texture2D(tMap, vUv + vec2(t.x, -t.y)).rgb + texture2D(tMap, vUv + vec2(-t.x, t.y)).rgb;
        gl_FragColor = vec4(mix(texture2D(tBase, vUv).rgb, c / 16.0, uR), 1.0);
      }`);
    this.fin = mat({ tMap: { value: null }, tBloom: { value: null }, uBloom: { value: 0 }, uVig: { value: 0 }, uSat: { value: 0 }, uCon: { value: 0 }, uTint: { value: new THREE.Color(1, 1, 1) }, uGrain: { value: 0 }, uCa: { value: 0 }, uTime: { value: 0 }, uAspect: { value: 1 } }, `
      uniform sampler2D tMap, tBloom; uniform float uBloom, uVig, uSat, uCon, uGrain, uCa, uTime, uAspect; uniform vec3 uTint;
      float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main() {
        vec2 d = vUv - 0.5; vec4 base = texture2D(tMap, vUv); vec3 c = base.rgb;
        if (uCa > 0.0) { vec2 o = d * dot(d, d) * uCa * 0.12; c.r = texture2D(tMap, vUv + o).r; c.b = texture2D(tMap, vUv - o).b; }
        vec3 bl = texture2D(tBloom, vUv).rgb * uBloom; c += bl;
        c *= uTint;
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = max(vec3(0.0), mix(vec3(l), c, 1.0 + uSat));
        if (uCon != 0.0) c = pow(max(c, 1e-5) / 0.18, vec3(1.0 + uCon * 0.6)) * 0.18;
        d.x *= mix(1.0, uAspect, 0.5);
        c *= mix(1.0, smoothstep(0.95, 0.25, length(d)), uVig);
        gl_FragColor = vec4(c, clamp(base.a + max(bl.r, max(bl.g, bl.b)), 0.0, 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.rgb += (h(vUv + fract(uTime)) - 0.5) * uGrain * 0.18;
      }`, { toneMapped: true });
  }

  private resize(w: number, h: number): void {
    const key = w + 'x' + h;
    if (key === this.size) return;
    this.size = key;
    this.free();
    const opt = { type: THREE.HalfFloatType, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter };
    this.hdr = new THREE.WebGLRenderTarget(w, h, { ...opt, depthBuffer: true, samples: 4 });
    for (let i = 0; i < LEVELS; i++) {
      const s = 2 ** (i + 1), a = Math.max(1, Math.round(w / s)), b = Math.max(1, Math.round(h / s));
      this.down.push(new THREE.WebGLRenderTarget(a, b, opt));
      if (i < LEVELS - 1) this.up.push(new THREE.WebGLRenderTarget(a, b, opt));
    }
  }
  private free(): void { for (const t of [this.hdr, ...this.down, ...this.up]) t?.dispose(); this.hdr = null; this.down = []; this.up = []; }

  private pass(r: THREE.WebGLRenderer, m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.quad.material = m;
    r.setRenderTarget(to);
    r.render(this.quad, this.cam);
  }

  /** Draws the scene with effects into `out` (or the screen). */
  render(r: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, p: PostParams, time: number, out: THREE.WebGLRenderTarget | null = null, after?: () => void): void {
    const sz = out ? new THREE.Vector2(out.width, out.height) : r.getDrawingBufferSize(new THREE.Vector2());
    this.resize(Math.max(1, sz.x), Math.max(1, sz.y));
    const autoClear = r.autoClear, autoReset = r.info.autoReset;
    r.setRenderTarget(this.hdr);
    r.autoClear = true;
    r.render(scene, camera);
    r.info.autoReset = false;
    r.autoClear = false;
    after?.();
    const shadowAuto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;
    let bloomTex: THREE.Texture = this.down[0].texture;
    if (p.bloom > 0) {
      const src = this.hdr!;
      this.pre.uniforms.tMap.value = src.texture;
      this.pre.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
      this.pre.uniforms.uT.value = p.bloomThreshold;
      this.pass(r, this.pre, this.down[0]);
      for (let i = 1; i < LEVELS; i++) {
        const a = this.down[i - 1];
        this.dn.uniforms.tMap.value = a.texture;
        this.dn.uniforms.uTexel.value.set(1 / a.width, 1 / a.height);
        this.pass(r, this.dn, this.down[i]);
      }
      let last = this.down[LEVELS - 1];
      for (let i = LEVELS - 2; i >= 0; i--) {
        this.upm.uniforms.tMap.value = last.texture;
        this.upm.uniforms.tBase.value = this.down[i].texture;
        this.upm.uniforms.uTexel.value.set(1 / last.width, 1 / last.height);
        this.upm.uniforms.uR.value = 0.35 + p.bloomRadius * 0.55;
        this.pass(r, this.upm, this.up[i]);
        last = this.up[i];
      }
      bloomTex = last.texture;
    }
    const u = this.fin.uniforms;
    u.tMap.value = this.hdr!.texture; u.tBloom.value = bloomTex; u.uBloom.value = p.bloom;
    u.uVig.value = p.vignette; u.uSat.value = p.saturation; u.uCon.value = p.contrast; u.uTint.value.copy(p.tint);
    u.uGrain.value = p.grain; u.uCa.value = p.chromaticAberration; u.uTime.value = time % 61; u.uAspect.value = sz.x / sz.y;
    this.pass(r, this.fin, out);
    r.autoClear = autoClear;
    r.info.autoReset = autoReset;
    r.shadowMap.autoUpdate = shadowAuto;
  }
  dispose(): void { this.free(); this.size = ''; for (const m of [this.pre, this.dn, this.upm, this.fin]) m.dispose(); this.quad.geometry.dispose(); }
}
