<!-- Generated from src/shared/schema.ts by `npm run build`. -->
# Scene format

The page holds one or more `<script type="text/ae-scene">` blocks, one scene in each. Inside is markup that looks like XML: tags and attributes are case-sensitive, and every tag is closed.

## Contents

- Values
- Object attributes
- Assets: materials, textures, sounds, animations, models, prefabs
- Scene settings

## Values

- Vectors: `"1 2 3"`. For scale, one number does all three.
- Colours: `#RRGGBB`, `#RRGGBBAA` or a CSS name.
- Random between two: `"1..3"`, `"#FF0000..#FFAA00"`.
- Gradient: `"0: #FFFFFF; 1: #FFFFFF00"` (position 0 to 1, then colour). Curve: `"0: 0; 0.3: 1; 1: 0"`.
- Asset: its name, such as `material="Red"`. Textures, sounds and models also take a file path or address.
- Object: `"Name"`, a path `"Parent/Child"`, or `"#id"` for an object with `id="…"`.

## Object attributes

- `name` (text, default GameObject) Shown in the Hierarchy and used by find().
- `id` (text) Unique handle for references: target="#player".
- `prefab` (text) Makes this an instance of a <prefab>. Children and components inside override the prefab.
- `tag` (text, default Untagged) Label for finding and comparing objects.
- `layer` (text, default Default) Group used by raycasts and layer visibility.
- `active` (true/false, default true) false hides the object and its children and stops their scripts.
- `static` (true/false, default false) Promise that it never moves. Saves work every frame.
- `position` (x y z, default 0 0 0) Relative to the parent.
- `rotation` (x y z, default 0 0 0) Degrees, relative to the parent. Applied Z, then X, then Y, as in Unity.
- `scale` (x y z, default 1 1 1) One number scales evenly.

## Assets

Inside `<assets>`, once per scene, before the objects. Each needs a `name`.

### <material>

How a surface looks. Referenced by name from MeshRenderer.

- `shader` (standard | unlit | toon, default standard) Standard reacts to light, Unlit ignores it, Toon has flat bands.
- `renderingMode` (opaque | cutout | fade | transparent, default opaque) Cutout drops pixels below Alpha Cutoff, Fade and Transparent blend.
- `color` (colour, default #FFFFFF) Base colour, with alpha for transparency.
- `map` (texture name) Albedo texture. A <texture> name, file path or data URI.
- `alphaCutoff` (number, default 0.5) Pixels less opaque than this are dropped. Only with renderingMode=cutout.
- `metallic` (number, default 0) 0 is plastic or wood, 1 is bare metal. Only with shader=standard.
- `smoothness` (number, default 0.5) 0 is chalk, 1 is a mirror. Only with shader=standard.
- `normalMap` (texture name) Surface detail. A <texture> name, file path or data URI. Only with shader=standard/toon.
- `normalScale` (number, default 1) Strength of the normal map. Only with shader=standard/toon.
- `occlusionMap` (texture name) Baked shading. A <texture> name, file path or data URI. Only with shader=standard.
- `emission` (colour, default #000000) Light the surface gives off. Black is off.
- `emissionIntensity` (number, default 1) Multiplies Emission. Above 1 it glows when bloom is on.
- `emissionMap` (texture name) Emission texture. A <texture> name, file path or data URI.
- `tiling` (x y, default 1 1) How many times textures repeat.
- `offset` (x y, default 0 0) Shifts textures.
- `clearCoat` (number, default 0) A thin glossy layer on top, like car paint. Only with shader=standard.
- `transmission` (number, default 0) Lets light through like glass. Costs an extra render pass. Only with shader=standard.
- `doubleSided` (true/false, default false) Draw the back faces too.
- `flatShading` (true/false, default false) Hard-edged facets, for a low-poly look. Only with shader=standard/toon.
- `fog` (true/false, default true) Whether scene fog affects it.

### <texture>

A picture, from a file or generated from a pattern.

- `src` (text) File path, URL or data URI. Leave empty to use Pattern.
- `pattern` (checker | grid | stripes | dots | bricks | planks | noise | gradient | radial | windows, default checker) Generated picture, so a single HTML file needs no image files. Only with src="".
- `colorA` (colour, default #FFFFFF) First pattern colour. Only with src="".
- `colorB` (colour, default #C8C8C8) Second pattern colour. Only with src="".
- `count` (whole number, default 8) How many cells the pattern has across. Only with src="".
- `seed` (whole number, default 1) Changes the random parts of a pattern. Only with src="".
- `filterMode` (point | bilinear, default bilinear) Point keeps pixels sharp.
- `wrapMode` (repeat | clamp | mirror, default repeat) What happens outside the picture.

### <physicMaterial>

Friction and bounce for colliders.

- `friction` (number, default 0.6) 0 is ice, 1 is rubber.
- `bounciness` (number, default 0) 0 is a sandbag, 1 bounces forever.
- `frictionCombine` (average | minimum | multiply | maximum, default average) How friction mixes with the other surface.
- `bounceCombine` (average | minimum | multiply | maximum, default average) How bounce mixes with the other surface.

### <audio>

A sound, from a file or generated.

- `src` (text) File path, URL or data URI. Leave empty to use Synth.
- `synth` (blip | coin | jump | hit | explosion | laser | powerup | click | thud | whoosh | pluck | bell | step | pop | hum | wind | rain, default blip) Generated sound, so a single HTML file needs no audio files. Only with src="".
- `frequency` (number, default 1) Multiplies the pitch of the generated sound. Only with src="".
- `length` (number, default 1) Multiplies the length of the generated sound. Only with src="".
- `seed` (whole number, default 1) Picks a variation. Only with src="".

### <animation>

Keyframes for an object and its children. Contains <curve> elements.

- `length` (number, default 0) Seconds. 0 uses the last keyframe.
- `wrapMode` (once | loop | pingPong, default loop) What happens at the end.

### <model>

A glTF file (.glb or .gltf).

- `src` (text) File path, URL or data URI.
- `scaleFactor` (number, default 1) Scales the model on import.

### <prefab>

An object that can be placed many times. Contains one <object>.

`<animation>` holds `<curve>` tags:

- `path` (text) Child to animate, like "Arm/Hand". Empty is the object itself.
- `property` (text, default position) position, rotation, scale, one axis like position.y, or Component.property.
- `keys` (keys, default 0: 0) Keyframes: "0: 0 0 0; 1: 0 2 0" (seconds: value).
- `ease` (smooth | linear | constant, default smooth) How values move between keys.

`<prefab name="Tree">` holds one `<object>`. Place it with `<object prefab="Tree" position="3 0 1"/>`, or from a script with `this.instantiate('Tree', position)`. What is written inside an instance changes only that instance:

```xml
<object prefab="Tree" position="3 0 1">
  <Light intensity="2"/>                               <!-- changes one property of a component -->
  <object name="Trunk" scale="1 2 1"/>                 <!-- changes a child, found by name -->
  <object name="Bird"><MeshFilter mesh="cone"/><MeshRenderer/></object>  <!-- adds a child -->
  <object name="Leaves" removed="true"/>               <!-- takes a child away -->
</object>
```

## Scene settings

One `<settings …/>` at the top of the scene.

**Environment**

- `skybox` (procedural | gradient | color | texture | none, default procedural) What is drawn behind everything.
- `skyColor` (colour, default #5B87C5) Colour overhead. Only with skybox=procedural/gradient/color.
- `horizonColor` (colour, default #C9D6E3) Colour at the horizon. Only with skybox=procedural/gradient.
- `groundColor` (colour, default #5E5953) Colour below the horizon. Only with skybox=procedural/gradient.
- `sunSize` (number, default 0.04) Size of the sun disc. It follows the first directional light. Only with skybox=procedural.
- `stars` (number, default 0) Amount of stars. Only with skybox=procedural/gradient.
- `skyTexture` (texture name) Equirectangular picture. Only with skybox=texture.
- `skyExposure` (number, default 1) Brightness of the sky.

**Environment Lighting**

- `ambientMode` (skybox | color | none, default skybox) Where the soft fill light comes from.
- `ambientColor` (colour, default #8A93A0) Fill light colour. Only with ambientMode=color.
- `ambientIntensity` (number, default 1) Strength of the fill light.

**Fog**

- `fog` (none | linear | exponential | exponentialSquared, default none) Fades distant things into Fog Color.
- `fogColor` (colour, default #808A94) Colour things fade into. Only with fog=linear/exponential/exponentialSquared.
- `fogStart` (number, default 10) Where linear fog begins. Only with fog=linear.
- `fogEnd` (number, default 100) Where linear fog is solid. Only with fog=linear.
- `fogDensity` (number, default 0.01) Thickness of exponential fog. Only with fog=exponential/exponentialSquared.

**Color**

- `toneMapping` (none | aces | agx | neutral | reinhard, default none) How bright values are squeezed onto the screen. ACES looks filmic.
- `exposure` (number, default 1) Overall brightness.

**Shadows**

- `shadowDistance` (number, default 60) How far from the camera sun shadows are drawn. Smaller is sharper.

**Physics**

- `gravity` (x y z, default 0 -9.81 0) Pull on every Rigidbody.
- `fixedTimestep` (number, default 0.02) Seconds between physics steps.

**Quality**

- `pixelRatio` (number, default 2) Upper limit for sharpness on high-density screens. Lower is faster.
