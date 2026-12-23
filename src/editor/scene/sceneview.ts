import * as THREE from 'three';
import { ed, store } from '../core/editor.ts';
import type { GComp, GNode, TransformEdit } from '../core/backend.ts';
import { decompose, eulerNear, NativeBackend } from '../core/native.ts';
import { PostPipeline } from '../../runtime/post.ts';
import { Handles, type Delta, type Frame } from './handles.ts';
import { Painter, segDist, type V } from './painter.ts';
import { boundsOf, dotsFor, drawComponents, SCENE_ICONS, type Dot } from './gizmos.ts';

const V3 = THREE.Vector3;
const LAYER = 30;

const FS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

export type Shading = 'shaded' | 'wireframe' | 'shadedWireframe';

/** The Scene view: draws the scene from the editor's own camera and turns the mouse into edits. */
export class SceneView {
  readonly renderer: THREE.WebGLRenderer;
  readonly p: Painter;
  readonly handles = new Handles();
  cam: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private persp = new THREE.PerspectiveCamera(60, 1, 0.05, 5000);
  private orth = new THREE.OrthographicCamera(-1, 1, 1, -1, -5000, 5000);
  pivot = new V3(0, 0.5, 0);
  rot = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.42, 0.62, 0, 'YXZ'));
  dist = 9;
  ortho = false;
  is2D = false;
  grid = true;
  gizmos = true;
  lighting = true;
  fx = true;
  shading: Shading = 'shaded';
  /** Component whose collider handles are showing. */
  editing: { node: string; comp: string } | null = null;
  w = 1; h = 1;
  dirty = true;
  readout: { x: number; y: number; text: string } | null = null;
  marquee: { x: number; y: number; w: number; h: number } | null = null;
  hoverDrop: string | null = null;
  onOverlay: () => void = () => {};
  preview: { node: GNode; comp: GComp; x: number; y: number; w: number; h: number } | null = null;
  gameAspect = 16 / 9;
  private gridMesh: THREE.Mesh;
  private overlayScene = new THREE.Scene();
  private headlight = new THREE.DirectionalLight(0xffffff, 2.2);
  private headAmbient = new THREE.AmbientLight(0xffffff, 1.1);
  private mask: THREE.WebGLRenderTarget | null = null;
  private maskMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, fog: false, toneMapped: false });
  private wireMat = new THREE.MeshBasicMaterial({ wireframe: true, color: 0x000000, transparent: true, opacity: 0.28, fog: false, toneMapped: false });
  private wireOnly = new THREE.MeshBasicMaterial({ wireframe: true, color: 0x9fb6c6, fog: false, toneMapped: false });
  private edge: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private post: PostPipeline | null = null;
  private keys = new Set<string>();
  private mode: null | 'orbit' | 'pan' | 'fly' | 'zoom' | 'handle' | 'marquee' | 'dot' | 'click' = null;
  private start = { x: 0, y: 0, shift: false, ctrl: false };
  private last = { x: 0, y: 0 };
  private flySpeed = 6;
  private flyBoost = 0;
  private anim: { t: number; from: { p: V; q: THREE.Quaternion; d: number }; to: { p: V; q: THREE.Quaternion; d: number } } | null = null;
  private mouse = { x: -1, y: -1 };
  private touches = new Map<number, { x: number; y: number }>();
  private pinch = 0;
  private drag0: { id: string; world: THREE.Matrix4; parentInv: THREE.Matrix4; pos: V; rot: number[]; scale: V; order: THREE.EulerOrder }[] = [];
  private dragKey = '';
  private dot: { d: Dot; node: string; comp: string; values: GComp; start: V } | null = null;
  private lastT = 0;
  private lost = false;
  onSelectDrag = false;

  constructor(readonly canvas: HTMLCanvasElement, overlay: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
    this.p = new Painter(overlay);
    this.p.onIcon = () => { this.dirty = true; };
    this.cam = this.persp;
    this.gridMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      uniforms: { uStep: { value: 1 }, uMix: { value: 0 }, uCenter: { value: new V3() }, uFade: { value: 60 }, u2D: { value: 0 }, uTone: { value: 0.62 } },
      vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `varying vec3 vW; uniform float uStep, uMix, uFade, u2D, uTone; uniform vec3 uCenter;
        float g(vec2 p, float s){ vec2 q = p / s, w = max(fwidth(q), vec2(1e-6)), a = abs(fract(q - .5) - .5) / w; float l = 1. - min(min(a.x, a.y), 1.); return l * clamp(1.4 - max(w.x, w.y) * 3., 0., 1.); }
        void main(){ vec2 p = u2D > .5 ? vW.xy : vW.xz; vec2 c = u2D > .5 ? uCenter.xy : uCenter.xz;
          float a = max(g(p, uStep) * (1. - uMix) * .22, max(g(p, uStep * 10.) * mix(.42, .22, uMix), g(p, uStep * 100.) * .42));
          a *= 1. - smoothstep(uFade * .25, uFade, length(p - c)); if (a < .004) discard; gl_FragColor = vec4(vec3(uTone), a); }`,
    }));
    this.gridMesh.frustumCulled = false;
    this.overlayScene.add(this.gridMesh);
    this.edge = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false, uniforms: { t: { value: null }, px: { value: new THREE.Vector2() } }, vertexShader: FS,
      fragmentShader: `varying vec2 vUv; uniform sampler2D t; uniform vec2 px;
        void main(){ vec2 c = texture2D(t, vUv).rg; vec2 m = vec2(0.);
          for (int i = 0; i < 12; i++){ float a = float(i) * .5236; m = max(m, texture2D(t, vUv + vec2(cos(a), sin(a)) * px * 1.7).rg); }
          float s = m.r * (1. - c.r), k = m.g * (1. - c.g) * (1. - m.r); if (s + k < .01) discard;
          gl_FragColor = s > .01 ? vec4(1., .4, 0., s) : vec4(.37, .55, .72, k * .9); }`,
    }));
    this.edge.frustumCulled = false;
    this.headlight.visible = this.headAmbient.visible = false;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { this.lost = false; this.dirty = true; });
    this.bind();
    for (const e of ['scene', 'selection', 'tool', 'prefs', 'view', 'assets', 'project', 'play'] as const) ed.on(e, () => { this.dirty = true; if (e === 'project') this.restoreView(); if (e === 'selection') this.editing = null; });
    ed.on('opened', () => this.restoreView());
    ed.on('frame', (ids) => this.frame(ids));
    const s = store.get<any>('scene-view', null);
    if (s) Object.assign(this, { grid: s.grid ?? true, gizmos: s.gizmos ?? true });
  }

  saveOptions(): void { store.set('scene-view', { grid: this.grid, gizmos: this.gizmos }); this.dirty = true; }

  // ---------------------------------------------------------------- camera

  private place(): void {
    const c = this.cam as any;
    c.quaternion.copy(this.rot);
    c.position.copy(this.pivot).addScaledVector(new V3(0, 0, 1).applyQuaternion(this.rot), this.dist);
    if (c.isOrthographicCamera) { const h = this.dist * Math.tan(Math.PI / 6); c.top = h; c.bottom = -h; c.right = (h * this.w) / this.h; c.left = -c.right; } else { c.aspect = this.w / this.h; c.near = Math.max(0.01, Math.min(0.3, this.dist * 0.01)); c.far = Math.max(2000, this.dist * 40); }
    c.updateProjectionMatrix(); c.updateMatrixWorld();
  }
  setOrtho(v: boolean): void { this.ortho = v; this.cam = v ? this.orth : this.persp; this.dirty = true; this.onOverlay(); }
  set2D(v: boolean): void { this.is2D = v; this.setOrtho(v); if (v) this.glide(this.pivot, new THREE.Quaternion(), this.dist); this.onOverlay(); }
  glide(p: V, q: THREE.Quaternion, d: number): void {
    this.anim = matchMedia('(prefers-reduced-motion: reduce)').matches ? null : { t: 0, from: { p: this.pivot.clone(), q: this.rot.clone(), d: this.dist }, to: { p: p.clone(), q: q.clone(), d } };
    if (!this.anim) { this.pivot.copy(p); this.rot.copy(q); this.dist = d; }
    this.dirty = true;
  }
  /** Looks along an axis, as clicking the orientation gizmo does. */
  lookAlong(dir: V): void { const m = new THREE.Matrix4().lookAt(dir, new V3(), Math.abs(dir.y) > 0.9 ? new V3(0, 0, dir.y > 0 ? -1 : 1) : new V3(0, 1, 0)); this.glide(this.pivot, new THREE.Quaternion().setFromRotationMatrix(m), this.dist); }

  frame(ids: string[] = ed.ids): void {
    const box = new THREE.Box3();
    for (const id of ids.length ? ids : ed.backend?.roots.filter((n) => !/^(floor|ground|terrain|sky)/i.test(n.name)).map((n) => n.id) ?? []) {
      const o = ed.backend?.object3D(id);
      if (!o) continue;
      const b = boundsOf(o);
      if (b.isEmpty()) { const at = new V3().setFromMatrixPosition(o.matrixWorld); b.setFromCenterAndSize(at, new V3(1, 1, 1)); }
      box.union(b);
    }
    if (box.isEmpty()) return;
    const s = box.getBoundingSphere(new THREE.Sphere()), fit = Math.min(1, this.w / this.h);
    this.glide(s.center, this.rot, Math.max(0.4, Math.min(3000, (s.radius * 1.25) / Math.sin(Math.PI / 6) / fit)));
  }
  /** Starts from where the game camera looks, so opening a file shows something sensible. */
  private restoreView(): void {
    this.editing = null; this.anim = null;
    const b = ed.backend, cam = b && [...b.byId.values()].find((n) => n.comps.some((c) => c.type === 'Camera'));
    const o = cam && b!.object3D(cam.id);
    if (this.is2D) this.is2D = false;
    this.setOrtho(false);
    if (o) {
      o.updateWorldMatrix(true, false);
      const m = o.matrixWorld, pos = new V3().setFromMatrixPosition(m), f = new V3(0, 0, -1).transformDirection(m), box = new THREE.Box3();
      for (const n of b!.roots) { const x = b!.object3D(n.id); if (x && n.active) { const bb = boundsOf(x); if (!bb.isEmpty() && bb.getSize(new V3()).length() < 300) box.union(bb); } }
      const c = box.isEmpty() ? new V3() : box.getCenter(new V3()), seen: number[] = [], r = new V3(1, 0, 0).transformDirection(m), u = new V3(0, 1, 0).transformDirection(m), toC = c.clone().sub(pos).dot(f);
      // How far away the subject is: sample the middle of the view and take the nearer third.
      if (b!.byId.size < 3000) {
        const rc = new THREE.Raycaster();
        rc.camera = this.cam; // Sprites need to know who is looking.
        for (let i = -2; i <= 2; i++) for (let j = -2; j <= 1; j++) {
          rc.set(pos, f.clone().addScaledVector(r, i * 0.13).addScaledVector(u, j * 0.09).normalize());
          const h = rc.intersectObjects(b!.scene.children, true).find((x) => (x.object as any).isMesh && x.object.name !== 'Skybox' && x.distance > 1);
          if (h) seen.push(h.distance);
        }
      }
      seen.sort((a, z) => a - z);
      this.dist = THREE.MathUtils.clamp(seen[Math.floor(seen.length * 0.35)] ?? (toC > 1 ? toC : 10), 2, 40) * 1.12;
      const back = pos.clone().addScaledVector(f, -this.dist * 0.16).add(new V3(0, this.dist * 0.04, 0));
      this.rot.setFromRotationMatrix(new THREE.Matrix4().lookAt(back, back.clone().add(f), new V3(0, 1, 0)));
      this.pivot.copy(back).addScaledVector(f, this.dist);
    } else { this.pivot.set(0, 0.5, 0); this.dist = 9; this.rot.setFromEuler(new THREE.Euler(-0.42, 0.62, 0, 'YXZ')); requestAnimationFrame(() => this.frame([])); }
    this.dirty = true;
  }
  get right(): V { return new V3(1, 0, 0).applyQuaternion(this.rot); }
  get upv(): V { return new V3(0, 1, 0).applyQuaternion(this.rot); }
  get forward(): V { return new V3(0, 0, -1).applyQuaternion(this.rot); }

  ray(x: number, y: number): THREE.Ray { const r = new THREE.Raycaster(); r.setFromCamera(new THREE.Vector2((x / this.w) * 2 - 1, 1 - (y / this.h) * 2), this.cam); return r.ray; }

  // ---------------------------------------------------------------- frame loop

  resize(w: number, h: number): void { this.w = Math.max(1, w); this.h = Math.max(1, h); const d = Math.min(devicePixelRatio || 1, 2); this.renderer.setPixelRatio(d); this.renderer.setSize(this.w, this.h, false); this.dirty = true; }

  tick(now: number): void {
    const dt = Math.min(0.1, (now - this.lastT) / 1000 || 0.016);
    this.lastT = now;
    if (this.anim) {
      const a = this.anim; a.t = Math.min(1, a.t + dt / 0.22);
      const k = 1 - (1 - a.t) ** 3;
      this.pivot.lerpVectors(a.from.p, a.to.p, k); this.rot.slerpQuaternions(a.from.q, a.to.q, k); this.dist = a.from.d + (a.to.d - a.from.d) * k;
      if (a.t >= 1) this.anim = null;
      this.dirty = true;
    }
    if (this.mode === 'fly' && this.keys.size) {
      const v = new V3(), k = this.keys;
      if (k.has('KeyW')) v.z -= 1; if (k.has('KeyS')) v.z += 1; if (k.has('KeyA')) v.x -= 1; if (k.has('KeyD')) v.x += 1; if (k.has('KeyE')) v.y += 1; if (k.has('KeyQ')) v.y -= 1;
      if (v.lengthSq()) { this.flyBoost = Math.min(3, this.flyBoost + dt * 0.9); v.normalize().multiplyScalar(this.flySpeed * ed.prefs.flySpeed * (1 + this.flyBoost) * (k.has('ShiftLeft') ? 4 : 1) * dt); this.pivot.add(v.applyQuaternion(this.rot)); this.dirty = true; } else this.flyBoost = 0;
    }
    if (this.previewParticles(dt)) this.dirty = true;
    if (ed.play === 'playing' && ed.backend) this.dirty = true;
    if (this.dirty && !this.lost && this.w > 2) { this.dirty = false; this.draw(); }
  }

  /** Selected particle systems run in the Scene view, as they do in Unity. */
  private previewParticles(dt: number): boolean {
    const n = ed.native;
    if (!n || ed.play !== 'stopped') return false;
    let any = false;
    const on = new Set(ed.ids);
    for (const go of n.world.byId.values()) for (const c of go.components as any[]) if (c.typeName === 'ParticleSystem' && c._live) {
      let sel = false;
      for (let g: any = go; g && !sel; g = g.parent) sel = on.has(g.id);
      if (sel) { c.play(); c.step(dt); any = true; } else if (c.particleCount) { c.clear(); c.isPlaying = false; any = true; }
    }
    return any;
  }

  private frameOf(): Frame | null {
    const b = ed.backend, sel = ed.nodes;
    if (!b || !sel.length || (ed.play !== 'stopped' && b.kind === 'live')) return null;
    const act = ed.active!, o = b.object3D(act.id);
    if (!o) return null;
    o.updateWorldMatrix(true, false);
    const origin = new V3();
    if (ed.pivot === 'center') { const box = new THREE.Box3(); for (const n of sel) { const x = b.object3D(n.id); if (x) { const bb = boundsOf(x); if (bb.isEmpty()) bb.expandByPoint(new V3().setFromMatrixPosition(x.matrixWorld)); box.union(bb); } } box.getCenter(origin); } else origin.setFromMatrixPosition(o.matrixWorld);
    const local = ed.space === 'local' || ed.tool === 'scale' || ed.tool === 'rect', quat = local ? o.getWorldQuaternion(new THREE.Quaternion()) : new THREE.Quaternion();
    let rect: Frame['rect'] = null;
    if (ed.tool === 'rect') { const inv = o.matrixWorld.clone().invert(), box = new THREE.Box3(), bb = new THREE.Box3(); o.traverseVisible((m: any) => { if (m.isMesh && m.geometry) { m.geometry.computeBoundingBox(); box.union(bb.copy(m.geometry.boundingBox).applyMatrix4(inv.clone().multiply(m.matrixWorld))); } }); rect = { matrix: o.matrixWorld.clone(), box }; }
    return { origin, quat, rect };
  }

  private draw(): void {
    this.place();
    const r = this.renderer, b = ed.backend, dpr = r.getPixelRatio();
    r.info.reset();
    r.setRenderTarget(null);
    r.setViewport(0, 0, this.w, this.h);
    if (!b) { r.setClearColor(0x282828, 1); r.clear(); this.p.begin(this.cam, this.w, this.h, dpr); return; }
    const scene = b.scene, native = b instanceof NativeBackend ? b : null, world = native?.world;
    scene.updateMatrixWorld();
    if (world) { world.updateEnvironment(r); world.updateShadows(this.cam); world.sky.mesh.visible = this.fx && world.settings.skybox !== 'none' && this.shading !== 'wireframe' && !this.ortho; }
    else (b as any).prepare?.(r);
    // The sky's light and the fog have just been made, if they weren't there yet. What follows is only for this view.
    const keep = { bg: scene.background, fog: scene.fog, env: scene.environment };
    if (!this.fx) { scene.fog = null; if (!world) scene.background = null; }
    if (!world?.sky.mesh.visible && !(scene.background && this.fx && !world)) scene.background = new THREE.Color(this.shading === 'wireframe' ? 0x1e1e1e : 0x474747);
    if (this.ortho && world) scene.fog = null;
    const lights: THREE.Object3D[] = [];
    if (!this.lighting) {
      scene.traverse((o: any) => { if (o.isLight && o.visible && o !== this.headlight && o !== this.headAmbient) { o.visible = false; lights.push(o); } });
      scene.environment = null;
      scene.add(this.headlight, this.headAmbient, this.headlight.target);
      this.headlight.visible = this.headAmbient.visible = true;
      this.headlight.position.copy(this.cam.position).addScaledVector(this.right, -this.dist * 0.3).addScaledVector(this.upv, this.dist * 0.4);
      this.headlight.target.position.copy(this.pivot);
      this.headlight.updateMatrixWorld(); this.headlight.target.updateMatrixWorld();
    }
    // A hidden flag on nodes; three.js only knows "visible".
    const pp: any = world && this.fx && this.lighting && this.shading === 'shaded' ? [...world.cameras].map((c) => c.gameObject.getComponent('PostProcessing')).find((c: any) => c?._live) : null;
    if (this.shading === 'wireframe') { scene.overrideMaterial = this.wireOnly; r.render(scene, this.cam); scene.overrideMaterial = null; this.after(); } else if (pp) { this.post ??= new PostPipeline(); this.post.render(r, scene, this.cam, { ...pp._values, vignette: 0, grain: 0, chromaticAberration: 0 }, 0, null, () => this.after(true)); } else {
      r.render(scene, this.cam);
      if (this.shading === 'shadedWireframe') { const auto = r.autoClear, bg = scene.background; r.autoClear = false; scene.background = null; const sky = world?.sky.mesh.visible; if (world) world.sky.mesh.visible = false; scene.overrideMaterial = this.wireMat; r.render(scene, this.cam); scene.overrideMaterial = null; r.autoClear = auto; scene.background = bg; if (world) world.sky.mesh.visible = !!sky; }
      this.after();
    }
    this.outline(scene);
    if (!this.lighting) { for (const l of lights) l.visible = true; this.headlight.removeFromParent(); this.headlight.target.removeFromParent(); this.headAmbient.removeFromParent(); }
    scene.background = keep.bg; scene.fog = keep.fog; scene.environment = keep.env;
    this.cameraPreview(scene);
    this.overlay(b, dpr);
  }

  /** Things that need the scene's depth: the grid. */
  private after(hdr = false): void {
    if (!this.grid) return;
    const u = (this.gridMesh.material as THREE.ShaderMaterial).uniforms; u.uTone.value = hdr ? 0.2 : 0.62;
    const r = this.renderer, base = ed.prefs.gridSize || 1;
    const lv = Math.log10(Math.max(0.01, this.dist / (14 * base))), lo = Math.floor(Math.max(0, lv)), size = Math.max(60, this.dist * 9);
    u.uStep.value = base * 10 ** lo; u.uMix.value = Math.min(1, Math.max(0, lv - lo) * 1.6); u.uFade.value = size * 0.5; u.u2D.value = this.is2D ? 1 : 0;
    const c = this.ortho && !this.is2D ? this.pivot : this.is2D ? this.pivot : this.cam.position;
    u.uCenter.value.copy(c);
    this.gridMesh.scale.set(size, size, 1);
    if (this.is2D) { this.gridMesh.rotation.set(0, 0, 0); this.gridMesh.position.set(c.x, c.y, 0); } else { this.gridMesh.rotation.set(-Math.PI / 2, 0, 0); this.gridMesh.position.set(c.x, 0, c.z); }
    const auto = r.autoClear;
    r.autoClear = false;
    r.render(this.overlayScene, this.cam);
    r.autoClear = auto;
  }

  private outline(scene: THREE.Scene): void {
    const ids = ed.ids, b = ed.backend!, r = this.renderer;
    if (!ids.length || !this.gizmos) return;
    const sel: any[] = [], kids: any[] = [], set = new Set(ids);
    for (const id of b.kind === 'native' ? ids : ids) { const o = b.object3D(id); o?.traverseVisible((m: any) => { if (!m.isMesh || m.name === 'Skybox') return; let own = m; while (own && !own.gameObject && own !== o) own = own.parent; const nid = b.nodeOf(m); (nid && set.has(nid) ? sel : kids).push(m); }); }
    if (!sel.length && !kids.length) return;
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    if (!this.mask || this.mask.width !== size.x || this.mask.height !== size.y) { this.mask?.dispose(); this.mask = new THREE.WebGLRenderTarget(size.x, size.y, { depthBuffer: false }); }
    const auto = r.autoClear, bg = scene.background, fog = scene.fog, cl = new THREE.Color(), al = r.getClearAlpha(), layers = this.cam.layers.mask, sm = r.shadowMap.autoUpdate;
    r.getClearColor(cl);
    r.shadowMap.autoUpdate = false;
    scene.background = null; scene.fog = null; scene.overrideMaterial = this.maskMat;
    r.setRenderTarget(this.mask); r.setClearColor(0, 0); r.autoClear = false; r.clear();
    this.cam.layers.set(LAYER);
    for (const [list, c] of [[kids, 0x00ff00], [sel, 0xff0000]] as [any[], number][]) {
      if (!list.length) continue;
      this.maskMat.color.setHex(c, THREE.LinearSRGBColorSpace);
      for (const m of list) m.layers.enable(LAYER);
      r.render(scene, this.cam);
      for (const m of list) m.layers.disable(LAYER);
    }
    this.cam.layers.mask = layers;
    scene.overrideMaterial = null; scene.background = bg; scene.fog = fog;
    r.setRenderTarget(null); r.setClearColor(cl, al);
    this.edge.material.uniforms.t.value = this.mask.texture;
    this.edge.material.uniforms.px.value.set(1 / size.x, 1 / size.y).multiplyScalar(r.getPixelRatio());
    r.render(this.edge, this.flat);
    r.autoClear = auto; r.shadowMap.autoUpdate = sm;
  }

  private cameraPreview(scene: THREE.Scene): void {
    const n = ed.active, c = n?.comps.find((x) => x.type === 'Camera'), b = ed.backend!, was = this.preview;
    this.preview = null;
    if (n && c && n.activeInHierarchy && this.gizmos && this.w > 380) {
      const o = b.object3D(n.id)!, w = Math.round(Math.min(280, this.w * 0.28)), h = Math.round(w / this.gameAspect), x = this.w - w - 10, r = this.renderer;
      const cam = c.get('projection') === 'orthographic' ? new THREE.OrthographicCamera(-c.get('orthographicSize') * this.gameAspect, c.get('orthographicSize') * this.gameAspect, c.get('orthographicSize'), -c.get('orthographicSize'), c.get('nearClipPlane'), c.get('farClipPlane')) : new THREE.PerspectiveCamera(c.get('fieldOfView'), this.gameAspect, c.get('nearClipPlane'), c.get('farClipPlane'));
      o.matrixWorld.decompose(cam.position, cam.quaternion, new V3());
      cam.updateMatrixWorld();
      const bg = scene.background, world = ed.native?.world, sky = world?.sky.mesh.visible;
      if (world) { const cf = c.get('clearFlags'); world.sky.mesh.visible = cf === 'skybox' && world.settings.skybox !== 'none'; const k = c.get('background'); scene.background = cf === 'solidColor' ? new THREE.Color().setRGB(k.r, k.g, k.b, THREE.SRGBColorSpace) : new THREE.Color(0); }
      r.setScissorTest(true); r.setViewport(x, 10, w, h); r.setScissor(x, 10, w, h);
      r.render(scene, cam);
      r.setScissorTest(false); r.setViewport(0, 0, this.w, this.h);
      scene.background = bg; if (world) world.sky.mesh.visible = !!sky;
      this.preview = { node: n, comp: c, x, y: this.h - h - 10, w, h };
    }
    if (JSON.stringify([was?.w, was?.h, was?.x, was?.node.name]) !== JSON.stringify([this.preview?.w, this.preview?.h, this.preview?.x, this.preview?.node.name])) this.onOverlay();
  }

  private icons: { id: string; x: number; y: number; r: number }[] = [];
  private overlay(b: NonNullable<typeof ed.backend>, dpr: number): void {
    const p = this.p;
    p.begin(this.cam, this.w, this.h, dpr);
    this.icons = [];
    if (this.gizmos) {
      const list: { id: string; x: number; y: number; z: number; icon: string; size: number }[] = [];
      for (const n of b.byId.values()) {
        if (!n.activeInHierarchy || ed.hidden.has(n.id)) continue;
        const c = n.comps.find((x) => SCENE_ICONS[x.type]);
        if (!c) continue;
        const o = b.object3D(n.id), q = o && p.px(new V3().setFromMatrixPosition(o.matrixWorld));
        if (q && q.x > -30 && q.y > -30 && q.x < this.w + 30 && q.y < this.h + 30) list.push({ id: n.id, ...q, icon: SCENE_ICONS[c.type], size: Math.max(14, Math.min(34, 150 / Math.max(3, q.z))) * ed.prefs.iconSize });
      }
      for (const i of list.sort((x, y) => y.z - x.z)) { const sel = ed.ids.includes(i.id); if (sel && ed.tool !== 'hand') continue; p.icon(i.icon, i.x, i.y, i.size, 0.92); this.icons.push({ id: i.id, x: i.x, y: i.y, r: i.size / 2 + 3 }); }
      for (const n of ed.nodes) { const o = b.object3D(n.id); if (o && n.activeInHierarchy) drawComponents(p, n, o, this.gameAspect, (b as any).geometryOf?.(n.id) ?? (o as any).gameObject?.getComponent('MeshFilter')?.geometry ?? null); }
    }
    const dots = this.dots();
    for (const d of dots) p.dot(d.at, 3.6, this.dot && this.dot.d.dir.distanceTo(d.dir) < 0.01 ? '#F6F232' : '#91F48B');
    const f = this.frameOf();
    if (f && !this.editing && this.canEdit()) this.handles.draw(p, f, ed.tool);
    this.orient(p);
    if (this.marquee) { const m = this.marquee; p.g.fillStyle = 'rgba(58,121,187,.16)'; p.g.strokeStyle = 'rgba(140,190,235,.95)'; p.g.lineWidth = 1; p.g.fillRect(m.x, m.y, m.w, m.h); p.g.strokeRect(m.x + 0.5, m.y + 0.5, m.w, m.h); }
  }

  private dots(): Dot[] {
    const e = this.editing, b = ed.backend, n = e ? b?.byId.get(e.node) : ed.active, c = e ? n?.comps.find((x) => x.id === e.comp) : n?.comps.find((x) => x.type === 'Light'), o = n && b?.object3D(n.id);
    return c && o && this.canEdit() && this.gizmos ? dotsFor(c, o) : [];
  }
  private canEdit(): boolean { return ed.play === 'stopped' && !ed.backend?.blocked && !ed.backend?.busy; }

  // ---------------------------------------------------------------- orientation gizmo

  private oc = { x: 0, y: 48 };
  private cones(): { d: V; c: string; l: string }[] { return [{ d: new V3(1, 0, 0), c: '#DB3E1D', l: 'x' }, { d: new V3(0, 1, 0), c: '#9AF348', l: 'y' }, { d: new V3(0, 0, 1), c: '#3A7AF8', l: 'z' }, { d: new V3(-1, 0, 0), c: '#BDBDBD', l: '' }, { d: new V3(0, -1, 0), c: '#BDBDBD', l: '' }, { d: new V3(0, 0, -1), c: '#BDBDBD', l: '' }]; }
  private orient(p: Painter): void {
    this.oc = { x: this.w - 50, y: 50 };
    const inv = this.rot.clone().invert(), g = p.g, hot = this.orientHit(this.mouse.x, this.mouse.y);
    for (const a of this.cones().map((a) => ({ ...a, v: a.d.clone().applyQuaternion(inv) })).sort((x, y) => x.v.z - y.v.z)) {
      const { x, y } = this.oc, n = a.v, base = new V3().copy(n).multiplyScalar(30), tip = new V3().copy(n).multiplyScalar(9), u = new V3().crossVectors(Math.abs(n.y) < 0.9 ? new V3(0, 1, 0) : new V3(1, 0, 0), n).normalize(), w = new V3().crossVectors(n, u), ring: V[] = [];
      for (let i = 0; i < 16; i++) { const t = (i / 16) * Math.PI * 2; ring.push(base.clone().addScaledVector(u, Math.cos(t) * 8).addScaledVector(w, Math.sin(t) * 8)); }
      const shape = (pts: V[], c: string) => { const q = pts.map((v) => ({ x: x + v.x, y: y - v.y })); q.sort((s, t) => s.x - t.x || s.y - t.y); const cr = (o: any, s: any, t: any) => (s.x - o.x) * (t.y - o.y) - (s.y - o.y) * (t.x - o.x), lo: any[] = [], up: any[] = []; for (const k of q) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], k) <= 0) lo.pop(); lo.push(k); } for (const k of q.reverse()) { while (up.length > 1 && cr(up[up.length - 2], up[up.length - 1], k) <= 0) up.pop(); up.push(k); } g.beginPath(); [...lo.slice(0, -1), ...up.slice(0, -1)].forEach((k, i) => (i ? g.lineTo(k.x, k.y) : g.moveTo(k.x, k.y))); g.closePath(); g.fillStyle = c; g.fill(); };
      const fade = Math.abs(n.z) > 0.97 ? '55' : '';
      shape([...ring, tip], (hot === a.d.toArray().join() ? '#F6F232' : a.c) + fade);
      if (n.z > 0) { g.beginPath(); ring.forEach((v, i) => (i ? g.lineTo(x + v.x, y - v.y) : g.moveTo(x + v.x, y - v.y))); g.closePath(); g.fillStyle = 'rgba(0,0,0,.18)'; g.fill(); }
      if (a.l && Math.abs(n.z) < 0.97) p.text(a.l, x + n.x * 43, y - n.y * 43, '#fff', 'center', '600 11px Inter');
    }
    g.fillStyle = hot === 'c' ? '#F6F232' : '#D8D8D8'; g.beginPath(); (g as any).roundRect?.(this.oc.x - 6, this.oc.y - 6, 12, 12, 2); g.fill();
  }
  private orientHit(mx: number, my: number): string | null {
    const { x, y } = this.oc;
    if (Math.hypot(mx - x, my - y) > 50) return null;
    if (Math.abs(mx - x) < 8 && Math.abs(my - y) < 8) return 'c';
    const inv = this.rot.clone().invert();
    let best: string | null = null, bz = -2;
    for (const a of this.cones()) { const n = a.d.clone().applyQuaternion(inv); if (Math.abs(n.z) > 0.97) continue; if (segDist({ x: mx, y: my }, { x: x + n.x * 12, y: y - n.y * 12 }, { x: x + n.x * 34, y: y - n.y * 34 }) < 9 && n.z > bz) { bz = n.z; best = a.d.toArray().join(); } }
    return best;
  }

  // ---------------------------------------------------------------- picking

  pick(x: number, y: number): { id: string; point: V; normal: V | null } | null {
    const b = ed.backend;
    if (!b) return null;
    for (const i of [...this.icons].reverse()) if (Math.hypot(i.x - x, i.y - y) < i.r) return { id: i.id, point: new V3().setFromMatrixPosition(b.object3D(i.id)!.matrixWorld), normal: null };
    const rc = new THREE.Raycaster();
    this.place();
    rc.setFromCamera(new THREE.Vector2((x / this.w) * 2 - 1, 1 - (y / this.h) * 2), this.cam);
    const u = this.p.unit(this.pivot) || 0.01;
    rc.params.Points = { threshold: u * 5 }; rc.params.Line = { threshold: u * 5 };
    const vis = (o: any) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
    for (const h of rc.intersectObjects(b.scene.children, true)) { if (!vis(h.object) || h.object.name === 'Skybox') continue; const id = b.nodeOf(h.object); if (id && b.byId.has(id)) return { id, point: h.point, normal: h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : null }; }
    return null;
  }

  /** A click selects the whole prefab first, then the part inside it. */
  private resolvePick(id: string): string {
    const b = ed.backend!, n = b.byId.get(id)!;
    if (!n.prefab || n.prefab.isRoot) return id;
    const root = n.prefab.root, inside = ed.ids.some((s) => { for (let x: GNode | null = b.byId.get(s) ?? null; x; x = x.parent) if (x.id === root) return true; return false; });
    return inside ? id : root;
  }

  /** Where something dropped or created at the mouse should go. */
  dropPoint(x: number, y: number): V {
    const h = this.pick(x, y);
    if (h?.normal) return h.point;
    const r = this.ray(x, y), q = r.intersectPlane(new THREE.Plane(new V3(0, 1, 0), 0), new V3());
    return q && q.distanceTo(this.cam.position) < this.dist * 12 ? q : r.at(this.dist, new V3());
  }

  // ---------------------------------------------------------------- input

  private pos(e: { clientX: number; clientY: number }) { const r = this.canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }

  private bind(): void {
    const c = this.canvas;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener('pointerdown', (e) => this.down(e));
    c.addEventListener('pointermove', (e) => this.move(e));
    c.addEventListener('pointerup', (e) => this.up(e));
    c.addEventListener('pointercancel', (e) => { this.touches.delete(e.pointerId); this.finish(true); });
    c.addEventListener('pointerleave', () => { if (!this.mode) { this.mouse = { x: -1, y: -1 }; if (this.handles.hot) { this.handles.hot = null; } this.dirty = true; } });
    c.addEventListener('dblclick', (e) => { const h = this.pick(this.pos(e).x, this.pos(e).y); if (h) this.frame([this.resolvePick(h.id)]); });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.anim = null;
      if (this.mode === 'fly') { this.flySpeed = THREE.MathUtils.clamp(this.flySpeed * (e.deltaY < 0 ? 1.15 : 0.87), 0.2, 400); this.readout = { ...this.last, text: `Speed ${this.flySpeed.toFixed(1)}` }; this.onOverlay(); return; }
      const d = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY, k = Math.exp(THREE.MathUtils.clamp(d, -160, 160) * (e.ctrlKey ? 0.008 : 0.0016));
      if (!this.ortho && this.dist * k < 0.15) this.pivot.addScaledVector(this.forward, this.dist * (1 - k)); else this.dist = Math.min(20000, this.dist * k);
      this.dirty = true;
    }, { passive: false });
    addEventListener('keydown', (e) => { if (this.mode === 'fly') { this.keys.add(e.code); e.preventDefault(); e.stopImmediatePropagation(); } if (e.key === 'Escape' && (this.mode === 'handle' || this.mode === 'dot')) { e.stopImmediatePropagation(); this.finish(true); } }, true);
    addEventListener('keyup', (e) => this.keys.delete(e.code), true);
    addEventListener('blur', () => { this.keys.clear(); if (this.mode && this.mode !== 'handle') this.finish(true); });
  }

  private down(e: PointerEvent): void {
    const m = this.pos(e);
    this.canvas.setPointerCapture(e.pointerId);
    this.anim = null;
    this.start = { ...m, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey };
    this.last = { ...m };
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, m);
      if (this.touches.size === 2) { if (this.mode === 'handle') this.finish(true); this.mode = 'pan'; const [a, b] = [...this.touches.values()]; this.pinch = Math.hypot(a.x - b.x, a.y - b.y); return; }
    }
    if (this.mode) return;
    const mac = e.ctrlKey && e.button === 0 && /mac/i.test(navigator.platform);
    if (e.button === 2 || mac) { this.mode = e.altKey ? 'zoom' : this.is2D ? 'pan' : this.ortho ? 'orbit' : 'fly'; this.flyBoost = 0; this.canvas.style.cursor = 'crosshair'; return; }
    if (e.button === 1) { this.mode = 'pan'; e.preventDefault(); this.canvas.style.cursor = 'grabbing'; return; }
    const o = this.orientHit(m.x, m.y);
    if (o) { if (o === 'c') this.setOrtho(!this.ortho); else this.lookAlong(new V3(...(o.split(',').map(Number) as [number, number, number]))); this.mode = null; return; }
    if (e.altKey) { this.mode = this.is2D ? 'pan' : 'orbit'; this.canvas.style.cursor = 'move'; return; }
    if (ed.tool === 'hand') { this.mode = 'pan'; this.canvas.style.cursor = 'grabbing'; return; }
    if (this.canEdit() && this.beginDot(m)) return;
    const f = this.frameOf();
    if (f && this.canEdit() && !this.editing) { this.place(); this.p.begin(this.cam, this.w, this.h, this.renderer.getPixelRatio()); const part = this.handles.pick(this.p, f, ed.tool, m); if (part) { this.beginHandle(part, f, m, e); this.dirty = true; return; } }
    this.dirty = true;
    this.mode = 'click';
  }

  private beginHandle(part: string, f: Frame, m: { x: number; y: number }, e: PointerEvent): void {
    const b = ed.backend!;
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && ed.native) { ed.select(ed.native.duplicate(ed.ids)); }
    const ids = ed.native ? ed.native.top(ed.ids) : topOf(ed.nodes);
    this.drag0 = ids.map((id) => {
      const o = b.object3D(id)!, t = b.transformOf(id);
      o.updateWorldMatrix(true, false);
      return { id, world: o.matrixWorld.clone(), parentInv: o.parent ? o.parent.matrixWorld.clone().invert() : new THREE.Matrix4(), pos: new V3(...(t.position as [number, number, number])), rot: t.rotation, scale: new V3(...(t.scale as [number, number, number])), order: o.rotation.order as THREE.EulerOrder };
    });
    this.handles.begin(this.p, f, part, m, this.ray(m.x, m.y));
    this.mode = 'handle';
    this.dragKey = 'drag' + performance.now();
  }

  private applyDelta(d: Delta, m: { x: number; y: number }): void {
    const b = ed.backend!, c = this.handles['drag']!.f.origin as V, list: TransformEdit[] = [], shared = ed.pivot === 'center' && this.drag0.length > 1;
    const digits = Math.max(1, Math.min(4, Math.ceil(-Math.log10(Math.max(1e-5, this.p.unit(c)))))), rd = (v: V) => v.toArray().map((x) => Math.round(x * 10 ** digits) / 10 ** digits);
    // Only the axes that moved are rounded, so untouched numbers stay as they were written.
    const mix = (v: V, was: V) => rd(v).map((x, i) => (Math.abs(v.getComponent(i) - was.getComponent(i)) < 1e-6 ? was.getComponent(i) : x));
    for (const s of this.drag0) {
      const p0 = new V3().setFromMatrixPosition(s.world);
      if (d.move) list.push({ id: s.id, position: mix(p0.clone().add(d.move).applyMatrix4(s.parentInv), s.pos) });
      else if (d.rotate) {
        const pq = new THREE.Quaternion(), wq = new THREE.Quaternion(), t = new V3();
        s.parentInv.decompose(t, pq, new V3()); s.world.decompose(t, wq, new V3());
        const q = pq.multiply(d.rotate.clone().multiply(wq)), e: TransformEdit = { id: s.id, rotation: eulerNear(q, s.rot, s.order).map((x) => Math.round(x * 100) / 100) };
        if (shared || ed.pivot === 'center') { const np = p0.clone().sub(c).applyQuaternion(d.rotate).add(c); if (np.distanceTo(p0) > 1e-5) e.position = mix(np.applyMatrix4(s.parentInv), s.pos); }
        list.push(e);
      } else if (d.scale) {
        const e: TransformEdit = { id: s.id, scale: s.scale.clone().multiply(d.scale).toArray().map((x) => Math.round(x * 1000) / 1000) };
        if (d.about) { const local = d.about.clone().applyMatrix4(s.world.clone().invert()), after = local.clone().multiply(d.scale), shift = local.sub(after).applyMatrix4(new THREE.Matrix4().extractRotation(s.world)); const sc = new V3().setFromMatrixScale(s.world); shift.copy(d.about.clone().applyMatrix4(s.world.clone().invert()).sub(after).multiply(sc)).applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(s.world))); e.position = rd(p0.clone().add(shift).applyMatrix4(s.parentInv)); } else if (shared) { const k = d.scale; e.position = rd(p0.clone().sub(c).multiply(k).add(c).applyMatrix4(s.parentInv)); }
        list.push(e);
      }
    }
    b.setTransforms(list, { merge: this.dragKey, label: d.move ? 'Move' : d.rotate ? 'Rotate' : 'Scale' });
    this.readout = d.text ? { x: m.x, y: m.y, text: d.text } : null;
    this.onOverlay();
  }

  private beginDot(m: { x: number; y: number }): boolean {
    this.place(); this.p.begin(this.cam, this.w, this.h, this.renderer.getPixelRatio()); this.dirty = true;
    for (const d of this.dots()) {
      const q = this.p.px(d.at);
      if (!q || Math.hypot(q.x - m.x, q.y - m.y) > 9) continue;
      const n = this.editing ? ed.backend!.byId.get(this.editing.node)! : ed.active!, c = this.editing ? n.comps.find((x) => x.id === this.editing!.comp)! : n.comps.find((x) => x.type === 'Light')!;
      this.dot = { d, node: n.id, comp: c.id, values: c, start: this.along(d, m) };
      this.mode = 'dot'; this.dragKey = 'dot' + performance.now();
      return true;
    }
    return false;
  }
  private along(d: Dot, m: { x: number; y: number }): V { const r = this.ray(m.x, m.y), eye = this.p.toEye(d.at), n = new V3().crossVectors(d.dir, new V3().crossVectors(eye, d.dir)).normalize(); return r.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, d.at), new V3()) ?? d.at.clone(); }

  private move(e: PointerEvent): void {
    const m = this.pos(e), dx = m.x - this.last.x, dy = m.y - this.last.y;
    this.mouse = m;
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
      this.touches.set(e.pointerId, m);
      if (this.touches.size === 2) { const [a, b] = [...this.touches.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (this.pinch) this.dist = THREE.MathUtils.clamp((this.dist * this.pinch) / d, 0.1, 20000); this.pinch = d; this.panBy(dx / 2, dy / 2); this.last = m; this.dirty = true; return; }
    }
    if (!this.mode) {
      const f = this.frameOf(), hot = f && this.canEdit() && !this.editing && !e.altKey ? this.handles.pick(this.p, f, ed.tool, m) : null;
      if (hot !== this.handles.hot || this.orientHit(m.x, m.y)) { this.handles.hot = hot; this.dirty = true; }
      this.canvas.style.cursor = ed.tool === 'hand' ? 'grab' : hot || this.orientHit(m.x, m.y) ? 'pointer' : 'default';
      return;
    }
    this.last = m;
    if (this.mode === 'click') {
      if (Math.hypot(m.x - this.start.x, m.y - this.start.y) < (e.pointerType === 'touch' ? 9 : 4)) return;
      this.mode = e.pointerType === 'touch' ? 'orbit' : 'marquee';
    }
    if (this.mode === 'fly') { const k = 0.0034; this.turn(-dx * k, -dy * k, true); } else if (this.mode === 'orbit') this.turn(-dx * 0.0072, -dy * 0.0072, false);
    else if (this.mode === 'pan') this.panBy(dx, dy);
    else if (this.mode === 'zoom') this.dist = Math.max(0.05, this.dist * Math.exp(-(dx - dy) * 0.006));
    else if (this.mode === 'marquee') this.marquee = { x: Math.min(m.x, this.start.x), y: Math.min(m.y, this.start.y), w: Math.abs(m.x - this.start.x), h: Math.abs(m.y - this.start.y) };
    else if (this.mode === 'handle') {
      const step = e.ctrlKey || e.metaKey, d = this.handles.update(this.p, m, this.ray(m.x, m.y), { on: step || ed.snap, absolute: ed.snap && !step, move: ed.prefs.moveSnap, rotate: ed.prefs.rotateSnap, scale: ed.prefs.scaleSnap }, e.shiftKey);
      if (d) this.applyDelta(d, m);
    } else if (this.mode === 'dot' && this.dot) {
      const t = this.dot, amt = this.along(t.d, m).sub(t.start).dot(t.d.dir), set = t.d.apply(t.values, amt, e.altKey);
      ed.project.group('Edit Handle', () => { for (const [k, v] of Object.entries(set)) ed.backend!.setProp([{ node: t.node, comp: t.comp }], k, v); }, this.dragKey);
      this.readout = { ...m, text: Object.entries(set).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(' ') : v}`).join('   ') }; this.onOverlay();
    }
    this.dirty = true;
  }
  private panBy(dx: number, dy: number): void { const k = (2 * this.dist * Math.tan(Math.PI / 6)) / this.h; this.pivot.addScaledVector(this.right, -dx * k).addScaledVector(this.upv, dy * k); }
  private turn(yaw: number, pitch: number, aroundEye: boolean): void {
    const eye = this.pivot.clone().addScaledVector(this.forward, -this.dist), e = new THREE.Euler().setFromQuaternion(this.rot, 'YXZ');
    e.y += yaw; e.x = THREE.MathUtils.clamp(e.x + pitch, -Math.PI / 2, Math.PI / 2); e.z = 0;
    this.rot.setFromEuler(e);
    if (aroundEye) this.pivot.copy(eye).addScaledVector(this.forward, this.dist);
  }

  private up(e: PointerEvent): void {
    const m = this.pos(e);
    this.touches.delete(e.pointerId);
    if (this.mode === 'click') {
      const h = this.pick(m.x, m.y), multi = e.shiftKey || e.ctrlKey || e.metaKey;
      if (h) ed.select(this.resolvePick(h.id), multi ? { toggle: true } : {}); else if (!multi) ed.select(null);
    } else if (this.mode === 'marquee' && this.marquee) {
      const r = this.marquee, b = ed.backend, ids: string[] = [];
      if (b && r.w > 2 && r.h > 2) for (const n of b.byId.values()) {
        if (!n.activeInHierarchy || ed.hidden.has(n.id) || (n.prefab && !n.prefab.isRoot && b.kind === 'native')) continue;
        const o = b.object3D(n.id), own = o?.children.some((c: any) => (c.isMesh || c.isPoints || c.isLine || c.isSprite) && b.nodeOf(c) === n.id) || (o as any)?.isMesh || this.icons.some((i) => i.id === n.id) || n.prefab?.isRoot;
        if (!o || !own) continue;
        const bb = boundsOf(o), pts = bb.isEmpty() ? [new V3().setFromMatrixPosition(o.matrixWorld)] : [bb.getCenter(new V3())];
        if (pts.some((v) => { const q = this.p.px(v); return q && q.x >= r.x && q.x <= r.x + r.w && q.y >= r.y && q.y <= r.y + r.h; })) ids.push(n.id);
      }
      ed.select(ids, { add: this.start.shift || this.start.ctrl });
    }
    this.finish(false);
  }
  private finish(cancel: boolean): void {
    const edited = this.mode === 'handle' || this.mode === 'dot';
    this.mode = null; this.marquee = null; this.readout = null; this.dot = null; this.keys.clear();
    this.handles.end(); this.canvas.style.cursor = ''; this.dirty = true;
    if (edited) { const s = ed.project.undoStack[ed.project.undoStack.length - 1]; if (cancel && s?.merge === this.dragKey) { ed.project.undo(); ed.project.redoStack.pop(); ed.emit('history'); } else ed.project.seal(); }
    this.onOverlay();
  }

  /** Moves the selected objects to the view's pivot. */
  moveToView(): void { this.toView(false); }
  /** Puts the selected object (often a camera) exactly where the Scene view is looking from. */
  alignWithView(): void { this.toView(true); }
  private toView(align: boolean): void {
    const b = ed.backend, id = ed.active?.id;
    if (!b || !id) return;
    this.place();
    const o = b.object3D(id)!, inv = o.parent ? o.parent.matrixWorld.clone().invert() : new THREE.Matrix4(), t = b.transformOf(id);
    if (align) { const d = decompose(inv.multiply(new THREE.Matrix4().compose(this.cam.position, this.rot, new V3(1, 1, 1))), t.rotation, o.rotation.order as THREE.EulerOrder); b.setTransforms([{ id, position: d.position, rotation: d.rotation }], { label: 'Align With View' }); } else b.setTransforms([{ id, position: this.pivot.clone().applyMatrix4(inv).toArray() }], { label: 'Move To View' });
  }
  alignToSelected(): void { const o = ed.active && ed.backend?.object3D(ed.active.id); if (!o) return; const q = o.getWorldQuaternion(new THREE.Quaternion()), p = new V3().setFromMatrixPosition(o.matrixWorld); this.glide(p.addScaledVector(new V3(0, 0, -1).applyQuaternion(q), this.dist), q, this.dist); }
  screenshot(): string { this.draw(); return this.canvas.toDataURL('image/png'); }
}

function topOf(nodes: GNode[]): string[] { const s = new Set(nodes.map((n) => n.id)); return nodes.filter((n) => { for (let p = n.parent; p; p = p.parent) if (s.has(p.id)) return false; return true; }).map((n) => n.id); }

export let view: SceneView | null = null;
export const setView = (v: SceneView) => { view = v; (ed as any).view = v; };
