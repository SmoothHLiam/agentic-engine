// Every component, asset and setting the engine knows. The runtime reads types and defaults from
// here, the Inspector draws from here, the validator checks against it and the skill's reference
// docs are generated from it.

import type { PropDef, PropType, AssetKind } from './values.ts';

export interface ComponentDef {
  type: string;
  /** Path in the Add Component menu, such as "Physics". */
  category: string;
  icon: string;
  description: string;
  props: PropDef[];
  hasEnabled: boolean;
  /** Can an object carry more than one? */
  multiple?: boolean;
  /** Components added alongside this one when it is missing. */
  requires?: string[];
}

export interface AssetDef {
  tag: string;
  kind: AssetKind;
  label: string;
  icon: string;
  folder: string;
  description: string;
  props: PropDef[];
}

type Extra = Partial<Omit<PropDef, 'name' | 'type' | 'default'>>;
const p = (name: string, type: PropType, def: any, tooltip: string, extra: Extra = {}): PropDef => ({ name, type, default: def, tooltip, ...extra });
const opts = (...o: (string | [string, string])[]) => o.map((x) => (Array.isArray(x) ? { value: x[0], label: x[1] } : { value: x, label: x.charAt(0).toUpperCase() + x.slice(1) }));
const color = (hex: string) => {
  const n = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255;
  return { r: n(1), g: n(3), b: n(5), a: hex.length > 7 ? n(7) : 1 };
};
const range = (a: number, b = a) => ({ min: a, max: b });

// ---------------------------------------------------------------- meshes

export interface ShapeDef { value: string; label: string; size: string; unity: boolean; collider?: string }

export const SHAPES: ShapeDef[] = [
  { value: 'cube', label: 'Cube', size: '1 x 1 x 1', unity: true, collider: 'BoxCollider' },
  { value: 'sphere', label: 'Sphere', size: 'diameter 1', unity: true, collider: 'SphereCollider' },
  { value: 'capsule', label: 'Capsule', size: 'height 2, diameter 1', unity: true, collider: 'CapsuleCollider' },
  { value: 'cylinder', label: 'Cylinder', size: 'height 2, diameter 1', unity: true, collider: 'MeshCollider' },
  { value: 'plane', label: 'Plane', size: '10 x 10, faces up', unity: true, collider: 'MeshCollider' },
  { value: 'quad', label: 'Quad', size: '1 x 1, faces +Z', unity: true, collider: 'MeshCollider' },
  { value: 'cone', label: 'Cone', size: 'height 1, diameter 1', unity: false, collider: 'MeshCollider' },
  { value: 'pyramid', label: 'Pyramid', size: '1 x 1 x 1, square base', unity: false, collider: 'MeshCollider' },
  { value: 'wedge', label: 'Wedge', size: '1 x 1 x 1 ramp, rises toward -Z', unity: false, collider: 'MeshCollider' },
  { value: 'roundedCube', label: 'Rounded Cube', size: '1 x 1 x 1, radius sets the corner', unity: false, collider: 'BoxCollider' },
  { value: 'prism', label: 'Prism', size: 'height 1, diameter 1, segments sets the sides', unity: false, collider: 'MeshCollider' },
  { value: 'hemisphere', label: 'Hemisphere', size: 'dome, diameter 1, height 0.5', unity: false, collider: 'MeshCollider' },
  { value: 'icosphere', label: 'Icosphere', size: 'diameter 1, faceted', unity: false, collider: 'SphereCollider' },
  { value: 'torus', label: 'Torus', size: 'diameter 1 across the ring, lies flat', unity: false, collider: 'MeshCollider' },
  { value: 'disc', label: 'Disc', size: 'diameter 1, faces up', unity: false, collider: 'MeshCollider' },
  { value: 'ring', label: 'Ring', size: 'flat ring, diameter 1, faces up', unity: false, collider: 'MeshCollider' },
  { value: 'lathe', label: 'Lathe', size: 'profile revolved around Y', unity: false, collider: 'MeshCollider' },
  { value: 'extrude', label: 'Extrude', size: 'SVG path pushed out along Z', unity: false, collider: 'MeshCollider' },
  { value: 'tube', label: 'Tube', size: 'round tube through points', unity: false, collider: 'MeshCollider' },
];

const meshIn = (...v: string[]) => ({ prop: 'mesh', in: v });

// ---------------------------------------------------------------- components

export const COMPONENTS: ComponentDef[] = [
  {
    type: 'MeshFilter', category: 'Mesh', icon: 'meshfilter', hasEnabled: false,
    description: 'The shape of the object. Needs a MeshRenderer to be visible.',
    props: [
      p('mesh', 'mesh', 'cube', 'A built-in shape, or "Model/MeshName" from a <model> asset.'),
      p('segments', 'int', 0, 'Smoothness of round shapes. 0 picks a sensible value.', { min: 0, max: 256, showIf: meshIn('sphere', 'capsule', 'cylinder', 'cone', 'prism', 'hemisphere', 'icosphere', 'torus', 'disc', 'ring', 'lathe', 'tube', 'roundedCube') }),
      p('radius', 'number', 0.1, 'Corner radius of a roundedCube, or thickness of a tube.', { min: 0, showIf: meshIn('roundedCube', 'tube') }),
      p('thickness', 'number', 0.25, 'How thick the ring is, as a fraction of its radius.', { min: 0.01, max: 1, slider: true, showIf: meshIn('torus', 'ring') }),
      p('path', 'text', 'M0 0 H1 V1 H0 Z', 'SVG path data. Y points up. Later subpaths wound the other way cut holes.', { showIf: meshIn('extrude') }),
      p('depth', 'number', 0.2, 'How far the path is pushed out.', { min: 0, showIf: meshIn('extrude') }),
      p('bevel', 'number', 0, 'Size of the rounded edge on an extrusion.', { min: 0, showIf: meshIn('extrude') }),
      p('profile', 'text', '0.5 0, 0.5 1', 'Outline to revolve: "radius height, radius height, ...", bottom to top.', { showIf: meshIn('lathe') }),
      p('points', 'text', '0 0 0, 0 1 0, 1 1 0', 'Points the tube runs through: "x y z, x y z, ...".', { showIf: meshIn('tube') }),
      p('closed', 'boolean', false, 'Join the end of the tube to its start.', { showIf: meshIn('tube') }),
      p('smooth', 'boolean', true, 'Curve through the points instead of straight segments.', { showIf: meshIn('tube', 'lathe') }),
    ],
  },
  {
    type: 'MeshRenderer', category: 'Mesh', icon: 'meshrenderer', hasEnabled: true,
    description: 'Draws the MeshFilter with a material.',
    props: [
      p('material', 'asset', '', 'Name of a <material>. Empty uses the default grey material.', { asset: 'material', section: 'Materials' }),
      p('castShadows', 'boolean', true, 'Whether this object throws shadows.', { section: 'Lighting' }),
      p('receiveShadows', 'boolean', true, 'Whether shadows fall on this object.', { section: 'Lighting' }),
      p('renderOrder', 'int', 0, 'Higher numbers draw later. Useful for transparent layers.', { label: 'Order in Layer', section: 'Additional Settings' }),
    ],
  },
  {
    type: 'TextMesh', category: 'Mesh', icon: 'textmesh', hasEnabled: true,
    description: 'Text in the 3D world. For on-screen text use normal HTML instead.',
    props: [
      p('text', 'text', 'Hello World', 'The text. A line break starts a new line.'),
      p('fontSize', 'number', 0.5, 'Height of a line in world units.', { min: 0.01 }),
      p('color', 'color', color('#FFFFFF'), 'Text colour.'),
      p('font', 'string', 'system-ui, sans-serif', 'CSS font family. The page must have loaded it.'),
      p('fontWeight', 'int', 600, 'CSS font weight, 100 to 900.', { min: 100, max: 900, step: 100 }),
      p('alignment', 'enum', 'center', 'How lines line up with each other.', { options: opts('left', 'center', 'right') }),
      p('anchor', 'enum', 'middleCenter', 'Which part of the text sits at the object.', { options: opts(['middleCenter', 'Middle Center'], ['middleLeft', 'Middle Left'], ['middleRight', 'Middle Right'], ['upperCenter', 'Upper Center'], ['lowerCenter', 'Lower Center']) }),
      p('billboard', 'boolean', false, 'Always turn to face the camera.'),
      p('emission', 'number', 1, 'Brightness. Above 1 it glows when bloom is on.', { min: 0 }),
    ],
  },
  {
    type: 'SpriteRenderer', category: 'Rendering', icon: 'sprite', hasEnabled: true,
    description: 'A flat picture in the 3D world.',
    props: [
      p('sprite', 'asset', '', 'A <texture> name, file path or data URI.', { asset: 'texture' }),
      p('color', 'color', color('#FFFFFF'), 'Tint, with alpha for transparency.'),
      p('billboard', 'boolean', true, 'Always turn to face the camera.'),
      p('flipX', 'boolean', false, 'Mirror left to right.'),
      p('flipY', 'boolean', false, 'Mirror top to bottom.'),
    ],
  },
  {
    type: 'Model', category: 'Mesh', icon: 'model', hasEnabled: true,
    description: 'Shows a whole glTF file (.glb or .gltf), with its materials and animations.',
    props: [
      p('src', 'asset', '', 'A <model> name, file path or URL.', { asset: 'model' }),
      p('animation', 'string', '', 'Name of the clip in the file to play. "*" plays the first one.'),
      p('speed', 'number', 1, 'Playback speed of the clip.'),
      p('castShadows', 'boolean', true, 'Whether the model throws shadows.'),
      p('receiveShadows', 'boolean', true, 'Whether shadows fall on the model.'),
    ],
  },
  {
    type: 'Light', category: 'Rendering', icon: 'light', hasEnabled: true,
    description: 'Lights the scene. Direction is the object\'s forward (-Z).',
    props: [
      p('type', 'enum', 'point', 'Directional is a sun, Point is a bulb, Spot is a torch, Hemisphere is soft light from the sky.', { options: opts('spot', 'directional', 'point', 'hemisphere') }),
      p('range', 'number', 10, 'How far the light reaches.', { min: 0, showIf: { prop: 'type', in: ['point', 'spot'] } }),
      p('spotAngle', 'number', 30, 'Full cone angle in degrees.', { min: 1, max: 179, slider: true, showIf: { prop: 'type', in: ['spot'] } }),
      p('spotSoftness', 'number', 0.3, 'Softness of the cone\'s edge, 0 hard to 1 soft.', { label: 'Edge Softness', min: 0, max: 1, slider: true, showIf: { prop: 'type', in: ['spot'] } }),
      p('color', 'color', color('#FFFFFF'), 'Light colour.'),
      p('groundColor', 'color', color('#463C32'), 'Colour coming up from below.', { showIf: { prop: 'type', in: ['hemisphere'] } }),
      p('intensity', 'number', 1, 'Brightness. 1 is normal, as in Unity.', { min: 0 }),
      p('shadows', 'enum', 'none', 'Shadow quality. Point light shadows are the most expensive.', { label: 'Shadow Type', options: opts(['none', 'No Shadows'], ['hard', 'Hard Shadows'], ['soft', 'Soft Shadows']), showIf: { prop: 'type', in: ['spot', 'directional', 'point'] } }),
      p('shadowStrength', 'number', 1, 'How dark the shadows are.', { label: 'Strength', min: 0, max: 1, slider: true, showIf: { prop: 'shadows', in: ['hard', 'soft'] } }),
      p('shadowResolution', 'enum', 'auto', 'Size of the shadow map.', { label: 'Resolution', options: opts(['auto', 'Use Quality Settings'], ['512', 'Low Resolution'], ['1024', 'Medium Resolution'], ['2048', 'High Resolution'], ['4096', 'Very High Resolution']), showIf: { prop: 'shadows', in: ['hard', 'soft'] } }),
      p('shadowBias', 'number', 0.05, 'Raise it if surfaces show stripes, lower it if shadows detach.', { label: 'Bias', min: 0, max: 2, slider: true, showIf: { prop: 'shadows', in: ['hard', 'soft'] } }),
      p('shadowNormalBias', 'number', 0.4, 'Same job as Bias, pushed along the surface normal.', { label: 'Normal Bias', min: 0, max: 3, slider: true, showIf: { prop: 'shadows', in: ['hard', 'soft'] } }),
    ],
  },
  {
    type: 'Camera', category: 'Rendering', icon: 'camera', hasEnabled: true,
    description: 'What the player sees. Looks along the object\'s forward (-Z). The enabled camera with the highest depth wins.',
    props: [
      p('clearFlags', 'enum', 'skybox', 'What fills the empty parts of the view.', { options: opts('skybox', ['solidColor', 'Solid Color'], ['transparent', 'Transparent']), note: 'transparent lets the page behind the canvas show through' }),
      p('background', 'color', color('#314D79'), 'Fill colour when Clear Flags is Solid Color.', { showIf: { prop: 'clearFlags', in: ['solidColor'] } }),
      p('projection', 'enum', 'perspective', 'Perspective, or orthographic with no foreshortening.', { options: opts('perspective', 'orthographic') }),
      p('fieldOfView', 'number', 60, 'Vertical view angle in degrees.', { min: 1, max: 179, slider: true, showIf: { prop: 'projection', in: ['perspective'] } }),
      p('orthographicSize', 'number', 5, 'Half the height of the view in world units.', { label: 'Size', min: 0.01, showIf: { prop: 'projection', in: ['orthographic'] } }),
      p('nearClipPlane', 'number', 0.3, 'Nothing closer than this is drawn.', { label: 'Near', min: 0.01, section: 'Clipping Planes' }),
      p('farClipPlane', 'number', 1000, 'Nothing farther than this is drawn.', { label: 'Far', min: 0.1, section: 'Clipping Planes' }),
      p('depth', 'number', 0, 'When several cameras are enabled, the highest depth is used.'),
    ],
  },
  {
    type: 'PostProcessing', category: 'Rendering', icon: 'post', hasEnabled: true,
    description: 'Screen effects. Put it on the camera.',
    props: [
      p('bloom', 'number', 0.5, 'Strength of the glow around bright things. 0 turns it off.', { min: 0, max: 3, slider: true }),
      p('bloomThreshold', 'number', 1, 'Only things brighter than this glow.', { label: 'Threshold', min: 0, max: 5, slider: true }),
      p('bloomRadius', 'number', 0.7, 'How far the glow spreads.', { label: 'Radius', min: 0, max: 1, slider: true }),
      p('vignette', 'number', 0, 'Darkens the corners.', { min: 0, max: 1, slider: true }),
      p('saturation', 'number', 0, '-1 is greyscale, 1 is vivid.', { min: -1, max: 1, slider: true }),
      p('contrast', 'number', 0, '-1 is flat, 1 is harsh.', { min: -1, max: 1, slider: true }),
      p('tint', 'color', color('#FFFFFF'), 'Multiplies the whole picture.'),
      p('grain', 'number', 0, 'Film grain.', { min: 0, max: 1, slider: true }),
      p('chromaticAberration', 'number', 0, 'Colour fringing toward the edges.', { min: 0, max: 1, slider: true }),
    ],
  },
  {
    type: 'LineRenderer', category: 'Effects', icon: 'line', hasEnabled: true,
    description: 'A ribbon through a list of points that always faces the camera.',
    props: [
      p('points', 'text', '0 0 0, 0 0 -1', 'Points: "x y z, x y z, ...".', { label: 'Positions' }),
      p('width', 'number', 0.1, 'Ribbon width in world units.', { min: 0 }),
      p('color', 'gradient', [{ t: 0, c: color('#FFFFFF') }], 'Colour along the line, start to end.'),
      p('loop', 'boolean', false, 'Join the end to the start.'),
      p('useWorldSpace', 'boolean', false, 'Read the points as world positions.'),
      p('emission', 'number', 1, 'Brightness. Above 1 it glows when bloom is on.', { min: 0 }),
    ],
  },
  {
    type: 'TrailRenderer', category: 'Effects', icon: 'trail', hasEnabled: true,
    description: 'Leaves a ribbon behind the object as it moves.',
    props: [
      p('time', 'number', 0.5, 'Seconds a piece of trail lasts.', { min: 0.01 }),
      p('width', 'number', 0.2, 'Width at the object.', { min: 0 }),
      p('endWidth', 'number', 0, 'Width at the far end.', { min: 0 }),
      p('color', 'gradient', [{ t: 0, c: color('#FFFFFF') }, { t: 1, c: color('#FFFFFF00') }], 'Colour from the object to the far end.'),
      p('emission', 'number', 1, 'Brightness. Above 1 it glows when bloom is on.', { min: 0 }),
      p('emitting', 'boolean', true, 'Whether new trail is being laid down.'),
    ],
  },
  {
    type: 'ParticleSystem', category: 'Effects', icon: 'particles', hasEnabled: true,
    description: 'Smoke, sparks, rain, dust. Emits along the object\'s up axis (+Y).',
    props: [
      p('duration', 'number', 5, 'Length of one cycle in seconds.', { min: 0.05 }),
      p('looping', 'boolean', true, 'Start again when the cycle ends.'),
      p('prewarm', 'boolean', false, 'Start as if it had already been running.'),
      p('startLifetime', 'range', range(5), 'Seconds each particle lives. "2..4" picks at random.'),
      p('startSpeed', 'range', range(5), 'Speed when emitted.'),
      p('startSize', 'range', range(1), 'Size when emitted.'),
      p('startRotation', 'range', range(0), 'Rotation when emitted, in degrees.'),
      p('startColor', 'colorRange', { a: color('#FFFFFF'), b: color('#FFFFFF') }, 'Colour when emitted. "#F80..#FF0" picks between two.'),
      p('gravityModifier', 'number', 0, 'How much gravity pulls. Negative floats up.'),
      p('drag', 'number', 0, 'Slows particles down over time.', { min: 0 }),
      p('simulationSpace', 'enum', 'local', 'World leaves particles behind when the object moves.', { options: opts('local', 'world') }),
      p('maxParticles', 'int', 1000, 'Upper limit alive at once.', { min: 1, max: 20000 }),
      p('playOnAwake', 'boolean', true, 'Start by itself.'),
      p('rateOverTime', 'number', 10, 'Particles per second.', { min: 0, section: 'Emission' }),
      p('bursts', 'bursts', [], 'Extra particles at set times: "0: 30; 1: 10..20".', { section: 'Emission' }),
      p('shape', 'enum', 'cone', 'Where particles appear and which way they head.', { options: opts('cone', 'sphere', 'hemisphere', 'box', 'circle', 'point'), section: 'Shape' }),
      p('angle', 'number', 25, 'Spread of the cone in degrees.', { min: 0, max: 90, slider: true, section: 'Shape', showIf: { prop: 'shape', in: ['cone'] } }),
      p('shapeRadius', 'number', 1, 'Radius of the shape.', { label: 'Radius', min: 0, section: 'Shape', showIf: { prop: 'shape', in: ['cone', 'sphere', 'hemisphere', 'circle'] } }),
      p('boxSize', 'vector3', [1, 1, 1], 'Size of the box.', { label: 'Scale', section: 'Shape', showIf: { prop: 'shape', in: ['box'] } }),
      p('colorOverLifetime', 'gradient', [{ t: 0, c: color('#FFFFFF') }], 'Tint over each particle\'s life: "0: #FFF; 1: #FFF0".', { section: 'Over Lifetime', label: 'Color' }),
      p('sizeOverLifetime', 'curve', [{ t: 0, v: [1] }], 'Size multiplier over life: "0: 0; 0.2: 1; 1: 0".', { section: 'Over Lifetime', label: 'Size' }),
      p('rotationOverLifetime', 'range', range(0), 'Spin in degrees per second.', { section: 'Over Lifetime', label: 'Rotation' }),
      p('noise', 'number', 0, 'Turbulence strength.', { min: 0, section: 'Over Lifetime', label: 'Noise' }),
      p('blend', 'enum', 'alpha', 'Additive glows, Alpha Blend is for smoke and dust.', { options: opts(['alpha', 'Alpha Blend'], ['additive', 'Additive']), section: 'Renderer' }),
      p('texture', 'asset', '', 'Picture for each particle. Empty is a soft dot.', { asset: 'texture', section: 'Renderer' }),
      p('stretch', 'number', 0, 'Stretches particles along their motion. Good for sparks and rain.', { min: 0, section: 'Renderer' }),
      p('emission', 'number', 1, 'Brightness. Above 1 it glows when bloom is on.', { min: 0, section: 'Renderer' }),
    ],
  },
  {
    type: 'Rigidbody', category: 'Physics', icon: 'rigidbody', hasEnabled: false,
    description: 'Puts the object under control of physics. Needs a collider to hit things.',
    props: [
      p('mass', 'number', 1, 'Mass in kilograms.', { min: 0.0001 }),
      p('drag', 'number', 0, 'Air resistance when moving.', { min: 0 }),
      p('angularDrag', 'number', 0.05, 'Air resistance when turning.', { min: 0 }),
      p('useGravity', 'boolean', true, 'Whether gravity pulls it.'),
      p('isKinematic', 'boolean', false, 'Moved by scripts or animation only; pushes others but is never pushed.'),
      p('interpolation', 'enum', 'interpolate', 'Smooths motion between physics steps.', { label: 'Interpolate', options: opts('none', 'interpolate', 'extrapolate') }),
      p('collisionDetection', 'enum', 'discrete', 'Continuous stops fast objects passing through walls.', { options: opts('discrete', 'continuous', ['continuousDynamic', 'Continuous Dynamic'], ['continuousSpeculative', 'Continuous Speculative']) }),
      p('freezePosition', 'axes', '', 'World axes it cannot move along, like "x z".', { section: 'Constraints' }),
      p('freezeRotation', 'axes', '', 'World axes it cannot turn around, like "x z".', { section: 'Constraints' }),
    ],
  },
  {
    type: 'BoxCollider', category: 'Physics', icon: 'boxcollider', hasEnabled: true, multiple: true,
    description: 'Box shape for collisions.',
    props: [
      p('isTrigger', 'boolean', false, 'Detects overlaps without blocking.'),
      p('material', 'asset', '', 'A <physicMaterial> for friction and bounce.', { asset: 'physicMaterial' }),
      p('center', 'vector3', [0, 0, 0], 'Offset from the object.'),
      p('size', 'vector3', [1, 1, 1], 'Size before the object\'s scale is applied.'),
    ],
  },
  {
    type: 'SphereCollider', category: 'Physics', icon: 'spherecollider', hasEnabled: true, multiple: true,
    description: 'Sphere shape for collisions. The cheapest one.',
    props: [
      p('isTrigger', 'boolean', false, 'Detects overlaps without blocking.'),
      p('material', 'asset', '', 'A <physicMaterial> for friction and bounce.', { asset: 'physicMaterial' }),
      p('center', 'vector3', [0, 0, 0], 'Offset from the object.'),
      p('radius', 'number', 0.5, 'Radius before the object\'s scale is applied.', { min: 0 }),
    ],
  },
  {
    type: 'CapsuleCollider', category: 'Physics', icon: 'capsulecollider', hasEnabled: true, multiple: true,
    description: 'Capsule shape for collisions. Good for characters.',
    props: [
      p('isTrigger', 'boolean', false, 'Detects overlaps without blocking.'),
      p('material', 'asset', '', 'A <physicMaterial> for friction and bounce.', { asset: 'physicMaterial' }),
      p('center', 'vector3', [0, 0, 0], 'Offset from the object.'),
      p('radius', 'number', 0.5, 'Radius of the round ends.', { min: 0 }),
      p('height', 'number', 2, 'Full height, ends included.', { min: 0 }),
      p('direction', 'enum', 'y', 'Which way the capsule points.', { options: opts(['x', 'X-Axis'], ['y', 'Y-Axis'], ['z', 'Z-Axis']) }),
    ],
  },
  {
    type: 'MeshCollider', category: 'Physics', icon: 'meshcollider', hasEnabled: true,
    description: 'Collides with the exact MeshFilter shape. Turn on Convex if the object has a Rigidbody.',
    props: [
      p('convex', 'boolean', false, 'Wraps the shape in a simple hull. Required for moving objects.'),
      p('isTrigger', 'boolean', false, 'Detects overlaps without blocking. Needs Convex.'),
      p('material', 'asset', '', 'A <physicMaterial> for friction and bounce.', { asset: 'physicMaterial' }),
    ],
  },
  {
    type: 'CharacterController', category: 'Physics', icon: 'charactercontroller', hasEnabled: true,
    description: 'Walks, climbs steps and slides along walls when a script calls move(). Use instead of a Rigidbody for players.',
    props: [
      p('slopeLimit', 'number', 45, 'Steepest slope it can walk up, in degrees.', { min: 0, max: 90 }),
      p('stepOffset', 'number', 0.3, 'Highest step it climbs without jumping.', { min: 0 }),
      p('skinWidth', 'number', 0.02, 'Small gap kept from walls.', { min: 0.001 }),
      p('center', 'vector3', [0, 0, 0], 'Offset from the object.'),
      p('radius', 'number', 0.5, 'Radius of the capsule.', { min: 0.01 }),
      p('height', 'number', 2, 'Full height of the capsule.', { min: 0.02 }),
    ],
  },
  {
    type: 'HingeJoint', category: 'Physics', icon: 'joint', hasEnabled: false, requires: ['Rigidbody'],
    description: 'Lets the object swing around one axis, like a door.',
    props: [
      p('connectedBody', 'object', '', 'The object it is attached to. Empty pins it to the world.'),
      p('anchor', 'vector3', [0, 0, 0], 'Position of the hinge on this object.'),
      p('axis', 'vector3', [0, 1, 0], 'Axis it turns around, in this object\'s space.'),
      p('useLimits', 'boolean', false, 'Restrict how far it can turn.'),
      p('minAngle', 'number', -90, 'Lower limit in degrees.', { showIf: { prop: 'useLimits', in: [true] } }),
      p('maxAngle', 'number', 90, 'Upper limit in degrees.', { showIf: { prop: 'useLimits', in: [true] } }),
      p('motorSpeed', 'number', 0, 'Turns it by itself, in degrees per second.'),
      p('motorForce', 'number', 0, 'Strength of the motor. 0 turns it off.', { min: 0 }),
    ],
  },
  {
    type: 'FixedJoint', category: 'Physics', icon: 'joint', hasEnabled: false, requires: ['Rigidbody'],
    description: 'Glues the object to another one.',
    props: [p('connectedBody', 'object', '', 'The object it is attached to. Empty pins it to the world.')],
  },
  {
    type: 'SpringJoint', category: 'Physics', icon: 'joint', hasEnabled: false, requires: ['Rigidbody'],
    description: 'Pulls the object toward another one like an elastic band.',
    props: [
      p('connectedBody', 'object', '', 'The object it is attached to. Empty attaches to the starting position.'),
      p('anchor', 'vector3', [0, 0, 0], 'Where the spring attaches on this object.'),
      p('spring', 'number', 10, 'Strength.', { min: 0 }),
      p('damper', 'number', 0.5, 'How quickly it stops bouncing.', { min: 0 }),
      p('restLength', 'number', 0, 'Length at which it neither pushes nor pulls.', { min: 0 }),
    ],
  },
  {
    type: 'AudioSource', category: 'Audio', icon: 'audiosource', hasEnabled: true, multiple: true,
    description: 'Plays a sound.',
    props: [
      p('clip', 'asset', '', 'An <audio> name, file path or URL.', { asset: 'audio', label: 'AudioClip' }),
      p('mute', 'boolean', false, 'Silences it.'),
      p('playOnAwake', 'boolean', true, 'Start by itself. Browsers wait for the first click or key.'),
      p('loop', 'boolean', false, 'Repeat forever.'),
      p('volume', 'number', 1, 'Loudness.', { min: 0, max: 1, slider: true }),
      p('pitch', 'number', 1, 'Playback speed and pitch.', { min: 0.01, max: 3, slider: true }),
      p('spatialBlend', 'number', 0, '0 is the same everywhere, 1 gets quieter with distance.', { min: 0, max: 1, slider: true }),
      p('minDistance', 'number', 1, 'Full volume inside this distance.', { min: 0, section: '3D Sound Settings' }),
      p('maxDistance', 'number', 50, 'Stops getting quieter past this distance.', { min: 0, section: '3D Sound Settings' }),
    ],
  },
  {
    type: 'AudioListener', category: 'Audio', icon: 'audiolistener', hasEnabled: true,
    description: 'The ears of the scene. Usually on the camera.',
    props: [],
  },
  {
    type: 'Animation', category: 'Miscellaneous', icon: 'animation', hasEnabled: true,
    description: 'Plays an <animation> clip on this object and its children.',
    props: [
      p('clip', 'asset', '', 'Name of an <animation>.', { asset: 'animation', label: 'Animation' }),
      p('playAutomatically', 'boolean', true, 'Start by itself.'),
      p('speed', 'number', 1, 'Playback speed.'),
    ],
  },
  {
    type: 'OrbitCamera', category: 'Miscellaneous', icon: 'orbit', hasEnabled: true,
    description: 'Lets the viewer orbit and zoom with mouse or touch. Put it on the camera.',
    props: [
      p('target', 'object', '', 'Object to circle around. Empty uses Offset as a world position.'),
      p('offset', 'vector3', [0, 0, 0], 'Point to look at, relative to the target.'),
      p('distance', 'number', 0, 'Starting distance. 0 keeps the camera where it is placed.', { min: 0 }),
      p('minDistance', 'number', 1, 'Closest zoom.', { min: 0 }),
      p('maxDistance', 'number', 100, 'Farthest zoom.', { min: 0 }),
      p('minPitch', 'number', -85, 'Lowest look angle in degrees.', { min: -89, max: 89 }),
      p('maxPitch', 'number', 85, 'Highest look angle in degrees.', { min: -89, max: 89 }),
      p('autoRotate', 'number', 0, 'Degrees per second when nobody is touching it.'),
      p('damping', 'number', 0.12, 'Seconds the motion takes to settle.', { min: 0 }),
      p('enableZoom', 'boolean', true, 'Allow scroll and pinch.'),
      p('enablePan', 'boolean', false, 'Allow right-drag and two-finger drag to move the target.'),
    ],
  },
];

// ---------------------------------------------------------------- assets

const texNote = 'A <texture> name, file path or data URI.';

export const ASSETS: AssetDef[] = [
  {
    tag: 'material', kind: 'material', label: 'Material', icon: 'material', folder: 'Materials',
    description: 'How a surface looks. Referenced by name from MeshRenderer.',
    props: [
      p('shader', 'enum', 'standard', 'Standard reacts to light, Unlit ignores it, Toon has flat bands.', { options: opts('standard', 'unlit', 'toon') }),
      p('renderingMode', 'enum', 'opaque', 'Cutout drops pixels below Alpha Cutoff, Fade and Transparent blend.', { options: opts('opaque', 'cutout', 'fade', 'transparent') }),
      p('color', 'color', color('#FFFFFF'), 'Base colour, with alpha for transparency.', { label: 'Albedo', section: 'Main Maps' }),
      p('map', 'asset', '', `Albedo texture. ${texNote}`, { asset: 'texture', label: 'Albedo Map', section: 'Main Maps' }),
      p('alphaCutoff', 'number', 0.5, 'Pixels less opaque than this are dropped.', { min: 0, max: 1, slider: true, section: 'Main Maps', showIf: { prop: 'renderingMode', in: ['cutout'] } }),
      p('metallic', 'number', 0, '0 is plastic or wood, 1 is bare metal.', { min: 0, max: 1, slider: true, section: 'Main Maps', showIf: { prop: 'shader', in: ['standard'] } }),
      p('smoothness', 'number', 0.5, '0 is chalk, 1 is a mirror.', { min: 0, max: 1, slider: true, section: 'Main Maps', showIf: { prop: 'shader', in: ['standard'] } }),
      p('normalMap', 'asset', '', `Surface detail. ${texNote}`, { asset: 'texture', section: 'Main Maps', showIf: { prop: 'shader', in: ['standard', 'toon'] } }),
      p('normalScale', 'number', 1, 'Strength of the normal map.', { section: 'Main Maps', showIf: { prop: 'shader', in: ['standard', 'toon'] } }),
      p('occlusionMap', 'asset', '', `Baked shading. ${texNote}`, { asset: 'texture', label: 'Occlusion', section: 'Main Maps', showIf: { prop: 'shader', in: ['standard'] } }),
      p('emission', 'color', color('#000000'), 'Light the surface gives off. Black is off.', { section: 'Emission' }),
      p('emissionIntensity', 'number', 1, 'Multiplies Emission. Above 1 it glows when bloom is on.', { label: 'Intensity', min: 0, section: 'Emission' }),
      p('emissionMap', 'asset', '', `Emission texture. ${texNote}`, { asset: 'texture', section: 'Emission' }),
      p('tiling', 'vector2', [1, 1], 'How many times textures repeat.', { section: 'Textures' }),
      p('offset', 'vector2', [0, 0], 'Shifts textures.', { section: 'Textures' }),
      p('clearCoat', 'number', 0, 'A thin glossy layer on top, like car paint.', { min: 0, max: 1, slider: true, section: 'Advanced Options', showIf: { prop: 'shader', in: ['standard'] } }),
      p('transmission', 'number', 0, 'Lets light through like glass. Costs an extra render pass.', { min: 0, max: 1, slider: true, section: 'Advanced Options', showIf: { prop: 'shader', in: ['standard'] } }),
      p('doubleSided', 'boolean', false, 'Draw the back faces too.', { section: 'Advanced Options' }),
      p('flatShading', 'boolean', false, 'Hard-edged facets, for a low-poly look.', { section: 'Advanced Options', showIf: { prop: 'shader', in: ['standard', 'toon'] } }),
      p('fog', 'boolean', true, 'Whether scene fog affects it.', { section: 'Advanced Options' }),
    ],
  },
  {
    tag: 'texture', kind: 'texture', label: 'Texture', icon: 'texture', folder: 'Textures',
    description: 'A picture, from a file or generated from a pattern.',
    props: [
      p('src', 'string', '', 'File path, URL or data URI. Leave empty to use Pattern.'),
      p('pattern', 'enum', 'checker', 'Generated picture, so a single HTML file needs no image files.', { options: opts('checker', 'grid', 'stripes', 'dots', 'bricks', 'planks', 'noise', 'gradient', 'radial', 'windows'), showIf: { prop: 'src', in: [''] } }),
      p('colorA', 'color', color('#FFFFFF'), 'First pattern colour.', { showIf: { prop: 'src', in: [''] } }),
      p('colorB', 'color', color('#C8C8C8'), 'Second pattern colour.', { showIf: { prop: 'src', in: [''] } }),
      p('count', 'int', 8, 'How many cells the pattern has across.', { min: 1, max: 64, showIf: { prop: 'src', in: [''] } }),
      p('seed', 'int', 1, 'Changes the random parts of a pattern.', { showIf: { prop: 'src', in: [''] } }),
      p('filterMode', 'enum', 'bilinear', 'Point keeps pixels sharp.', { options: opts(['point', 'Point (no filter)'], 'bilinear') }),
      p('wrapMode', 'enum', 'repeat', 'What happens outside the picture.', { options: opts('repeat', 'clamp', 'mirror') }),
    ],
  },
  {
    tag: 'physicMaterial', kind: 'physicMaterial', label: 'Physic Material', icon: 'physicmaterial', folder: 'Physic Materials',
    description: 'Friction and bounce for colliders.',
    props: [
      p('friction', 'number', 0.6, '0 is ice, 1 is rubber.', { min: 0 }),
      p('bounciness', 'number', 0, '0 is a sandbag, 1 bounces forever.', { min: 0, max: 1, slider: true }),
      p('frictionCombine', 'enum', 'average', 'How friction mixes with the other surface.', { options: opts('average', 'minimum', 'multiply', 'maximum') }),
      p('bounceCombine', 'enum', 'average', 'How bounce mixes with the other surface.', { options: opts('average', 'minimum', 'multiply', 'maximum') }),
    ],
  },
  {
    tag: 'audio', kind: 'audio', label: 'Audio Clip', icon: 'audioclip', folder: 'Audio',
    description: 'A sound, from a file or generated.',
    props: [
      p('src', 'string', '', 'File path, URL or data URI. Leave empty to use Synth.'),
      p('synth', 'enum', 'blip', 'Generated sound, so a single HTML file needs no audio files.', { options: opts('blip', 'coin', 'jump', 'hit', 'explosion', 'laser', 'powerup', 'click', 'thud', 'whoosh', 'pluck', 'bell', 'step', 'pop', 'hum', 'wind', 'rain'), showIf: { prop: 'src', in: [''] } }),
      p('frequency', 'number', 1, 'Multiplies the pitch of the generated sound.', { min: 0.1, max: 8, showIf: { prop: 'src', in: [''] } }),
      p('length', 'number', 1, 'Multiplies the length of the generated sound.', { min: 0.1, max: 10, showIf: { prop: 'src', in: [''] } }),
      p('seed', 'int', 1, 'Picks a variation.', { showIf: { prop: 'src', in: [''] } }),
    ],
  },
  {
    tag: 'animation', kind: 'animation', label: 'Animation Clip', icon: 'animation', folder: 'Animations',
    description: 'Keyframes for an object and its children. Contains <curve> elements.',
    props: [
      p('length', 'number', 0, 'Seconds. 0 uses the last keyframe.', { min: 0 }),
      p('wrapMode', 'enum', 'loop', 'What happens at the end.', { options: opts('once', 'loop', ['pingPong', 'Ping Pong']) }),
    ],
  },
  {
    tag: 'model', kind: 'model', label: 'Model', icon: 'model', folder: 'Models',
    description: 'A glTF file (.glb or .gltf).',
    props: [
      p('src', 'string', '', 'File path, URL or data URI.'),
      p('scaleFactor', 'number', 1, 'Scales the model on import.', { min: 0.0001 }),
    ],
  },
  {
    tag: 'prefab', kind: 'prefab', label: 'Prefab', icon: 'prefab', folder: 'Prefabs',
    description: 'An object that can be placed many times. Contains one <object>.',
    props: [],
  },
];

export const CURVE_PROPS: PropDef[] = [
  p('path', 'string', '', 'Child to animate, like "Arm/Hand". Empty is the object itself.'),
  p('property', 'string', 'position', 'position, rotation, scale, one axis like position.y, or Component.property.'),
  p('keys', 'vectorCurve', [{ t: 0, v: [0] }], 'Keyframes: "0: 0 0 0; 1: 0 2 0" (seconds: value).'),
  p('ease', 'enum', 'smooth', 'How values move between keys.', { options: opts('smooth', 'linear', 'constant') }),
];

// ---------------------------------------------------------------- scene settings

export const SETTINGS: PropDef[] = [
  p('skybox', 'enum', 'procedural', 'What is drawn behind everything.', { options: opts('procedural', 'gradient', 'color', 'texture', 'none'), section: 'Environment' }),
  p('skyColor', 'color', color('#5B87C5'), 'Colour overhead.', { section: 'Environment', showIf: { prop: 'skybox', in: ['procedural', 'gradient', 'color'] } }),
  p('horizonColor', 'color', color('#C9D6E3'), 'Colour at the horizon.', { section: 'Environment', showIf: { prop: 'skybox', in: ['procedural', 'gradient'] } }),
  p('groundColor', 'color', color('#5E5953'), 'Colour below the horizon.', { section: 'Environment', showIf: { prop: 'skybox', in: ['procedural', 'gradient'] } }),
  p('sunSize', 'number', 0.04, 'Size of the sun disc. It follows the first directional light.', { min: 0, max: 0.5, slider: true, section: 'Environment', showIf: { prop: 'skybox', in: ['procedural'] } }),
  p('stars', 'number', 0, 'Amount of stars.', { min: 0, max: 1, slider: true, section: 'Environment', showIf: { prop: 'skybox', in: ['procedural', 'gradient'] } }),
  p('skyTexture', 'asset', '', 'Equirectangular picture.', { asset: 'texture', section: 'Environment', showIf: { prop: 'skybox', in: ['texture'] } }),
  p('skyExposure', 'number', 1, 'Brightness of the sky.', { min: 0, max: 4, slider: true, section: 'Environment', label: 'Exposure' }),
  p('ambientMode', 'enum', 'skybox', 'Where the soft fill light comes from.', { label: 'Source', options: opts('skybox', 'color', 'none'), section: 'Environment Lighting' }),
  p('ambientColor', 'color', color('#8A93A0'), 'Fill light colour.', { section: 'Environment Lighting', showIf: { prop: 'ambientMode', in: ['color'] } }),
  p('ambientIntensity', 'number', 1, 'Strength of the fill light.', { label: 'Intensity Multiplier', min: 0, max: 8, slider: true, section: 'Environment Lighting' }),
  p('fog', 'enum', 'none', 'Fades distant things into Fog Color.', { options: opts('none', 'linear', ['exponential', 'Exponential'], ['exponentialSquared', 'Exponential Squared']), section: 'Fog', label: 'Mode' }),
  p('fogColor', 'color', color('#808A94'), 'Colour things fade into.', { label: 'Color', section: 'Fog', showIf: { prop: 'fog', in: ['linear', 'exponential', 'exponentialSquared'] } }),
  p('fogStart', 'number', 10, 'Where linear fog begins.', { label: 'Start', section: 'Fog', showIf: { prop: 'fog', in: ['linear'] } }),
  p('fogEnd', 'number', 100, 'Where linear fog is solid.', { label: 'End', section: 'Fog', showIf: { prop: 'fog', in: ['linear'] } }),
  p('fogDensity', 'number', 0.01, 'Thickness of exponential fog.', { label: 'Density', min: 0, section: 'Fog', showIf: { prop: 'fog', in: ['exponential', 'exponentialSquared'] } }),
  p('toneMapping', 'enum', 'none', 'How bright values are squeezed onto the screen. ACES looks filmic.', { options: opts('none', ['aces', 'ACES'], ['agx', 'AgX'], 'neutral', 'reinhard'), section: 'Color' }),
  p('exposure', 'number', 1, 'Overall brightness.', { min: 0, max: 4, slider: true, section: 'Color' }),
  p('shadowDistance', 'number', 60, 'How far from the camera sun shadows are drawn. Smaller is sharper.', { min: 1, section: 'Shadows' }),
  p('gravity', 'vector3', [0, -9.81, 0], 'Pull on every Rigidbody.', { section: 'Physics' }),
  p('fixedTimestep', 'number', 0.02, 'Seconds between physics steps.', { min: 0.002, max: 0.1, section: 'Physics' }),
  p('pixelRatio', 'number', 2, 'Upper limit for sharpness on high-density screens. Lower is faster.', { min: 0.25, max: 3, section: 'Quality' }),
];

// ---------------------------------------------------------------- objects

export const OBJECT_ATTRS: PropDef[] = [
  p('name', 'string', 'GameObject', 'Shown in the Hierarchy and used by find().'),
  p('id', 'string', '', 'Unique handle for references: target="#player".'),
  p('prefab', 'string', '', 'Makes this an instance of a <prefab>. Children and components inside override the prefab.'),
  p('tag', 'string', 'Untagged', 'Label for finding and comparing objects.'),
  p('layer', 'string', 'Default', 'Group used by raycasts and layer visibility.'),
  p('active', 'boolean', true, 'false hides the object and its children and stops their scripts.'),
  p('static', 'boolean', false, 'Promise that it never moves. Saves work every frame.'),
  p('position', 'vector3', [0, 0, 0], 'Relative to the parent.'),
  p('rotation', 'vector3', [0, 0, 0], 'Degrees, relative to the parent. Applied Z, then X, then Y, as in Unity.'),
  p('scale', 'vector3', [1, 1, 1], 'One number scales evenly.'),
];

export const DEFAULT_TAGS = ['Untagged', 'Respawn', 'Finish', 'EditorOnly', 'MainCamera', 'Player', 'GameController'];
export const DEFAULT_LAYERS = ['Default', 'TransparentFX', 'Ignore Raycast', 'Water', 'UI'];

export const STRUCTURE_TAGS = ['scene', 'settings', 'assets', 'object', 'curve'];

const componentMap = new Map(COMPONENTS.map((c) => [c.type, c]));
const assetMap = new Map(ASSETS.map((a) => [a.tag, a]));

export const componentDef = (type: string): ComponentDef | undefined => componentMap.get(type);
export const assetDef = (tag: string): AssetDef | undefined => assetMap.get(tag);
export const isComponentTag = (tag: string): boolean => /^[A-Z]/.test(tag);
export const shapeDef = (v: string): ShapeDef | undefined => SHAPES.find((s) => s.value === v);

export const propDef = (def: { props: PropDef[] } | undefined, name: string): PropDef | undefined => def?.props.find((x) => x.name === name);
