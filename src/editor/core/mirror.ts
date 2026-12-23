import * as THREE from 'three';

/** Rebuilds the scene a page sent, as three.js objects the Scene view can draw. */
export class Mirror {
  readonly scene = new THREE.Scene();
  readonly objects = new Map<string, THREE.Object3D>();
  readonly materials = new Map<string, THREE.Material>();
  readonly geometries = new Map<string, THREE.BufferGeometry>();
  readonly textures = new Map<string, THREE.Texture>();
  readonly info = new Map<string, any>();
  private pics = new Map<string, any>();
  view: any = { tone: 0, exposure: 1, srgb: true, managed: true, shadows: false, legacy: false, clear: [0, 0, 0, 1] };
  private env: THREE.Texture | null = null;
  private wantEnv = false;

  /** Takes a full scene, or what is new since the last one. */
  load(m: any): void {
    this.view = m.view;
    if (m.full) { this.objects.clear(); this.materials.clear(); this.geometries.clear(); this.textures.clear(); this.info.clear(); this.pics.clear(); }
    this.scene.clear();
    for (const [k, v] of Object.entries(m.pics)) this.pics.set(k, v);
    for (const [k, v] of Object.entries<any>(m.texs)) this.textures.set(k, this.texture(v, this.textures.get(k)));
    for (const [k, v] of Object.entries<any>(m.geos)) { this.geometries.set(k, this.geometry(v)); this.info.set(k, v); }
    for (const [k, v] of Object.entries<any>(m.mats)) { this.materials.set(k, this.material(v)); this.info.set(k, v); }
    const list: THREE.Object3D[] = [];
    for (const n of m.nodes) { const o = this.object(n); this.objects.set(n.k, o); (o as any).__key = n.k; (o as any).__i = n.i; list.push(o); }
    const byI = new Map(m.nodes.map((n: any, i: number) => [n.i, list[i]]));
    m.nodes.forEach((n: any, i: number) => { (n.p ? (byI.get(n.p) as THREE.Object3D) ?? this.scene : this.scene).add(list[i]); });
    for (const o of list) this.aim(o);
    m.nodes.forEach((n: any, i: number) => { if (n.skin) { const s = list[i] as THREE.SkinnedMesh; s.bind(new THREE.Skeleton(n.skin.bones.map((b: string) => byI.get(b) as THREE.Bone).filter(Boolean), n.skin.inv.map((x: number[]) => new THREE.Matrix4().fromArray(x))), new THREE.Matrix4().fromArray(n.skin.bind)); } });
    const b = m.scene.background, f = m.scene.fog, col = (c: number[]) => this.colour(new THREE.Color(), c);
    this.scene.background = b?.c ? col(b.c) : b?.t ? this.textures.get(b.t) ?? null : m.view.clear[3] > 0 ? col(m.view.clear) : null;
    this.scene.fog = f ? (f.density !== undefined ? new THREE.FogExp2(0, f.density) : new THREE.Fog(0, f.near, f.far)) : null;
    if (f) this.scene.fog!.color.copy(col(f.c));
    this.wantEnv = m.scene.env; this.scene.environmentIntensity = m.scene.envI;
  }

  /** three.js stores colours as working-space numbers; copy them as they are. */
  private colour(c: THREE.Color, v: number[]): THREE.Color { c.r = v[0]; c.g = v[1]; c.b = v[2]; return c; }
  /** The colour someone would have typed to get these numbers, as 0xrrggbb. */
  hex(v: number[]): number { const c = this.colour(new THREE.Color(), v); return this.view.managed ? c.getHex(THREE.SRGBColorSpace) : c.getHex(THREE.LinearSRGBColorSpace); }
  raw(hex: number): number[] { return new THREE.Color().setHex(hex, this.view.managed ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace).toArray(); }

  private texture(v: any, old?: THREE.Texture): THREE.Texture {
    const p = v.pic ? this.pics.get(v.pic) : null;
    const t = p?.data ? new THREE.DataTexture(p.data, p.w, p.h, v.format, v.type) : new THREE.Texture(p ?? undefined);
    t.name = v.name || v.src?.split('/').pop()?.split('?')[0] || '';
    t.wrapS = v.wrapS; t.wrapT = v.wrapT; t.repeat.fromArray(v.repeat); t.offset.fromArray(v.offset); t.rotation = v.rotation; t.center.fromArray(v.center);
    t.magFilter = v.mag; t.minFilter = v.min; t.anisotropy = 4; if (v.mapping >= 300 && v.mapping <= 304) t.mapping = v.mapping;
    t.colorSpace = v.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    // Bitmaps can't be flipped while uploading, so turn the picture itself around.
    if (p && !p.data) { t.flipY = false; if (v.flipY) { t.image = flip(p); } } else t.flipY = v.flipY;
    if (p) t.needsUpdate = true;
    old?.dispose();
    return t;
  }

  geometry(v: any): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries<any>(v.attrs)) g.setAttribute(k === 'uv2' ? 'uv1' : k, new THREE.BufferAttribute(a.a, a.s, a.n));
    if (v.index) g.setIndex(new THREE.BufferAttribute(v.index.a, 1));
    for (const x of v.groups) g.addGroup(x.start, x.count, x.materialIndex);
    if (v.range.count >= 0) g.setDrawRange(v.range.start, v.range.count);
    g.name = v.name || v.type;
    (g as any).type = v.type; (g as any).parameters = v.params;
    return g;
  }

  material(v: any): THREE.Material {
    const T: any = THREE, kind = v.type.replace('Node', ''), C = T[kind] && /Material$/.test(kind) ? T[kind] : THREE.MeshStandardMaterial;
    let m: any;
    if (v.vertexShader !== undefined && /Shader/.test(v.type)) {
      const u: any = {};
      for (const [k, x] of Object.entries<any>(v.uniforms)) u[k] = { value: x.t === 'tex' ? this.textures.get(x.v) ?? null : x.t === 'c' ? this.colour(new THREE.Color(), x.v) : x.t === 'v' ? new T['Vector' + x.v.length]().fromArray(x.v) : x.t === 'm4' ? new THREE.Matrix4().fromArray(x.v) : x.t === 'm3' ? new THREE.Matrix3().fromArray(x.v) : x.v };
      m = new (v.raw ? THREE.RawShaderMaterial : THREE.ShaderMaterial)({ uniforms: v.fog ? { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...u } : u, vertexShader: v.vertexShader, fragmentShader: v.fragmentShader, defines: v.defines, glslVersion: v.glsl });
    } else m = new C();
    for (const k of ['color', 'emissive', 'specular', 'sheenColor', 'attenuationColor']) if (v[k] && m[k]) this.colour(m[k], v[k]);
    for (const [k, x] of Object.entries<any>(v)) { if (['type', 'name', 'site', 'w', 'cw', 'uw', 'uniforms', 'defines', 'raw', 'glsl', 'vertexShader', 'fragmentShader'].includes(k)) continue; if (typeof x === 'string' && this.textures.has(x) && k in m) m[k] = this.textures.get(x); else if ((typeof x === 'number' || typeof x === 'boolean') && k in m) m[k] = x; }
    if (v.normalScale && m.normalScale) m.normalScale.fromArray(v.normalScale);
    m.name = v.name;
    return m;
  }

  private object(n: any): THREE.Object3D {
    const mats = (n.mt ?? []).map((x: string) => this.materials.get(x)), mat = n.multi ? mats : mats[0], g = this.geometries.get(n.g) as any;
    let o: any;
    if (n.light) o = this.light(n);
    else if (n.cam) { o = n.cam.ortho ? new THREE.OrthographicCamera(n.cam.left, n.cam.right, n.cam.top, n.cam.bottom, n.cam.near, n.cam.far) : new THREE.PerspectiveCamera(n.cam.fov, n.cam.aspect, n.cam.near, n.cam.far); } else if (n.inst) { o = new THREE.InstancedMesh(g, mat, 0); o.instanceMatrix = new THREE.InstancedBufferAttribute(n.inst.a, 16); o.count = n.inst.count; if (n.inst.c) o.instanceColor = new THREE.InstancedBufferAttribute(n.inst.c, 3); } else if (n.skin) o = new THREE.SkinnedMesh(g, mat);
    else if (n.t === 'Bone') o = new THREE.Bone();
    else if (/^LineSegments/.test(n.t)) o = new THREE.LineSegments(g, mat); else if (n.t === 'LineLoop') o = new THREE.LineLoop(g, mat); else if (n.t === 'Line') o = new THREE.Line(g, mat); else if (n.t === 'Points') o = new THREE.Points(g, mat); else if (n.t === 'Sprite') o = new THREE.Sprite(mat);
    else if (g && mat) o = new THREE.Mesh(g, mat); else o = new THREE.Group();
    const p = n.pose;
    o.name = n.n; o.visible = n.v; o.position.fromArray(p); o.rotation.set(p[3], p[4], p[5], n.order); o.scale.fromArray(p, 6);
    if (!n.auto && n.m) { o.matrixAutoUpdate = false; o.matrix.fromArray(n.m); o.matrix.decompose(o.position, o.quaternion, o.scale); }
    o.castShadow = n.cs; o.receiveShadow = n.rs; o.renderOrder = n.ro; o.frustumCulled = n.fc && !n.skin;
    return o;
  }

  /** Old versions of three.js used other light units; these factors make them look the same here. */
  private light(n: any): THREE.Light {
    const l = n.light, k = this.view.legacy ? Math.PI : 1, c = this.colour(new THREE.Color(), l.color);
    let o: any;
    if (n.t === 'DirectionalLight') o = new THREE.DirectionalLight(c, l.intensity * k); else if (n.t === 'PointLight') o = new THREE.PointLight(c, l.intensity * k, l.distance, this.view.legacy && !l.distance ? 0 : l.decay); else if (n.t === 'SpotLight') o = new THREE.SpotLight(c, l.intensity * k, l.distance, l.angle, l.penumbra, this.view.legacy && !l.distance ? 0 : l.decay); else if (n.t === 'HemisphereLight') { o = new THREE.HemisphereLight(c, 0, l.intensity * k); if (l.ground) this.colour(o.groundColor, l.ground); } else if (n.t === 'RectAreaLight') o = new THREE.RectAreaLight(c, l.intensity, l.width, l.height); else o = new THREE.AmbientLight(c, l.intensity * k);
    if (o.target && l.target) { o.target.position.fromArray(l.target); o.target.updateMatrixWorld(); }
    if (l.shadow && o.shadow) { const s = o.shadow; s.mapSize.set(l.shadow.w, l.shadow.h); s.bias = l.shadow.bias; s.normalBias = l.shadow.normalBias; s.radius = l.shadow.radius; Object.assign(s.camera, l.shadow.cam); s.camera.updateProjectionMatrix?.(); }
    return o;
  }

  /** The page's shape can be rebuilt from its numbers: a three.js shape that no code has bent since. */
  canResize(v: any): boolean {
    const C = (THREE as any)[v.type], p = v.params ?? {}, at = v.attrs.position?.a;
    if (!C || !Object.keys(p).length || Object.values(p).includes(null) || !at) return false;
    try { const g: THREE.BufferGeometry = new C(...Object.values(p)), q = g.attributes.position.array; let ok = q.length === at.length; for (let i = 0; ok && i < q.length; i += Math.max(1, Math.floor(q.length / 60))) ok = Math.abs(q[i] - at[i]) < 1e-3; g.dispose(); return ok; } catch { return false; }
  }

  /** Turns a light to face what it shines on. three.js itself only looks at the two positions. */
  aim(o: any): void { if (o.target && o.isLight) { o.parent?.updateWorldMatrix(true, false); o.lookAt(o.target.position); } }

  /** Writes one edited value, the same way the page does. */
  set(o: any, path: string, v: any, own: boolean): void {
    const [head, ...rest] = path.split('.'), slot = head === 'material' && /^\d+$/.test(rest[0]) ? Number(rest.shift()) : -1, [a, b] = rest;
    if (path === 'position' || path === 'scale') { o[path].fromArray(v); if (o.isLight) this.aim(o); } else if (path === 'rotation') o.rotation.set(v[0], v[1], v[2]); else if (path === 'target') { o.target.position.fromArray(v); o.target.updateMatrixWorld(); this.aim(o); } else if (path === 'look') o.lookAt(v[0], v[1], v[2]); else if (path === 'removed') o.visible = !v;
    else if (head === 'material') {
      if (own && !o.__own) { o.__own = true; o.material = Array.isArray(o.material) ? o.material.map((m: any) => m.clone()) : o.material.clone(); }
      for (const m of Array.isArray(o.material) ? (slot < 0 ? o.material : [o.material[slot]]) : [o.material]) this.put(a === 'uniforms' ? m.uniforms?.[b] ?? {} : m, a === 'uniforms' ? 'value' : a, v);
    } else if (head === 'geometry') { const p = { ...o.geometry.parameters, [a]: v }, C = (THREE as any)[o.geometry.type]; if (C) { o.geometry = new C(...Object.values(p)); } } else if (a) { if (o[head]) this.put(o[head], a, v); } else this.put(o, path, v);
    if (o.isCamera) o.updateProjectionMatrix();
  }
  private put(t: any, k: string, v: any): void {
    const cur = t[k];
    if (cur?.isColor) this.colour(cur, this.raw(typeof v === 'string' ? parseInt(v.slice(1), 16) : v)); else if (cur?.set && Array.isArray(v)) cur.set(...v); else { t[k] = t.isLight && k === 'intensity' && this.view.legacy ? v * Math.PI : v; if (t.isMaterial) t.needsUpdate = true; }
  }

  /** Sets up the renderer the way the page's own renderer is. */
  prepare(r: THREE.WebGLRenderer): void {
    r.toneMapping = this.view.tone; r.toneMappingExposure = this.view.exposure;
    r.outputColorSpace = this.view.srgb ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace;
    r.shadowMap.enabled = true;
    this.scene.traverse((o: any) => { if (o.isLight && o.castShadow && !this.view.shadows) o.castShadow = false; });
    if (this.wantEnv && !this.env) { const pm = new THREE.PMREMGenerator(r), s = new THREE.Scene(); s.add(new THREE.Mesh(new THREE.SphereGeometry(10, 24, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: 'varying vec3 d; void main(){ vec3 n = normalize(d); gl_FragColor = vec4(mix(vec3(.35), vec3(1.05), smoothstep(-.4, .9, n.y)) + step(.86, n.y) * 3., 1.); }' }))); this.env = pm.fromScene(s, 0.03).texture; pm.dispose(); }
    this.scene.environment = this.wantEnv ? this.env : null;
  }
  dispose(): void { for (const x of [...this.materials.values(), ...this.geometries.values(), ...this.textures.values()]) x.dispose(); this.env?.dispose(); }
}

function flip(b: ImageBitmap): HTMLCanvasElement { const c = document.createElement('canvas'); c.width = b.width; c.height = b.height; const g = c.getContext('2d')!; g.translate(0, c.height); g.scale(1, -1); g.drawImage(b, 0, 0); return c; }
