# Scripting

Scripts are ordinary JavaScript classes in a `<script type="module">`. Registering a class makes it a component that the scene can use by name.

## Contents

- A script, start to finish
- Fields and the Inspector
- When methods are called
- Objects, transforms and components
- Creating and destroying
- Input
- Physics
- Time, waiting and smoothing
- Sound, particles, animation, camera
- Scenes, saved values, on-screen interface
- Using three.js directly

## A script, start to finish

```js
import { Behaviour, register, Input, Time, Rigidbody } from 'agentic-engine';

/** Rolls the ball with the arrow keys. */
register(class Roller extends Behaviour {
  // [Header("Movement")]
  // [Tooltip("Push in newtons")]
  // [Range(1, 50)]
  power = 12;
  // Object to look at, set in the Inspector
  goal = null;

  start() { this.body = this.getComponent(Rigidbody); }

  fixedUpdate() {
    this.body.addForce({ x: Input.getAxis('Horizontal') * this.power, y: 0, z: -Input.getAxis('Vertical') * this.power });
  }
});
```

In the scene: `<Roller power="20" goal="Flag"/>`.

## Fields and the Inspector

A field with a starting value becomes an Inspector field, and an attribute of the same name in the scene. The starting value decides its type:

| starting value | in the scene |
| --- | --- |
| `5`, `true`, `'text'` | `speed="8"` |
| `new Vector3(0, 1, 0)` | `offset="0 2 0"` |
| `'#FF8800'`, `new Color('#FF8800')` | a colour: `tint="#00FF00"` |
| `null` | an object: `target="Player"`, `target="Tower/Gun"` or `target="#id"` |
| `null` with prefab, clip, sound, material or texture in its name | that asset: `bulletPrefab="Bullet"` |
| `['a', 'b']`, `[1, 2]` | `names="a, b"` |

Comments directly above a field work like Unity's attributes: `// [Range(0, 10)]`, `// [Header("Jumping")]`, `// [Tooltip("Seconds")]`, `// [Space]`, `// [Multiline]`, `// [HideInInspector]`, and `// @enum easy normal hard` for a dropdown. Any other comment above a field becomes its tooltip.

Set up things that aren't settings in `awake()` or `start()`, or start their name with `_`, so they stay out of the Inspector. Read fields from `start()` on, not in the constructor: the scene's values arrive in between.

## When methods are called

`awake()` when created, `onEnable()`, `start()` before the first frame, `update(dt)` every frame, `fixedUpdate(dt)` every physics step, `lateUpdate(dt)` after every update (cameras), `onDisable()`, `onDestroy()`.

Names are lower camel case. `Start` or `OnTriggerEnter` with a capital are never called.

Physics, on an object with a collider: `onCollisionEnter/Stay/Exit(collision)` with `collision.gameObject`, `.rigidbody`, `.contacts[0].point`, `.contacts[0].normal`, `.relativeVelocity`; `onTriggerEnter/Stay/Exit(other)` where `other` is the other collider (`other.gameObject`, `other.compareTag?.('Player')`, `other.getComponent('Player')`); `onControllerColliderHit(hit)` with `hit.normal` and `hit.gameObject` for a CharacterController.

Mouse and touch, on any visible object: `onMouseDown`, `onMouseUp`, `onMouseDrag`, `onMouseEnter`, `onMouseExit`, `onMouseOver`.

As in Unity, a collision or trigger needs a Rigidbody or CharacterController on at least one of the two objects.

## Objects, transforms and components

From a script, `this.gameObject` and `this.transform` are the object it sits on.

- `transform.position`, `.rotation` (degrees), `.scale`: relative to the parent. Change them in place: `this.transform.position.y += 1`, `this.transform.rotation.set(0, 90, 0)`.
- `transform.worldPosition`, `.worldQuaternion`; `.forward` (local -Z), `.right`, `.up` as new vectors.
- `transform.translate(x, y, z)` along its own axes, `rotate(x, y, z)`, `rotateAround(point, axis, degrees)`, `lookAt(target)`.
- `transform.find('Arm/Hand')`, `.parent`, `.children`, `.setParent(other)`.
- `gameObject.name`, `.tag`, `.layer`, `.compareTag('Enemy')`, `.setActive(false)`, `.activeSelf`.
- `getComponent(Rigidbody)` or `getComponent('Lantern')`, `getComponentInChildren`, `getComponentsInChildren`, `getComponentInParent`, `addComponent('Rotator', { speed: 90 })`.
- `this.find('Player')`, `this.findWithTag('Player')`, `this.findObjectsOfType('Coin')`.

Component properties are set with plain values: `light.intensity = 3`, `light.color = '#FF8800'`, `renderer.material = 'Lit'` (a material's name), `text.text = 'Hi'`.

Read back, `renderer.material` is a three.js material, and this object's own copy of it, so changing it affects nothing else. A flickering lantern: `this.getComponent('MeshRenderer').material.emissiveIntensity = 1.5 + Math.random()`. Its other names differ from the scene's too: `color.set('#f00')`, `emissive.set('#f80')` for `emission`, `roughness` for 1 minus `smoothness`, `metalness`, `opacity`. `renderer.sharedMaterial` is the one that every object with that material uses.

## Creating and destroying

```js
const shot = this.instantiate('Bullet', this.transform.worldPosition, { x: 0, y: 90, z: 0 });  // prefab name, position, rotation in degrees
shot.getComponent(Rigidbody).velocity = this.transform.forward.multiplyScalar(20);
this.destroy(shot, 3);        // after 3 seconds
this.destroy();               // the object this script is on
```

## Input

- `Input.getAxis('Horizontal')` and `'Vertical'` (WASD, arrows, gamepad), smoothed from -1 to 1. `getAxisRaw` jumps straight to -1, 0 or 1. Also `'Mouse X'`, `'Mouse Y'`, `'Mouse ScrollWheel'`.
- `Input.getKey('w')`, `getKeyDown('space')`, `getKeyUp('left shift')`: held, pressed this frame, released this frame.
- `Input.getButton('Jump')`, `'Fire1'`, `'Fire2'`, `'Submit'`, `'Cancel'`.
- `Input.getMouseButtonDown(0)`, `Input.mousePosition` (pixels from the bottom left), `Input.touches`.
- `Input.lockCursor()` from a click, for first-person looking.
- `Input.setVirtual('Horizontal', -1)` and `Input.setVirtual('Jump', true)` let on-screen buttons act as controls. Phones have no keyboard, so a game needs these.

Read `getKeyDown` and `getButtonDown` in `update`, not `fixedUpdate`, which can miss them.

## Physics

- Rigidbody: `velocity`, `angularVelocity`, `addForce(v)`, `addForce(v, 'impulse')` (also `'velocityChange'`, `'acceleration'`), `addTorque`, `addForceAtPosition(force, point, mode)`, `addExplosionForce(force, center, radius, upwards)`, `movePosition(p)` for kinematic bodies.
- CharacterController: `move(motion)` takes a distance, so multiply speeds by `Time.deltaTime`, and add gravity yourself. `simpleMove(speed)` adds gravity for you. `isGrounded` is true after a move that ended on the ground.
- `Physics.raycast(origin, direction, maxDistance, { ignore: this })` returns `{ point, normal, distance, gameObject, rigidbody }` or `null`. Also `raycastAll`, `sphereCast`, `overlapSphere(center, radius)`, `overlapBox`. Pass `ignore: this` when the ray starts inside your own collider.

Move Rigidbodies with forces or `velocity`. Setting `transform.position` teleports them.

## Time, waiting and smoothing

- `Time.deltaTime`, `Time.time`, `Time.timeScale = 0` to freeze the game (`Time.unscaledDeltaTime` keeps running).
- `this.invoke(() => this.explode(), 2)`, `this.invokeRepeating('spawn', 1, 0.5)`.
- Coroutines are generators. A number waits that many seconds, nothing waits a frame, a function waits until it returns true:

```js
start() { this.startCoroutine(this.blink()); }
*blink() { while (true) { this.lamp.enabled = !this.lamp.enabled; yield 0.4; } }
```

- `Mathf.damp(now, goal, 8, Time.deltaTime)` eases the same at any frame rate. Also `clamp`, `lerp`, `moveTowards`, `lerpAngle`, `smoothStep`, `remap`, `pingPong`, `repeat`.
- `Random.range(1, 5)`, `Random.int(1, 6)`, `Random.pick(list)`, `Random.chance(0.2)`, `Random.insideUnitSphere`, `Random.seed = 7`.

## Sound, particles, animation, camera

- AudioSource: `play()`, `stop()`, `playOneShot('Hit', 0.5)` with an `<audio>` name and a volume, `pitch`, `volume`. Browsers stay silent until the first click or key.
- ParticleSystem: `play()`, `stop()`, `clear()`, `emitNow(20)`.
- Animation: `play()`, `play('Open Door')`, `stop()`, `isPlaying`. Model: `play('Run', 0.2)` fades to a clip in the glTF file.
- TrailRenderer: `emitting`, `clear()`. LineRenderer: `setPositions([a, b])`.
- Camera: `screenPointToRay(Input.mousePosition)`, `worldToScreenPoint(position)`.

## Scenes, saved values, on-screen interface

- `SceneManager.loadScene('Level 2')` by the scene's name, `SceneManager.reload()`.
- `PlayerPrefs.get('best', 0)`, `PlayerPrefs.set('best', score)`.
- Scores, menus and buttons are normal HTML and CSS on top of the canvas. Give the overlay `pointer-events: none` and turn it back on for buttons, or it blocks the game's own clicks.

## Using three.js directly

`import * as THREE from 'three'` gives the same copy the engine uses. `gameObject.object3D` is the object's three.js group, `getComponent('MeshRenderer').material` its material, and `Engine.current.world.scene` the scene. Things added this way work, but they don't exist until the game runs, so nobody can see or move them in the editor. Prefer objects in the scene.
