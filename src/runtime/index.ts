// Public API of the engine: everything a page's scripts can import from 'agentic-engine'.
import * as THREE from 'three';
import { Engine, boot, VERSION } from './engine.ts';
import { GameObject } from './gameobject.ts';
import type { QueryOptions } from './physics.ts';

export { THREE, Engine, boot, VERSION };
export { GameObject, Transform, Component, Behaviour, register, waitForSeconds, waitUntil } from './gameobject.ts';
export type { Collision } from './gameobject.ts';
export { MeshFilter, MeshRenderer, TextMesh, SpriteRenderer, Model, Light, Camera, PostProcessing } from './components/render.ts';
export { LineRenderer, TrailRenderer, ParticleSystem } from './components/effects.ts';
export { Animation } from './components/animation.ts';
export { OrbitCamera } from './components/orbit.ts';
export { AudioSource, AudioListener } from './audio.ts';
export { Rigidbody, Collider, BoxCollider, SphereCollider, CapsuleCollider, MeshCollider, CharacterController, HingeJoint, FixedJoint, SpringJoint } from './physics.ts';
export { Mathf, Random } from './mathf.ts';

export const { Vector2, Vector3, Vector4, Quaternion, Color, Euler, Matrix4, Ray, Box3 } = THREE;

const e = () => { const x = Engine.current; if (!x) throw new Error('The engine has not started yet. Use this inside a script method such as start() or update().'); return x; };

/** Frame timing, in seconds. */
export const Time = {
  get deltaTime() { return Engine.current?.deltaTime ?? 0; },
  get unscaledDeltaTime() { return Engine.current?.unscaledDeltaTime ?? 0; },
  get time() { return Engine.current?.time ?? 0; },
  get unscaledTime() { return Engine.current?.unscaledTime ?? 0; },
  get fixedDeltaTime() { return Engine.current?.world.settings.fixedTimestep ?? 0.02; },
  get frameCount() { return Engine.current?.frameCount ?? 0; },
  get timeScale() { return Engine.current?.timeScale ?? 1; },
  set timeScale(v: number) { e().timeScale = Math.max(0, v); },
};

/** Keyboard, mouse, touch and gamepad. */
export const Input = new Proxy({} as Engine['input'], {
  get: (_t, k) => { const i: any = e().input, v = i[k]; return typeof v === 'function' ? v.bind(i) : v; },
  set: (_t, k, v) => { (e().input as any)[k] = v; return true; },
});

const phys = () => e().physics;
/** Questions about the physics world. Every query takes `{ ignore, layers, triggers }`. */
export const Physics = {
  raycast: (origin: any, direction: any, maxDistance?: number, o?: QueryOptions) => phys()?.raycast(origin, direction, maxDistance, o) ?? null,
  raycastAll: (origin: any, direction: any, maxDistance?: number, o?: QueryOptions) => phys()?.raycastAll(origin, direction, maxDistance, o) ?? [],
  sphereCast: (origin: any, radius: number, direction: any, maxDistance?: number, o?: QueryOptions) => phys()?.sphereCast(origin, radius, direction, maxDistance, o) ?? null,
  overlapSphere: (center: any, radius: number, o?: QueryOptions) => phys()?.overlapSphere(center, radius, o) ?? [],
  overlapBox: (center: any, halfExtents: any, o?: QueryOptions) => phys()?.overlapBox(center, halfExtents, o) ?? [],
  ignoreLayerCollision: (a: string, b: string, ignore?: boolean) => phys()?.ignoreLayerCollision(a, b, ignore),
  get gravity() { const g = e().world.settings.gravity; return new THREE.Vector3(g[0], g[1], g[2]); },
  set gravity(v: any) { const g = [v.x ?? v[0], v.y ?? v[1], v.z ?? v[2]]; e().world.settings.gravity = g; phys()?.setGravity(g); },
};

export const SceneManager = {
  /** Switches to another scene in this page, by name. */
  loadScene: (name: string) => e().loadScene(name),
  reload: () => e().reloadScene(),
  get activeScene() { return e().sceneName; },
  get sceneNames() { return e().scenes.map((s) => s.name); },
};

export const Debug = {
  log: (...a: any[]) => console.log(...a),
  warn: (...a: any[]) => console.warn(...a),
  error: (...a: any[]) => console.error(...a),
  /** Draws a line in the scene for a moment. */
  drawLine(from: any, to: any, color: any = 0x00ff00, seconds = 0): void {
    const w = e().world, g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(from.x, from.y, from.z), new THREE.Vector3(to.x, to.y, to.z)]);
    const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color, depthTest: false }));
    l.renderOrder = 999;
    w.scene.add(l);
    const drop = () => { l.removeFromParent(); g.dispose(); (l.material as THREE.Material).dispose(); };
    if (seconds > 0) setTimeout(drop, seconds * 1000); else requestAnimationFrame(() => requestAnimationFrame(drop));
  },
  drawRay(from: any, dir: any, color?: any, seconds?: number): void { Debug.drawLine(from, { x: from.x + dir.x, y: from.y + dir.y, z: from.z + dir.z }, color, seconds); },
};

/** Saves small values between visits. */
export const PlayerPrefs = {
  get<T>(key: string, fallback: T): T { try { const s = localStorage.getItem('ae:' + key); return s === null ? fallback : JSON.parse(s); } catch { return fallback; } },
  set(key: string, value: any): void { try { localStorage.setItem('ae:' + key, JSON.stringify(value)); } catch { /* storage is off */ } },
  delete(key: string): void { try { localStorage.removeItem('ae:' + key); } catch { /* storage is off */ } },
};

export const instantiate = (what: any, position?: any, rotation?: any, parent?: any) => e().world.instantiate(what, position, rotation, parent);
export const destroy = (what: any, delay?: number) => e().world.destroy(what, delay);
export const find = (ref: string): GameObject | null => e().world.find(ref);
export const findWithTag = (tag: string) => e().world.findWithTag(tag);
/** Runs a function once the scene is ready. For page scripts that aren't Behaviours. */
export const onReady = (fn: (engine: Engine) => void): void => { const go = () => (Engine.current ? Engine.current.onReady(fn) : setTimeout(go, 10)); go(); };
