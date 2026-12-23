// Starting points: new projects, new objects, new scripts.
import { shapeDef } from '../../shared/schema.ts';
import { fmt } from '../../shared/values.ts';

export const SITE = 'https://smoothhliam.github.io/agentic-engine/';
export const RUNTIME = SITE + 'runtime/1/';
export const THREE_VERSION = '0.188.0';
export const importMap = (): string => `<script type="importmap">
{
  "imports": {
    "three": "${RUNTIME}three.js",
    "three/addons/": "https://cdn.jsdelivr.net/npm/three@${THREE_VERSION}/examples/jsm/",
    "agentic-engine": "${RUNTIME}agentic-engine.js"
  }
}
</script>`;

const shell = (title: string, scene: string, script: string, body = '', css = ''): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${importMap()}
<style>
  html, body { margin: 0; height: 100%; overflow: hidden; background: #000; }
${css}</style>
</head>
<body>
${body}<script type="text/ae-scene">
${scene}
</script>

<script type="module">
${script}
</script>
</body>
</html>
`;

export const TEMPLATES: { id: string; label: string; icon: string; about: string; html: () => string }[] = [
  {
    id: 'basic', label: '3D', icon: 'gameobject', about: 'A camera, a sun and a floor. The same start as a new Unity scene.',
    html: () => shell('New Project', `<scene name="SampleScene">
  <settings toneMapping="aces"/>

  <object name="Main Camera" tag="MainCamera" position="0 2.4 8" rotation="-10 0 0">
    <Camera/>
    <AudioListener/>
  </object>
  <object name="Directional Light" position="0 3 0" rotation="-50 30 0">
    <Light type="directional" color="#FFF4D6" shadows="soft"/>
  </object>
  <object name="Plane" static="true">
    <MeshFilter mesh="plane"/>
    <MeshRenderer/>
    <MeshCollider/>
  </object>
</scene>`, "import 'agentic-engine';"),
  },
  {
    id: 'viewer', label: 'Orbit Viewer', icon: 'orbit', about: 'Something on a stand that visitors can turn around. Good for products and models.',
    html: () => shell('Viewer', `<scene name="Viewer">
  <settings skybox="gradient" skyColor="#3B4654" horizonColor="#8C98A6" groundColor="#2A2D31" toneMapping="aces"/>
  <assets>
    <material name="Body" color="#D9643A" smoothness="0.75"/>
    <material name="Stand" color="#2B2E33" smoothness="0.35"/>
  </assets>

  <object name="Main Camera" tag="MainCamera" position="2.6 1.9 3.6">
    <Camera fieldOfView="40"/>
    <OrbitCamera target="Exhibit" minDistance="2" maxDistance="9" minPitch="-5" autoRotate="12"/>
  </object>
  <object name="Key Light" rotation="-42 38 0">
    <Light type="directional" color="#FFF1DE" intensity="1.1" shadows="soft"/>
  </object>
  <object name="Exhibit" position="0 0.9 0">
    <MeshFilter mesh="roundedCube" radius="0.18"/>
    <MeshRenderer material="Body"/>
  </object>
  <object name="Stand" position="0 0.15 0" scale="2.4 0.15 2.4">
    <MeshFilter mesh="cylinder" segments="64"/>
    <MeshRenderer material="Stand"/>
  </object>
</scene>`, "import 'agentic-engine';"),
  },
  {
    id: 'firstperson', label: 'First Person', icon: 'charactercontroller', about: 'Walk around with WASD and the mouse, with gravity, steps and jumping.',
    html: () => shell('First Person', `<scene name="Level">
  <settings toneMapping="aces"/>
  <assets>
    <texture name="Tiles" pattern="grid" colorA="#7C848C" colorB="#5E666E" count="10"/>
    <material name="Floor" map="Tiles" tiling="4 4" smoothness="0.2"/>
    <material name="Block" color="#C9A26B" smoothness="0.25"/>
  </assets>

  <object name="Player" tag="Player" position="0 1.1 8">
    <CharacterController/>
    <FirstPersonController/>
    <object name="Main Camera" tag="MainCamera" position="0 0.7 0">
      <Camera fieldOfView="70" nearClipPlane="0.05"/>
      <AudioListener/>
    </object>
  </object>
  <object name="Sun" rotation="-48 34 0">
    <Light type="directional" color="#FFF4D6" shadows="soft"/>
  </object>
  <object name="Floor" static="true" scale="4 1 4">
    <MeshFilter mesh="plane"/>
    <MeshRenderer material="Floor"/>
    <MeshCollider/>
  </object>
  <object name="Steps">
    <object name="Step 1" position="0 0.15 0" scale="4 0.3 2"><MeshFilter mesh="cube"/><MeshRenderer material="Block"/><BoxCollider/></object>
    <object name="Step 2" position="0 0.3 -1" scale="4 0.6 2"><MeshFilter mesh="cube"/><MeshRenderer material="Block"/><BoxCollider/></object>
    <object name="Ramp" position="5 0.75 -1" scale="3 1.5 4"><MeshFilter mesh="wedge"/><MeshRenderer material="Block"/><MeshCollider/></object>
  </object>
</scene>`, SCRIPTS.FirstPersonController.code('FirstPersonController', true), '<p id="hint">Click to look around. WASD to walk, Space to jump, Shift to run.</p>\n', '  #hint { position: fixed; left: 0; right: 0; bottom: 24px; margin: 0; text-align: center; color: #fff; font: 15px system-ui, sans-serif; text-shadow: 0 1px 3px #000; pointer-events: none; }\n'),
  },
  {
    id: 'empty', label: 'Empty', icon: 'html', about: 'A scene with only a camera.',
    html: () => shell('Empty', '<scene name="Scene">\n  <object name="Main Camera" tag="MainCamera" position="0 1 10">\n    <Camera/>\n  </object>\n</scene>', "import 'agentic-engine';"),
  },
];

/** Behaviours that Add Component can write into the page. The code lands in the file, to be changed freely. */
export const SCRIPTS: Record<string, { label: string; about: string; code(name: string, whole?: boolean): string }> = {
  Empty: {
    label: 'New Script', about: 'start() and update(), ready to fill in.',
    code: (n) => `register(class ${n} extends Behaviour {\n  // Fields with a value show up in the Inspector.\n  speed = 1;\n\n  // Runs once, before the first frame.\n  start() {\n\n  }\n\n  // Runs every frame.\n  update() {\n\n  }\n});`,
  },
  Rotator: { label: 'Rotator', about: 'Turns the object at a steady speed.', code: (n) => `/** Turns the object at a steady speed. */\nregister(class ${n} extends Behaviour {\n  // Degrees per second around each axis.\n  speed = new Vector3(0, 90, 0);\n\n  update() {\n    this.transform.rotate(this.speed.clone().multiplyScalar(Time.deltaTime));\n  }\n});` },
  Bobber: { label: 'Bobber', about: 'Floats up and down.', code: (n) => `/** Floats up and down. */\nregister(class ${n} extends Behaviour {\n  height = 0.25;\n  // Bobs per second.\n  rate = 0.5;\n\n  start() {\n    this.base = this.transform.position.y;\n    this.offset = Random.range(0, 6);\n  }\n\n  update() {\n    this.transform.position.y = this.base + Math.sin(Time.time * this.rate * Math.PI * 2 + this.offset) * this.height;\n  }\n});` },
  FollowTarget: { label: 'Follow Target', about: 'A camera that trails behind something.', code: (n) => `/** Follows a target with a smooth lag. Put it on the camera. */\nregister(class ${n} extends Behaviour {\n  // The object to follow.\n  target = null;\n  offset = new Vector3(0, 4, 8);\n  // [Range(0, 20)] Higher catches up sooner.\n  smooth = 6;\n  lookAtTarget = true;\n\n  lateUpdate() {\n    if (!this.target) return;\n    const goal = this.target.transform.worldPosition.add(this.offset);\n    const p = this.transform.position;\n    p.lerp(goal, 1 - Math.exp(-this.smooth * Time.deltaTime));\n    if (this.lookAtTarget) this.transform.lookAt(this.target);\n  }\n});` },
  Spawner: { label: 'Spawner', about: 'Creates copies of a prefab on a timer.', code: (n) => `/** Creates copies of a prefab on a timer. */\nregister(class ${n} extends Behaviour {\n  // The prefab to create.\n  prefab = null;\n  // Seconds between copies.\n  interval = 1;\n  // How far from here they may appear.\n  radius = 2;\n  // Seconds before each one is removed. 0 keeps them.\n  lifetime = 10;\n\n  start() {\n    this.invokeRepeating('spawn', 0, this.interval);\n  }\n\n  spawn() {\n    if (!this.prefab) return;\n    const at = this.transform.worldPosition.add(Random.insideUnitCircle.multiplyScalar(this.radius));\n    const copy = this.instantiate(this.prefab, at);\n    if (this.lifetime > 0) this.destroy(copy, this.lifetime);\n  }\n});` },
  Pickup: { label: 'Pickup', about: 'Disappears when the player touches it.', code: (n) => `/** Disappears when something with the right tag touches it. Needs a collider with Is Trigger on. */\nregister(class ${n} extends Behaviour {\n  collectorTag = 'Player';\n  // Sound to play.\n  clip = null;\n\n  onTriggerEnter(other) {\n    if (!other.gameObject.compareTag(this.collectorTag)) return;\n    if (this.clip) other.gameObject.getComponent('AudioSource')?.playOneShot(this.clip);\n    this.destroy();\n  }\n});` },
  PlayerController: {
    label: 'Third Person Controller', about: 'Runs and jumps relative to the camera. Needs a CharacterController.',
    code: (n) => `/** Runs and jumps relative to the camera. Needs a CharacterController. */\nregister(class ${n} extends Behaviour {\n  // [Header("Movement")]\n  // [Range(0, 20)]\n  speed = 6;\n  // [Range(0, 5)] How high a jump goes, in metres.\n  jumpHeight = 1.6;\n  gravity = -24;\n  // Seconds you can still jump after leaving a ledge.\n  coyoteTime = 0.1;\n\n  start() {\n    this.body = this.getComponent('CharacterController');\n    this.velocity = new Vector3();\n    this.grounded = 0;\n    this.jumpQueued = 0;\n  }\n\n  update() {\n    const dt = Time.deltaTime;\n    const camera = this.findWithTag('MainCamera').transform;\n    const forward = camera.forward.setY(0).normalize();\n    const right = camera.right.setY(0).normalize();\n    const want = forward.multiplyScalar(Input.getAxisRaw('Vertical')).add(right.multiplyScalar(Input.getAxisRaw('Horizontal')));\n    if (want.length() > 1) want.normalize();\n\n    // Accelerate toward the wanted speed instead of snapping to it.\n    this.velocity.x = Mathf.damp(this.velocity.x, want.x * this.speed, 12, dt);\n    this.velocity.z = Mathf.damp(this.velocity.z, want.z * this.speed, 12, dt);\n    if (want.length() > 0.1) this.transform.rotation.y = Mathf.lerpAngle(this.transform.rotation.y, Math.atan2(-want.x, -want.z) * Mathf.Rad2Deg, 12 * dt);\n\n    this.grounded = this.body.isGrounded ? this.coyoteTime : this.grounded - dt;\n    this.jumpQueued = Input.getButtonDown('Jump') ? 0.12 : this.jumpQueued - dt;\n    if (this.body.isGrounded && this.velocity.y < 0) this.velocity.y = -2;\n    if (this.jumpQueued > 0 && this.grounded > 0) {\n      this.velocity.y = Math.sqrt(-2 * this.gravity * this.jumpHeight);\n      this.jumpQueued = this.grounded = 0;\n    }\n    this.velocity.y += this.gravity * dt;\n    this.body.move(this.velocity.clone().multiplyScalar(dt));\n  }\n});`,
  },
  FirstPersonController: {
    label: 'First Person Controller', about: 'Mouse look, walking, running and jumping. Needs a CharacterController and a child camera.',
    code: (n, whole) => `${whole ? "import { Behaviour, register, Input, Time, Mathf, Vector3 } from 'agentic-engine';\n\n" : ''}/** Mouse look, walking, running and jumping. Needs a CharacterController and a child camera. */\nregister(class ${n} extends Behaviour {\n  walkSpeed = 4;\n  runSpeed = 7;\n  jumpHeight = 1.1;\n  gravity = -20;\n  // [Range(0.1, 5)]\n  mouseSensitivity = 2;\n\n  start() {\n    this.body = this.getComponent('CharacterController');\n    this.head = this.getComponentInChildren('Camera').transform;\n    this.velocity = new Vector3();\n    this.pitch = 0;\n  }\n\n  update() {\n    const dt = Time.deltaTime;\n    if (Input.getMouseButtonDown(0)) Input.lockCursor();\n    if (Input.cursorLocked || Input.touches.length) {\n      this.transform.rotation.y -= Input.getAxis('Mouse X') * this.mouseSensitivity;\n      this.pitch = Mathf.clamp(this.pitch + Input.getAxis('Mouse Y') * this.mouseSensitivity, -88, 88);\n      this.head.rotation.x = this.pitch;\n    }\n\n    const speed = Input.getKey('left shift') ? this.runSpeed : this.walkSpeed;\n    const want = this.transform.forward.multiplyScalar(Input.getAxisRaw('Vertical')).add(this.transform.right.multiplyScalar(Input.getAxisRaw('Horizontal')));\n    if (want.length() > 1) want.normalize();\n    this.velocity.x = Mathf.damp(this.velocity.x, want.x * speed, 14, dt);\n    this.velocity.z = Mathf.damp(this.velocity.z, want.z * speed, 14, dt);\n    if (this.body.isGrounded) this.velocity.y = Input.getButtonDown('Jump') ? Math.sqrt(-2 * this.gravity * this.jumpHeight) : -2;\n    this.velocity.y += this.gravity * dt;\n    this.body.move(this.velocity.clone().multiplyScalar(dt));\n  }\n});`,
  },
};

export function shapeMarkup(shape: string, name: string, position: number[] | null): string {
  const d = shapeDef(shape)!, pos = position ? ` position="${position.map((n) => fmt(n, 2)).join(' ')}"` : '';
  const extra = shape === 'lathe' ? ' profile="0 0, 0.4 0, 0.5 0.3, 0.3 0.7, 0.35 1"' : shape === 'extrude' ? ' path="M0 0.5 L0.12 0.16 L0.48 0.16 L0.19 -0.06 L0.3 -0.4 L0 -0.19 L-0.3 -0.4 L-0.19 -0.06 L-0.48 0.16 L-0.12 0.16 Z"' : shape === 'tube' ? ' points="-0.8 0 0, -0.3 0.6 0, 0.3 0 0, 0.8 0.6 0" radius="0.06"' : '';
  const col = d.collider === 'MeshCollider' ? (['cylinder', 'cone', 'pyramid', 'wedge', 'prism'].includes(shape) ? '<MeshCollider convex="true"/>' : '<MeshCollider/>') : `<${d.collider}/>`;
  return `<object name="${name}"${pos}>\n  <MeshFilter mesh="${shape}"${extra}/>\n  <MeshRenderer/>\n  ${col}\n</object>`;
}
