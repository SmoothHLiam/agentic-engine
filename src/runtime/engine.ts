import * as THREE from 'three';
import { World } from './world.ts';
import { Behaviour, GameObject, setRegisterHook } from './gameobject.ts';
import { InputSystem } from './input.ts';
import { AudioSystem } from './audio.ts';
import { PostPipeline } from './post.ts';
import type { PhysicsWorld } from './physics.ts';
import { parseMarkup, getAttr, SCENE_TYPE, type MNode } from '../shared/markup.ts';
import { readScene, resolveObject } from '../shared/resolve.ts';
import { cloneValue } from './gameobject.ts';
import './components/render.ts';
import './components/effects.ts';
import './components/animation.ts';
import './components/orbit.ts';
import { PhysicsWorld as Physics3D } from './physics.ts';

export const VERSION = '1.0.0';

export interface SceneSource { name: string; text: string; roots: MNode[] }

/** What the editor puts on the page before the engine loads. Absent in exported pages. */
export interface EditorHook {
  mode: 'play' | 'preview';
  onEngine(e: Engine): void;
  scene?: string;
}

const PHYSICS_TYPES = /<(Rigidbody|\w*Collider|CharacterController|\w*Joint)\b/;

declare const __PHYSICS_URL__: string;

let rapier: Promise<any> | null = null;
/** Physics is a separate download, fetched only by scenes that use it. */
export function loadPhysics(): Promise<any> {
  const g = globalThis as any;
  return (rapier ??= (async () => {
    const mod = g.__AE_PHYSICS__ ?? (await import(/* @vite-ignore */ typeof __PHYSICS_URL__ === 'string' && __PHYSICS_URL__ ? __PHYSICS_URL__ : new URL('./physics.js' + new URL(import.meta.url).search, import.meta.url).href));
    return mod.ready ? await mod.ready() : mod;
  })());
}

export class Engine {
  static current: Engine | null = null;
  readonly world: World;
  readonly renderer: THREE.WebGLRenderer;
  readonly canvas: HTMLCanvasElement;
  readonly input = new InputSystem();
  readonly audio: AudioSystem | null = null;
  physics: PhysicsWorld | null = null;
  scenes: SceneSource[] = [];
  sceneName = '';
  readonly preview: boolean;
  running = false;
  paused = false;
  // Time
  deltaTime = 0; unscaledDeltaTime = 0; time = 0; unscaledTime = 0; timeScale = 1; frameCount = 0;
  private acc = 0;
  private last = 0;
  private post: PostPipeline | null = null;
  private nextScene: string | null = null;
  private size = { w: 0, h: 0 };
  private readyFns: ((e: Engine) => void)[] = [];
  private isReady = false;
  /** Called after every frame. The editor uses it for stats and live values. */
  onFrame: (() => void) | null = null;
  onSceneLoaded: (() => void) | null = null;

  constructor(o: { canvas?: HTMLCanvasElement; preview?: boolean } = {}) {
    this.preview = !!o.preview;
    this.canvas = o.canvas ?? makeCanvas();
    this.world = new World({ editor: this.preview });
    (this.world as any).host = this;
    GameObject.defaultWorld = this.world;
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setClearColor(0x000000, 0);
    if (!this.preview) { this.audio = new AudioSystem(this.world); this.world.audio = this.audio; this.input.attach(this.canvas); }
    this.canvas.tabIndex = 0;
    Engine.current = this;
    new ResizeObserver(() => this.resize()).observe(this.canvas);
    this.resize();
  }

  /** Runs once the scene is built, or right away if it already is. */
  onReady(fn: (e: Engine) => void): void { if (this.isReady) fn(this); else this.readyFns.push(fn); }

  get mainCamera(): any {
    let best: any = null;
    for (const c of this.world.cameras) if (!best || c._values.depth > best._values.depth || (c._values.depth === best._values.depth && c.gameObject.tag === 'MainCamera' && best.gameObject.tag !== 'MainCamera')) best = c;
    return best;
  }

  resize(): void {
    const w = Math.max(1, this.canvas.clientWidth), h = Math.max(1, this.canvas.clientHeight);
    const pr = Math.min(globalThis.devicePixelRatio || 1, this.world.settings.pixelRatio);
    if (w === this.size.w && h === this.size.h && pr === this.renderer.getPixelRatio()) return;
    this.size = { w, h };
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.world.scene.userData.view = { width: w, height: h };
    if (!this.running || this.paused) this.render();
  }

  // ---------------------------------------------------------------- scenes

  setSources(texts: string[]): void {
    this.scenes = texts.map((text, i) => {
      const { roots, diagnostics } = parseMarkup(text);
      for (const d of diagnostics) if (d.severity === 'error') this.world.log('error', `Scene markup: ${d.message}`);
      return { text, roots, name: getAttr(readScene(roots).scene ?? ({ attrs: [] } as any), 'name') ?? `Scene ${i + 1}` };
    });
  }

  async load(name?: string): Promise<void> {
    const src = this.scenes.find((s) => s.name === name) ?? (name ? null : this.scenes[0]);
    if (!src) { this.world.log('error', name ? `There is no scene called "${name}".` : 'This page has no scene.'); return; }
    this.unload();
    this.sceneName = src.name;
    const doc = readScene(src.roots);
    // Materials, prefabs and so on are shared by every scene in the page.
    const assets = [...doc.assets, ...this.scenes.filter((s) => s !== src).flatMap((s) => readScene(s.roots).assets)];
    this.world.setSettings(doc.settings);
    this.world.setAssets(assets);
    if (!this.preview && this.scenes.some((s) => PHYSICS_TYPES.test(s.text))) await this.ensurePhysics();
    let n = 0;
    this.world.sync(doc.objects.map((o) => resolveObject(o, this.world.assets.prefab, () => 'o' + n++)));
    if (this.physics && this.physics.steps === 0) this.physics.flush();
    this.resize();
    await this.world.assets.settled(this.preview ? 1500 : 6000);
    this.onSceneLoaded?.();
  }

  async ensurePhysics(): Promise<void> {
    if (this.physics) return;
    try {
      const R = await loadPhysics();
      this.physics = new Physics3D(this.world, R);
      this.world.physics = this.physics;
    } catch (e) { this.world.log('error', `Physics couldn't be loaded, so nothing will fall or collide. ${(e as Error).message}`, e); }
  }

  private unload(): void {
    this.world.clear();
    if (this.physics) { this.physics.dispose(); this.physics = null; this.world.physics = null; }
    this.acc = 0; this.time = 0; this.world.time = 0; this.frameCount = 0;
  }

  /** Switches scene at the end of the frame. */
  loadScene(name: string): void { this.nextScene = name; }
  reloadScene(): void { this.nextScene = this.sceneName; }

  // ---------------------------------------------------------------- loop

  async start(): Promise<void> {
    if (!this.isReady) {
      await this.load((globalThis as any).__AE_EDITOR__?.scene);
      this.isReady = true;
      for (const f of this.readyFns.splice(0)) try { f(this); } catch (e) { this.world.log('error', String(e), e); }
    }
    if (this.preview) { this.render(); return; }
    this.running = true;
    this.last = performance.now();
    this.renderer.setAnimationLoop((t) => this.frame(t));
  }

  private frame(now: number): void {
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (this.paused) { this.onFrame?.(); return; }
    this.tick(dt);
  }

  pause(v = true): void { this.paused = v; this.audio?.pause(v); this.last = performance.now(); }
  /** Runs exactly one frame while paused. */
  step(): void { this.tick(1 / 60); }

  tick(realDt: number): void {
    const w = this.world, dt = realDt * this.timeScale;
    this.unscaledDeltaTime = realDt; this.deltaTime = dt;
    this.unscaledTime += realDt; this.time += dt; w.time = this.time;
    this.frameCount++;
    this.input.pollGamepad();
    this.input.begin(realDt);
    w.runStarts();
    const fixed = w.settings.fixedTimestep as number, P = this.physics;
    this.acc = Math.min(this.acc + dt, fixed * 8);
    P?.beginFrame(dt);
    const keep = this.deltaTime;
    while (this.acc >= fixed) {
      this.acc -= fixed;
      this.deltaTime = fixed;
      for (const b of [...w.behaviours]) if (b._started && b._live) w.call(b, 'fixedUpdate', fixed);
      P?.step(fixed);
    }
    this.deltaTime = keep;
    P?.endFrame(this.acc / fixed);
    w.runStarts();
    this.mouseEvents();
    const list = [...w.behaviours];
    for (const b of list) if (b._started && b._live) w.call(b, 'update', dt);
    for (const b of list) if (b._routines.length) { for (const r of [...b._routines]) if (b._live || !b._started) try { r.step(dt); } catch (e) { r.done = true; w.log('error', `Error in a coroutine of ${b.typeName}: ${(e as Error).message}`, e); } b._routines = b._routines.filter((r: any) => !r.done); }
    for (const c of [...w.ticking]) if (c.typeName !== 'OrbitCamera' && c.typeName !== 'TrailRenderer') c._tick!(dt);
    for (const b of list) if (b._started && b._live) w.call(b, 'lateUpdate', dt);
    // After every script has moved things: cameras that follow, trails that lag behind.
    for (const c of [...w.ticking]) if (c.typeName === 'OrbitCamera' || c.typeName === 'TrailRenderer') c._tick!(dt);
    w.flushDestroyed();
    this.render();
    this.audio?.update(this.mainCamera?.camera ?? null);
    this.input.end();
    this.onFrame?.();
    if (this.nextScene) { const n = this.nextScene; this.nextScene = null; this.renderer.setAnimationLoop(null); this.load(n).then(() => { this.last = performance.now(); this.renderer.setAnimationLoop((t) => this.frame(t)); }); }
  }

  render(): void {
    const w = this.world, cam = this.mainCamera;
    w.updateEnvironment(this.renderer);
    if (!cam) { this.renderer.setClearColor(0x000000, 1); this.renderer.clear(); return; }
    const v = cam._values, solid = v.clearFlags === 'solidColor';
    cam.setAspect(this.size.w / this.size.h);
    w.scene.updateMatrixWorld();
    cam.camera.updateMatrixWorld();
    w.updateShadows(cam.camera);
    w.sky.mesh.visible = v.clearFlags === 'skybox' && w.settings.skybox !== 'none';
    w.scene.background = solid ? new THREE.Color().copy(v.background) : null;
    this.renderer.setClearColor(0x000000, v.clearFlags === 'transparent' ? 0 : 1);
    const pp = cam.gameObject.getComponent('PostProcessing');
    if (pp?._live) { this.post ??= new PostPipeline(); this.post.render(this.renderer, w.scene, cam.camera, pp._values as any, this.unscaledTime); } else { this.renderer.setRenderTarget(null); this.renderer.render(w.scene, cam.camera); }
  }

  // ---------------------------------------------------------------- mouse callbacks on objects

  private hover: GameObject | null = null;
  private grabbed: GameObject | null = null;
  private static MOUSE = ['onMouseDown', 'onMouseUp', 'onMouseEnter', 'onMouseExit', 'onMouseOver', 'onMouseDrag'];
  private mouseEvents(): void {
    let any = false;
    for (const b of this.world.behaviours) if (Engine.MOUSE.some((m) => typeof (b as any)[m] === 'function')) { any = true; break; }
    if (!any) return;
    const cam = this.mainCamera;
    if (!cam) return;
    const rc = new THREE.Raycaster();
    const m = this.input.mousePosition;
    rc.setFromCamera(new THREE.Vector2((m.x / this.size.w) * 2 - 1, (m.y / this.size.h) * 2 - 1), cam.camera);
    let hit: GameObject | null = null;
    for (const h of rc.intersectObjects(this.world.rootObjects.map((g) => g.object3D), true)) {
      if (!(h.object as any).isMesh || !h.object.visible) continue;
      let g: GameObject | null = null;
      for (let o: any = h.object; o && !g; o = o.parent) g = o.gameObject ?? null;
      while (g && !g.components.some((c) => c instanceof Behaviour && Engine.MOUSE.some((x) => typeof (c as any)[x] === 'function'))) g = g.parent;
      hit = g;
      break;
    }
    const send = (g: GameObject | null, fn: string) => { if (g && !g.destroyed) for (const c of [...g.components]) if (c instanceof Behaviour && c._live) this.world.call(c, fn); };
    if (hit !== this.hover) { send(this.hover, 'onMouseExit'); this.hover = hit; send(hit, 'onMouseEnter'); }
    send(hit, 'onMouseOver');
    if (this.input.getMouseButtonDown(0)) { this.grabbed = hit; send(hit, 'onMouseDown'); }
    if (this.grabbed && this.input.getMouseButton(0)) send(this.grabbed, 'onMouseDrag');
    if (this.input.getMouseButtonUp(0)) { send(this.grabbed, 'onMouseUp'); this.grabbed = null; }
  }
}

function makeCanvas(): HTMLCanvasElement {
  const sel = document.querySelector<HTMLCanvasElement>('canvas[data-engine], canvas#game');
  if (sel) return sel;
  const c = document.createElement('canvas');
  c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block;outline:none';
  document.body.prepend(c);
  return c;
}

let booted: Promise<Engine | null> | null = null;

/** Finds the scenes in the page and runs them. Happens by itself when the page has loaded. */
export function boot(): Promise<Engine | null> {
  return (booted ??= (async () => {
    const texts = [...document.querySelectorAll<HTMLScriptElement>(`script[type="${SCENE_TYPE}"]`)].map((s) => s.textContent ?? '');
    if (!texts.length) return null;
    const hook = (globalThis as any).__AE_EDITOR__ as EditorHook | undefined;
    let e: Engine;
    try { e = new Engine({ preview: hook?.mode === 'preview' }); } catch (err) {
      const d = document.createElement('p');
      d.textContent = 'This page needs WebGL 2, which this browser or device has turned off.';
      d.style.cssText = 'position:fixed;inset:0;margin:auto;height:2em;text-align:center;font:16px system-ui,sans-serif;color:#ccc;background:none';
      document.body.append(d);
      throw err;
    }
    hook?.onEngine(e);
    e.setSources(texts);
    await e.start();
    return e;
  })());
}

if (typeof document !== 'undefined' && !(globalThis as any).__AE_NO_BOOT__) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => boot());
  else queueMicrotask(() => setTimeout(boot));
}

export { cloneValue, setRegisterHook };
