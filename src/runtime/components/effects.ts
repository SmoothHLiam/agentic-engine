import * as THREE from 'three';
import { Component, builtin } from '../gameobject.ts';
import { parsePoints } from '../geometry.ts';
import { dotTexture } from '../textures.ts';
import { sampleGradient, sampleKeys, type GradientKey, type Rgba } from '../../shared/values.ts';
import type { AssetKind } from '../../shared/values.ts';

const srgbToLinear = (v: number) => (v < 0.04045 ? v * 0.0773993808 : Math.pow(v * 0.9478672986 + 0.0521327014, 2.4));

// ---------------------------------------------------------------- ribbons

/** A camera-facing strip, shared by LineRenderer and TrailRenderer. */
class Ribbon {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private cap = 0;
  constructor() {
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uGain: { value: 1 } }]),
      vertexShader: /* glsl */ `
        attribute vec3 aPrev, aNext; attribute vec2 aSide; attribute vec4 aColor;
        varying vec4 vColor;
        #include <fog_pars_vertex>
        void main() {
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          vec3 d = (modelViewMatrix * vec4(aNext, 1.0)).xyz - (modelViewMatrix * vec4(aPrev, 1.0)).xyz;
          vec3 toEye = projectionMatrix[2][3] < 0.0 ? -mvPosition.xyz : vec3(0.0, 0.0, 1.0);
          vec3 n = cross(d, toEye); float l = length(n);
          if (l > 1e-8) mvPosition.xyz += n / l * aSide.x * aSide.y * 0.5;
          vColor = aColor;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform float uGain; varying vec4 vColor;
        #include <fog_pars_fragment>
        void main() {
          gl_FragColor = vec4(vColor.rgb * uGain, vColor.a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    this.mesh.frustumCulled = false;
  }
  private grow(n: number): void {
    if (n <= this.cap) return;
    this.cap = Math.max(16, n * 2);
    const g = new THREE.BufferGeometry(), v = this.cap * 2;
    const add = (name: string, size: number) => g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(v * size), size).setUsage(THREE.DynamicDrawUsage));
    add('position', 3); add('aPrev', 3); add('aNext', 3); add('aSide', 2); add('aColor', 4);
    const idx = new Uint32Array((this.cap - 1) * 6);
    for (let i = 0; i < this.cap - 1; i++) idx.set([i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2], i * 6);
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
  }
  set(points: THREE.Vector3[], width: (t: number) => number, color: (t: number) => Rgba, closed = false): void {
    const list = closed && points.length > 2 ? [...points, points[0]] : points;
    const n = list.length;
    this.grow(Math.max(2, n));
    const g = this.mesh.geometry, P = g.getAttribute('position').array as Float32Array, A = g.getAttribute('aPrev').array as Float32Array, B = g.getAttribute('aNext').array as Float32Array, S = g.getAttribute('aSide').array as Float32Array, C = g.getAttribute('aColor').array as Float32Array;
    for (let i = 0; i < n; i++) {
      const p = list[i], t = n > 1 ? i / (n - 1) : 0;
      const a = i > 0 ? list[i - 1] : closed ? list[n - 2] : p, b = i < n - 1 ? list[i + 1] : closed ? list[1] : p;
      const w = width(t), c = color(t);
      for (let s = 0; s < 2; s++) {
        const k = i * 2 + s;
        P[k * 3] = p.x; P[k * 3 + 1] = p.y; P[k * 3 + 2] = p.z;
        A[k * 3] = a.x; A[k * 3 + 1] = a.y; A[k * 3 + 2] = a.z;
        B[k * 3] = b.x; B[k * 3 + 1] = b.y; B[k * 3 + 2] = b.z;
        S[k * 2] = s ? 1 : -1; S[k * 2 + 1] = w;
        C[k * 4] = srgbToLinear(c.r); C[k * 4 + 1] = srgbToLinear(c.g); C[k * 4 + 2] = srgbToLinear(c.b); C[k * 4 + 3] = c.a;
      }
    }
    g.setDrawRange(0, Math.max(0, n - 1) * 6);
    for (const k of ['position', 'aPrev', 'aNext', 'aSide', 'aColor']) g.getAttribute(k).needsUpdate = true;
  }
  dispose(): void { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}

export class LineRenderer extends Component {
  private ribbon: Ribbon | null = null;
  private pts: THREE.Vector3[] | null = null;
  declare width: number;
  override _init(): void {
    this.ribbon = new Ribbon();
    (this.ribbon.mesh as any).gameObject = this.gameObject;
    this.ribbon.mesh.visible = false;
    this.place();
    this.draw();
  }
  private place(): void { (this._values.useWorldSpace ? this.world.scene : this.gameObject.object3D).add(this.ribbon!.mesh); }
  /** Replaces the points. Takes vectors or [x, y, z] arrays. */
  setPositions(points: any[]): void { this.pts = points.map((p) => (Array.isArray(p) ? new THREE.Vector3(...(p as [number, number, number])) : new THREE.Vector3(p.x, p.y, p.z))); this.draw(); }
  private draw(): void {
    if (!this.ribbon) return;
    const v = this._values, g = v.color as GradientKey[];
    this.ribbon.mesh.material.uniforms.uGain.value = v.emission;
    this.ribbon.set(this.pts ?? parsePoints(v.points), () => v.width, (t) => sampleGradient(g, t), v.loop);
  }
  override _changed(p: string) { if (p === 'points') this.pts = null; if (p === 'useWorldSpace') this.place(); this.draw(); }
  override _setLive(v: boolean) { if (this.ribbon) this.ribbon.mesh.visible = v; }
  override _dispose() { this.ribbon?.dispose(); }
}

export class TrailRenderer extends Component {
  private ribbon: Ribbon | null = null;
  private pts: { p: THREE.Vector3; t: number }[] = [];
  private clock = 0;
  declare time: number; declare emitting: boolean;
  override _init(): void { this.ribbon = new Ribbon(); this.ribbon.mesh.visible = false; this.world.scene.add(this.ribbon.mesh); }
  /** Removes the trail laid so far. */
  clear(): void { this.pts.length = 0; }
  override _tick(dt: number): void {
    if (this.world.isEditor) return;
    this.clock += dt;
    const v = this._values, p = this.transform.worldPosition, last = this.pts[0];
    while (this.pts.length && this.clock - this.pts[this.pts.length - 1].t > v.time) this.pts.pop();
    if (v.emitting && (!last || last.p.distanceToSquared(p) > 0.0004)) this.pts.unshift({ p, t: this.clock });
    else if (v.emitting && last) { last.p.copy(p); }
    if (this.pts.length > 400) this.pts.length = 400;
    const pts = this.pts, g = v.color as GradientKey[];
    const age = (t: number) => { const i = t * (pts.length - 1), k = pts[Math.round(i)]; return k ? Math.min(1, (this.clock - k.t) / v.time) : 0; };
    this.ribbon!.mesh.material.uniforms.uGain.value = v.emission;
    this.ribbon!.set(pts.map((x) => x.p), (t) => v.width + (v.endWidth - v.width) * age(t), (t) => sampleGradient(g, age(t)));
  }
  override _setLive(v: boolean) { if (this.ribbon) this.ribbon.mesh.visible = v; if (!v) this.clear(); }
  override _dispose() { this.ribbon?.dispose(); }
}

// ---------------------------------------------------------------- particles

interface P { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; life: number; size: number; rot: number; spin: number; r: number; g: number; b: number; a: number; seed: number }

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _d = new THREE.Vector3(), _cam = new THREE.Vector3();

export class ParticleSystem extends Component {
  isPlaying = false;
  private list: P[] = [];
  private pool: P[] = [];
  private t = 0;
  private emit = 0;
  private fired = 0;
  private mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial> | null = null;
  private cap = 0;
  declare maxParticles: number;
  get particleCount() { return this.list.length; }
  get time() { return this.t; }

  override _init(): void {
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: true, side: THREE.DoubleSide,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uMap: { value: null }, uGain: { value: 1 }, uStretch: { value: 0 }, uAdd: { value: 0 } }]),
      vertexShader: /* glsl */ `
        attribute vec3 iPos, iVel; attribute vec2 iShape; attribute vec4 iColor;
        uniform float uStretch; varying vec2 vUv; varying vec4 vColor;
        #include <fog_pars_vertex>
        void main() {
          vec4 mvPosition = modelViewMatrix * vec4(iPos, 1.0);
          float k = length(modelMatrix[0].xyz);
          vec2 c = position.xy * iShape.x * k;
          if (uStretch > 0.0) {
            vec3 v = (modelViewMatrix * vec4(iVel, 0.0)).xyz; float l = length(v.xy);
            vec2 d = l > 1e-5 ? v.xy / l : vec2(0.0, 1.0);
            c = vec2(-d.y, d.x) * c.x + d * c.y * (1.0 + length(v) * uStretch / max(iShape.x * k, 1e-4));
          } else { float s = sin(iShape.y), o = cos(iShape.y); c = mat2(o, s, -s, o) * c; }
          mvPosition.xy += c;
          vUv = uv; vColor = iColor;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap; uniform float uGain, uAdd; varying vec2 vUv; varying vec4 vColor;
        #include <fog_pars_fragment>
        void main() {
          vec4 t = texture2D(uMap, vUv);
          vec4 c = vec4(t.rgb * vColor.rgb * uGain, t.a * vColor.a);
          if (c.a < 0.003) discard;
          gl_FragColor = c;
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #ifdef USE_FOG
            #ifdef FOG_EXP2
              float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
            #else
              float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
            #endif
            if (uAdd > 0.5) gl_FragColor.a *= 1.0 - fogFactor; else gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
          #endif
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.InstancedBufferGeometry(), mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.raycast = () => {};
    (this.mesh as any).gameObject = this.gameObject;
    this.mesh.onBeforeRender = (_r, _sc, cam) => this.upload(cam);
    this.setup();
    if (this._values.playOnAwake) this.play();
  }

  private setup(): void {
    const v = this._values, u = this.mesh!.material.uniforms;
    (v.simulationSpace === 'world' ? this.world.scene : this.gameObject.object3D).add(this.mesh!);
    u.uMap.value = (v.texture && this.world.assets.texture(v.texture, { srgb: true })) || dotTexture();
    u.uGain.value = v.emission; u.uStretch.value = v.stretch * 0.1; u.uAdd.value = v.blend === 'additive' ? 1 : 0;
    this.mesh!.material.blending = v.blend === 'additive' ? THREE.AdditiveBlending : THREE.NormalBlending;
    if (this.cap < v.maxParticles) {
      this.cap = Math.min(20000, Math.max(16, v.maxParticles));
      const g = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(1, 1);
      g.index = quad.index; g.setAttribute('position', quad.getAttribute('position')); g.setAttribute('uv', quad.getAttribute('uv'));
      const add = (n: string, s: number) => g.setAttribute(n, new THREE.InstancedBufferAttribute(new Float32Array(this.cap * s), s).setUsage(THREE.DynamicDrawUsage));
      add('iPos', 3); add('iVel', 3); add('iShape', 2); add('iColor', 4);
      g.instanceCount = 0;
      this.mesh!.geometry.dispose();
      this.mesh!.geometry = g;
    }
  }
  override _changed(p: string) { this.setup(); if (p === 'simulationSpace') this.clear(); }
  _assetChanged(kind: AssetKind) { if (kind === 'texture' && this.mesh) this.setup(); }

  play(): void {
    if (!this.isPlaying && this._values.prewarm && !this.list.length) { this.isPlaying = true; for (let i = 0; i < 90; i++) this.step(this._values.startLifetime.max / 90); }
    if (!this.isPlaying) { this.t = 0; this.fired = 0; }
    this.isPlaying = true;
  }
  stop(): void { this.isPlaying = false; }
  clear(): void { this.pool.push(...this.list); this.list.length = 0; }
  restart(): void { this.clear(); this.isPlaying = false; this.play(); }

  /** Emits particles right now, whether or not the system is playing. */
  emitNow(count: number): void { for (let i = 0; i < count; i++) this.spawn(); }

  private spawn(): void {
    const v = this._values;
    if (this.list.length >= v.maxParticles) return;
    const rnd = Math.random, pick = (r: { min: number; max: number }) => r.min + (r.max - r.min) * rnd();
    let x = 0, y = 0, z = 0, dx = 0, dy = 1, dz = 0;
    const R = v.shapeRadius;
    switch (v.shape) {
      case 'cone': {
        const a = rnd() * Math.PI * 2, k = Math.sqrt(rnd()), th = (v.angle * Math.PI / 180) * k;
        x = Math.cos(a) * R * k; z = Math.sin(a) * R * k;
        dx = Math.cos(a) * Math.sin(th); dz = Math.sin(a) * Math.sin(th); dy = Math.cos(th); break;
      }
      case 'sphere': case 'hemisphere': {
        const a = rnd() * Math.PI * 2, u = v.shape === 'sphere' ? rnd() * 2 - 1 : rnd(), s = Math.sqrt(1 - u * u), k = Math.cbrt(rnd());
        dx = Math.cos(a) * s; dy = u; dz = Math.sin(a) * s; x = dx * R * k; y = dy * R * k; z = dz * R * k; break;
      }
      case 'circle': { const a = rnd() * Math.PI * 2; dx = Math.cos(a); dz = Math.sin(a); dy = 0; x = dx * R; z = dz * R; break; }
      case 'box': x = (rnd() - 0.5) * v.boxSize.x; y = (rnd() - 0.5) * v.boxSize.y; z = (rnd() - 0.5) * v.boxSize.z; break;
    }
    const sp = pick(v.startSpeed), c = v.startColor as { a: Rgba; b: Rgba }, k = rnd();
    let size = pick(v.startSize);
    if (v.simulationSpace === 'world') {
      const o = this.gameObject.object3D;
      o.updateWorldMatrix(true, false);
      o.matrixWorld.decompose(_p, _q, _s);
      _d.set(x, y, z).applyMatrix4(o.matrixWorld); x = _d.x; y = _d.y; z = _d.z;
      _d.set(dx, dy, dz).applyQuaternion(_q); dx = _d.x; dy = _d.y; dz = _d.z;
      size *= _s.x;
    }
    const p = this.pool.pop() ?? ({} as P);
    p.x = x; p.y = y; p.z = z; p.vx = dx * sp; p.vy = dy * sp; p.vz = dz * sp; p.age = 0; p.life = Math.max(0.01, pick(v.startLifetime)); p.size = size;
    p.rot = pick(v.startRotation) * Math.PI / 180; p.spin = pick(v.rotationOverLifetime) * Math.PI / 180; p.seed = rnd() * 100;
    p.r = srgbToLinear(c.a.r + (c.b.r - c.a.r) * k); p.g = srgbToLinear(c.a.g + (c.b.g - c.a.g) * k); p.b = srgbToLinear(c.a.b + (c.b.b - c.a.b) * k); p.a = c.a.a + (c.b.a - c.a.a) * k;
    this.list.push(p);
  }

  /** Advances the simulation. The editor calls this for a live preview. */
  step(dt: number): void {
    const v = this._values;
    if (this.isPlaying) {
      this.t += dt;
      this.emit += v.rateOverTime * dt;
      while (this.emit >= 1) { this.emit--; this.spawn(); }
      const inCycle = this.t % v.duration || (this.t ? v.duration : 0), cycle = Math.floor(this.t / v.duration);
      v.bursts.forEach((b: any, i: number) => {
        const key = cycle * v.bursts.length + i;
        if (key >= this.fired && inCycle >= b.t && (v.looping || cycle === 0)) { this.fired = key + 1; this.emitNow(Math.round(b.count.min + (b.count.max - b.count.min) * Math.random())); }
      });
      if (!v.looping && this.t >= v.duration) this.isPlaying = false;
    }
    const g = this.world.settings.gravity, drag = Math.exp(-v.drag * dt), n = v.noise, time = this.t;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.age += dt;
      if (p.age >= p.life) { this.pool.push(p); this.list[i] = this.list[this.list.length - 1]; this.list.pop(); continue; }
      p.vx = (p.vx + g[0] * v.gravityModifier * dt) * drag; p.vy = (p.vy + g[1] * v.gravityModifier * dt) * drag; p.vz = (p.vz + g[2] * v.gravityModifier * dt) * drag;
      if (n) {
        const s = p.seed, a = p.y * 0.7 + time * 0.8;
        p.vx += Math.sin(a + s) * Math.cos(p.z * 0.9 + s * 1.3) * n * dt * 4; p.vy += Math.sin(p.x * 0.8 + time * 0.6 + s * 2.1) * n * dt * 2; p.vz += Math.cos(a * 1.1 + s * 0.7) * Math.sin(p.x * 0.9 + s) * n * dt * 4;
      }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.rot += p.spin * dt;
    }
  }
  override _tick(dt: number) { if (!this.world.isEditor) this.step(dt); }

  private upload(cam: THREE.Camera): void {
    const g = this.mesh!.geometry, v = this._values, n = Math.min(this.list.length, this.cap);
    if (v.blend !== 'additive' && n > 1 && n < 3000) {
      _cam.setFromMatrixPosition(cam.matrixWorld).applyMatrix4(_m.copy(this.mesh!.matrixWorld).invert());
      const d = (p: P) => (p.x - _cam.x) ** 2 + (p.y - _cam.y) ** 2 + (p.z - _cam.z) ** 2;
      this.list.sort((a, b) => d(b) - d(a));
    }
    const P = g.getAttribute('iPos').array as Float32Array, V = g.getAttribute('iVel').array as Float32Array, S = g.getAttribute('iShape').array as Float32Array, C = g.getAttribute('iColor').array as Float32Array;
    const grad = v.colorOverLifetime as GradientKey[], curve = v.sizeOverLifetime, out: number[] = [];
    for (let i = 0; i < n; i++) {
      const p = this.list[i], t = p.age / p.life, c = grad.length > 1 ? sampleGradient(grad, t) : grad[0]?.c ?? { r: 1, g: 1, b: 1, a: 1 };
      P[i * 3] = p.x; P[i * 3 + 1] = p.y; P[i * 3 + 2] = p.z;
      V[i * 3] = p.vx; V[i * 3 + 1] = p.vy; V[i * 3 + 2] = p.vz;
      S[i * 2] = p.size * (curve.length > 1 ? sampleKeys(curve, t, 'smooth', out)[0] : curve[0].v[0]); S[i * 2 + 1] = p.rot;
      C[i * 4] = p.r * srgbToLinear(c.r); C[i * 4 + 1] = p.g * srgbToLinear(c.g); C[i * 4 + 2] = p.b * srgbToLinear(c.b); C[i * 4 + 3] = p.a * c.a;
    }
    g.instanceCount = n;
    for (const k of ['iPos', 'iVel', 'iShape', 'iColor']) g.getAttribute(k).needsUpdate = true;
  }
  override _setLive(v: boolean) { if (this.mesh) this.mesh.visible = v; if (!v) this.clear(); else if (this._values.playOnAwake && this._ready && !this.isPlaying) this.play(); }
  override _dispose() { this.mesh?.removeFromParent(); this.mesh?.geometry.dispose(); this.mesh?.material.dispose(); }
}

builtin('LineRenderer', LineRenderer);
builtin('TrailRenderer', TrailRenderer);
builtin('ParticleSystem', ParticleSystem);
