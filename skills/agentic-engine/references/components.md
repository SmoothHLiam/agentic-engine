<!-- Generated from src/shared/schema.ts by `npm run build`. -->
# Components

Everything that can go inside an `<object>`. Each one also takes `enabled="false"`. Leave out anything that is at its default.

- Mesh: MeshFilter, MeshRenderer, TextMesh, Model
- Rendering: SpriteRenderer, Light, Camera, PostProcessing
- Effects: LineRenderer, TrailRenderer, ParticleSystem
- Physics: Rigidbody, BoxCollider, SphereCollider, CapsuleCollider, MeshCollider, CharacterController, HingeJoint, FixedJoint, SpringJoint
- Audio: AudioSource, AudioListener
- Miscellaneous: Animation, OrbitCamera

## Mesh

### MeshFilter

The shape of the object. Needs a MeshRenderer to be visible.

- `mesh` (shape, default cube) A built-in shape, or "Model/MeshName" from a <model> asset.
- `segments` (whole number, default 0) Smoothness of round shapes. 0 picks a sensible value. Only with mesh=sphere/capsule/cylinder/cone/prism/hemisphere/icosphere/torus/disc/ring/lathe/tube/roundedCube.
- `radius` (number, default 0.1) Corner radius of a roundedCube, or thickness of a tube. Only with mesh=roundedCube/tube.
- `thickness` (number, default 0.25) How thick the ring is, as a fraction of its radius. Only with mesh=torus/ring.
- `path` (text, default M0 0 H1 V1 H0 Z) SVG path data. Y points up. Later subpaths wound the other way cut holes. Only with mesh=extrude.
- `depth` (number, default 0.2) How far the path is pushed out. Only with mesh=extrude.
- `bevel` (number, default 0) Size of the rounded edge on an extrusion. Only with mesh=extrude.
- `profile` (text, default 0.5 0, 0.5 1) Outline to revolve: "radius height, radius height, ...", bottom to top. Only with mesh=lathe.
- `points` (text, default 0 0 0, 0 1 0, 1 1 0) Points the tube runs through: "x y z, x y z, ...". Only with mesh=tube.
- `closed` (true/false, default false) Join the end of the tube to its start. Only with mesh=tube.
- `smooth` (true/false, default true) Curve through the points instead of straight segments. Only with mesh=tube/lathe.

### MeshRenderer

Draws the MeshFilter with a material.

- `material` (material name) Name of a <material>. Empty uses the default grey material.
- `castShadows` (true/false, default true) Whether this object throws shadows.
- `receiveShadows` (true/false, default true) Whether shadows fall on this object.
- `renderOrder` (whole number, default 0) Higher numbers draw later. Useful for transparent layers.

### TextMesh

Text in the 3D world. For on-screen text use normal HTML instead.

- `text` (text, default Hello World) The text. A line break starts a new line.
- `fontSize` (number, default 0.5) Height of a line in world units.
- `color` (colour, default #FFFFFF) Text colour.
- `font` (text, default system-ui, sans-serif) CSS font family. The page must have loaded it.
- `fontWeight` (whole number, default 600) CSS font weight, 100 to 900.
- `alignment` (left | center | right, default center) How lines line up with each other.
- `anchor` (middleCenter | middleLeft | middleRight | upperCenter | lowerCenter, default middleCenter) Which part of the text sits at the object.
- `billboard` (true/false, default false) Always turn to face the camera.
- `emission` (number, default 1) Brightness. Above 1 it glows when bloom is on.

### Model

Shows a whole glTF file (.glb or .gltf), with its materials and animations.

- `src` (model name) A <model> name, file path or URL.
- `animation` (text) Name of the clip in the file to play. "*" plays the first one.
- `speed` (number, default 1) Playback speed of the clip.
- `castShadows` (true/false, default true) Whether the model throws shadows.
- `receiveShadows` (true/false, default true) Whether shadows fall on the model.

## Rendering

### SpriteRenderer

A flat picture in the 3D world.

- `sprite` (texture name) A <texture> name, file path or data URI.
- `color` (colour, default #FFFFFF) Tint, with alpha for transparency.
- `billboard` (true/false, default true) Always turn to face the camera.
- `flipX` (true/false, default false) Mirror left to right.
- `flipY` (true/false, default false) Mirror top to bottom.

### Light

Lights the scene. Direction is the object's forward (-Z).

- `type` (spot | directional | point | hemisphere, default point) Directional is a sun, Point is a bulb, Spot is a torch, Hemisphere is soft light from the sky.
- `range` (number, default 10) How far the light reaches. Only with type=point/spot.
- `spotAngle` (number, default 30) Full cone angle in degrees. Only with type=spot.
- `spotSoftness` (number, default 0.3) Softness of the cone's edge, 0 hard to 1 soft. Only with type=spot.
- `color` (colour, default #FFFFFF) Light colour.
- `groundColor` (colour, default #463C32) Colour coming up from below. Only with type=hemisphere.
- `intensity` (number, default 1) Brightness. 1 is normal, as in Unity.
- `shadows` (none | hard | soft, default none) Shadow quality. Point light shadows are the most expensive. Only with type=spot/directional/point.
- `shadowStrength` (number, default 1) How dark the shadows are. Only with shadows=hard/soft.
- `shadowResolution` (auto | 512 | 1024 | 2048 | 4096, default auto) Size of the shadow map. Only with shadows=hard/soft.
- `shadowBias` (number, default 0.05) Raise it if surfaces show stripes, lower it if shadows detach. Only with shadows=hard/soft.
- `shadowNormalBias` (number, default 0.4) Same job as Bias, pushed along the surface normal. Only with shadows=hard/soft.

### Camera

What the player sees. Looks along the object's forward (-Z). The enabled camera with the highest depth wins.

- `clearFlags` (skybox | solidColor | transparent, default skybox) What fills the empty parts of the view.
- `background` (colour, default #314D79) Fill colour when Clear Flags is Solid Color. Only with clearFlags=solidColor.
- `projection` (perspective | orthographic, default perspective) Perspective, or orthographic with no foreshortening.
- `fieldOfView` (number, default 60) Vertical view angle in degrees. Only with projection=perspective.
- `orthographicSize` (number, default 5) Half the height of the view in world units. Only with projection=orthographic.
- `nearClipPlane` (number, default 0.3) Nothing closer than this is drawn.
- `farClipPlane` (number, default 1000) Nothing farther than this is drawn.
- `depth` (number, default 0) When several cameras are enabled, the highest depth is used.

### PostProcessing

Screen effects. Put it on the camera.

- `bloom` (number, default 0.5) Strength of the glow around bright things. 0 turns it off.
- `bloomThreshold` (number, default 1) Only things brighter than this glow.
- `bloomRadius` (number, default 0.7) How far the glow spreads.
- `vignette` (number, default 0) Darkens the corners.
- `saturation` (number, default 0) -1 is greyscale, 1 is vivid.
- `contrast` (number, default 0) -1 is flat, 1 is harsh.
- `tint` (colour, default #FFFFFF) Multiplies the whole picture.
- `grain` (number, default 0) Film grain.
- `chromaticAberration` (number, default 0) Colour fringing toward the edges.

## Effects

### LineRenderer

A ribbon through a list of points that always faces the camera.

- `points` (text, default 0 0 0, 0 0 -1) Points: "x y z, x y z, ...".
- `width` (number, default 0.1) Ribbon width in world units.
- `color` (gradient, default 0: #FFFFFF) Colour along the line, start to end.
- `loop` (true/false, default false) Join the end to the start.
- `useWorldSpace` (true/false, default false) Read the points as world positions.
- `emission` (number, default 1) Brightness. Above 1 it glows when bloom is on.

### TrailRenderer

Leaves a ribbon behind the object as it moves.

- `time` (number, default 0.5) Seconds a piece of trail lasts.
- `width` (number, default 0.2) Width at the object.
- `endWidth` (number, default 0) Width at the far end.
- `color` (gradient, default 0: #FFFFFF; 1: #FFFFFF00) Colour from the object to the far end.
- `emission` (number, default 1) Brightness. Above 1 it glows when bloom is on.
- `emitting` (true/false, default true) Whether new trail is being laid down.

### ParticleSystem

Smoke, sparks, rain, dust. Emits along the object's up axis (+Y).

- `duration` (number, default 5) Length of one cycle in seconds.
- `looping` (true/false, default true) Start again when the cycle ends.
- `prewarm` (true/false, default false) Start as if it had already been running.
- `startLifetime` (number or min..max, default 5) Seconds each particle lives. "2..4" picks at random.
- `startSpeed` (number or min..max, default 5) Speed when emitted.
- `startSize` (number or min..max, default 1) Size when emitted.
- `startRotation` (number or min..max, default 0) Rotation when emitted, in degrees.
- `startColor` (colour or a..b, default #FFFFFF) Colour when emitted. "#F80..#FF0" picks between two.
- `gravityModifier` (number, default 0) How much gravity pulls. Negative floats up.
- `drag` (number, default 0) Slows particles down over time.
- `simulationSpace` (local | world, default local) World leaves particles behind when the object moves.
- `maxParticles` (whole number, default 1000) Upper limit alive at once.
- `playOnAwake` (true/false, default true) Start by itself.
- `rateOverTime` (number, default 10) Particles per second.
- `bursts` (bursts) Extra particles at set times: "0: 30; 1: 10..20".
- `shape` (cone | sphere | hemisphere | box | circle | point, default cone) Where particles appear and which way they head.
- `angle` (number, default 25) Spread of the cone in degrees. Only with shape=cone.
- `shapeRadius` (number, default 1) Radius of the shape. Only with shape=cone/sphere/hemisphere/circle.
- `boxSize` (x y z, default 1 1 1) Size of the box. Only with shape=box.
- `colorOverLifetime` (gradient, default 0: #FFFFFF) Tint over each particle's life: "0: #FFF; 1: #FFF0".
- `sizeOverLifetime` (curve, default 1) Size multiplier over life: "0: 0; 0.2: 1; 1: 0".
- `rotationOverLifetime` (number or min..max, default 0) Spin in degrees per second.
- `noise` (number, default 0) Turbulence strength.
- `blend` (alpha | additive, default alpha) Additive glows, Alpha Blend is for smoke and dust.
- `texture` (texture name) Picture for each particle. Empty is a soft dot.
- `stretch` (number, default 0) Stretches particles along their motion. Good for sparks and rain.
- `emission` (number, default 1) Brightness. Above 1 it glows when bloom is on.

## Physics

### Rigidbody

Puts the object under control of physics. Needs a collider to hit things.

- `mass` (number, default 1) Mass in kilograms.
- `drag` (number, default 0) Air resistance when moving.
- `angularDrag` (number, default 0.05) Air resistance when turning.
- `useGravity` (true/false, default true) Whether gravity pulls it.
- `isKinematic` (true/false, default false) Moved by scripts or animation only; pushes others but is never pushed.
- `interpolation` (none | interpolate | extrapolate, default interpolate) Smooths motion between physics steps.
- `collisionDetection` (discrete | continuous | continuousDynamic | continuousSpeculative, default discrete) Continuous stops fast objects passing through walls.
- `freezePosition` (axes such as "x z") World axes it cannot move along, like "x z".
- `freezeRotation` (axes such as "x z") World axes it cannot turn around, like "x z".

### BoxCollider

Box shape for collisions.

- `isTrigger` (true/false, default false) Detects overlaps without blocking.
- `material` (physicMaterial name) A <physicMaterial> for friction and bounce.
- `center` (x y z, default 0 0 0) Offset from the object.
- `size` (x y z, default 1 1 1) Size before the object's scale is applied.

### SphereCollider

Sphere shape for collisions. The cheapest one.

- `isTrigger` (true/false, default false) Detects overlaps without blocking.
- `material` (physicMaterial name) A <physicMaterial> for friction and bounce.
- `center` (x y z, default 0 0 0) Offset from the object.
- `radius` (number, default 0.5) Radius before the object's scale is applied.

### CapsuleCollider

Capsule shape for collisions. Good for characters.

- `isTrigger` (true/false, default false) Detects overlaps without blocking.
- `material` (physicMaterial name) A <physicMaterial> for friction and bounce.
- `center` (x y z, default 0 0 0) Offset from the object.
- `radius` (number, default 0.5) Radius of the round ends.
- `height` (number, default 2) Full height, ends included.
- `direction` (x | y | z, default y) Which way the capsule points.

### MeshCollider

Collides with the exact MeshFilter shape. Turn on Convex if the object has a Rigidbody.

- `convex` (true/false, default false) Wraps the shape in a simple hull. Required for moving objects.
- `isTrigger` (true/false, default false) Detects overlaps without blocking. Needs Convex.
- `material` (physicMaterial name) A <physicMaterial> for friction and bounce.

### CharacterController

Walks, climbs steps and slides along walls when a script calls move(). Use instead of a Rigidbody for players.

- `slopeLimit` (number, default 45) Steepest slope it can walk up, in degrees.
- `stepOffset` (number, default 0.3) Highest step it climbs without jumping.
- `skinWidth` (number, default 0.02) Small gap kept from walls.
- `center` (x y z, default 0 0 0) Offset from the object.
- `radius` (number, default 0.5) Radius of the capsule.
- `height` (number, default 2) Full height of the capsule.

### HingeJoint

Lets the object swing around one axis, like a door. Goes with Rigidbody.

- `connectedBody` (object reference) The object it is attached to. Empty pins it to the world.
- `anchor` (x y z, default 0 0 0) Position of the hinge on this object.
- `axis` (x y z, default 0 1 0) Axis it turns around, in this object's space.
- `useLimits` (true/false, default false) Restrict how far it can turn.
- `minAngle` (number, default -90) Lower limit in degrees. Only with useLimits=true.
- `maxAngle` (number, default 90) Upper limit in degrees. Only with useLimits=true.
- `motorSpeed` (number, default 0) Turns it by itself, in degrees per second.
- `motorForce` (number, default 0) Strength of the motor. 0 turns it off.

### FixedJoint

Glues the object to another one. Goes with Rigidbody.

- `connectedBody` (object reference) The object it is attached to. Empty pins it to the world.

### SpringJoint

Pulls the object toward another one like an elastic band. Goes with Rigidbody.

- `connectedBody` (object reference) The object it is attached to. Empty attaches to the starting position.
- `anchor` (x y z, default 0 0 0) Where the spring attaches on this object.
- `spring` (number, default 10) Strength.
- `damper` (number, default 0.5) How quickly it stops bouncing.
- `restLength` (number, default 0) Length at which it neither pushes nor pulls.

## Audio

### AudioSource

Plays a sound.

- `clip` (audio name) An <audio> name, file path or URL.
- `mute` (true/false, default false) Silences it.
- `playOnAwake` (true/false, default true) Start by itself. Browsers wait for the first click or key.
- `loop` (true/false, default false) Repeat forever.
- `volume` (number, default 1) Loudness.
- `pitch` (number, default 1) Playback speed and pitch.
- `spatialBlend` (number, default 0) 0 is the same everywhere, 1 gets quieter with distance.
- `minDistance` (number, default 1) Full volume inside this distance.
- `maxDistance` (number, default 50) Stops getting quieter past this distance.

### AudioListener

The ears of the scene. Usually on the camera.

No properties.

## Miscellaneous

### Animation

Plays an <animation> clip on this object and its children.

- `clip` (animation name) Name of an <animation>.
- `playAutomatically` (true/false, default true) Start by itself.
- `speed` (number, default 1) Playback speed.

### OrbitCamera

Lets the viewer orbit and zoom with mouse or touch. Put it on the camera.

- `target` (object reference) Object to circle around. Empty uses Offset as a world position.
- `offset` (x y z, default 0 0 0) Point to look at, relative to the target.
- `distance` (number, default 0) Starting distance. 0 keeps the camera where it is placed.
- `minDistance` (number, default 1) Closest zoom.
- `maxDistance` (number, default 100) Farthest zoom.
- `minPitch` (number, default -85) Lowest look angle in degrees.
- `maxPitch` (number, default 85) Highest look angle in degrees.
- `autoRotate` (number, default 0) Degrees per second when nobody is touching it.
- `damping` (number, default 0.12) Seconds the motion takes to settle.
- `enableZoom` (true/false, default true) Allow scroll and pinch.
- `enablePan` (true/false, default false) Allow right-drag and two-finger drag to move the target.

## Shapes

For `<MeshFilter mesh="…"/>`. Sizes are before scaling, in metres.

| mesh | size | collider that fits |
| --- | --- | --- |
| cube | 1 x 1 x 1 | BoxCollider |
| sphere | diameter 1 | SphereCollider |
| capsule | height 2, diameter 1 | CapsuleCollider |
| cylinder | height 2, diameter 1 | MeshCollider |
| plane | 10 x 10, faces up | MeshCollider |
| quad | 1 x 1, faces +Z | MeshCollider |
| cone | height 1, diameter 1 | MeshCollider |
| pyramid | 1 x 1 x 1, square base | MeshCollider |
| wedge | 1 x 1 x 1 ramp, rises toward -Z | MeshCollider |
| roundedCube | 1 x 1 x 1, radius sets the corner | BoxCollider |
| prism | height 1, diameter 1, segments sets the sides | MeshCollider |
| hemisphere | dome, diameter 1, height 0.5 | MeshCollider |
| icosphere | diameter 1, faceted | SphereCollider |
| torus | diameter 1 across the ring, lies flat | MeshCollider |
| disc | diameter 1, faces up | MeshCollider |
| ring | flat ring, diameter 1, faces up | MeshCollider |
| lathe | profile revolved around Y | MeshCollider |
| extrude | SVG path pushed out along Z | MeshCollider |
| tube | round tube through points | MeshCollider |
