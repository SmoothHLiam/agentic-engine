---
name: agentic-engine
description: Build, edit, check and open 3D web pages that a person can then edit by hand in a Unity-style editor, with Hierarchy, Inspector, Scene view and the HTML side by side. Use this whenever someone wants anything 3D in a single HTML file or web page, such as a 3D game, scene, world, product viewer, physics toy or three.js or WebGL demo, even if they never mention an engine or editor. Also use it when they want to open, move things around in, tweak or export an existing HTML or three.js scene ("open it in the engine", "let me edit it like Unity"), and when an HTML file contains text/ae-scene, agentic-engine or ae-edits. Not for flat 2D canvas games, charts, CSS effects, or C# projects made in Unity itself.
---

# Agentic Engine

One HTML file is the whole project. The scene is markup, the behaviour is JavaScript, and both sit in the page. The person opens that same file in an editor laid out like Unity, drags things around, changes numbers in the Inspector and saves. Their changes land in the file you wrote, and yours show up in their editor. So the aim is a page that works, and that someone else can take apart.

## Which kind of page

- **New 3D page or game**: write an engine page, as described below. The result can be edited by hand afterwards.
- **An existing three.js page**: leave it as it is. The editor opens those too, and writes changes into their code. Read `references/three-js-pages.md` before changing one that has an `ae-edits` block, or when asked to make one easier to edit.
- **A page with `<script type="text/ae-scene">`**: it is already an engine page. Read it again before every change, because the person may have edited it since.

## Steps

The scripts are in this skill's folder and need only Node. `--help` lists what each can do, so there is no need to read them.

1. Copy `assets/template.html` and write the scene. Keep its import map as it is.
2. `node scripts/validate.mjs page.html` finds misspelled names, missing assets and parts that don't work together. Fix every error. `--fix` corrects the obvious ones.
3. `node scripts/look.mjs page.html shot.png` opens the page in a headless Chrome, saves a picture and prints console errors. Look at the picture. For a game, play it too: `--keys "d:1.5,space:0.2"` holds keys for that many seconds of the game's own time, and stays quick on a machine without a graphics card. A page that validates can still have the camera inside a wall, so don't skip this. `--objects` lists everything drawn, with positions, sizes and colours, when a picture isn't exact enough.
4. Open it for the person (see the end).

## An engine page

```html
<script type="text/ae-scene">
<scene name="Garden">
  <settings skyColor="#7FA8D8" horizonColor="#C9D6E3" groundColor="#A9B58C" fog="linear" fogColor="#C9D6E3" fogStart="15" fogEnd="60" toneMapping="aces"/>
  <assets>
    <material name="Grass" color="#6E8F4E" smoothness="0.1"/>
    <material name="Gold" color="#FFC93C" metallic="0.7" smoothness="0.7"/>
    <audio name="Chime" synth="coin"/>
    <prefab name="Coin">
      <object name="Coin" tag="Coin">
        <SphereCollider isTrigger="true" radius="0.6"/>
        <Spin speed="120"/>
        <object name="Disc" rotation="90 0 0" scale="0.8 0.05 0.8"><MeshFilter mesh="cylinder"/><MeshRenderer material="Gold"/></object>
      </object>
    </prefab>
  </assets>

  <object name="Main Camera" tag="MainCamera" position="0 5 9" rotation="-26 0 0"><Camera/><AudioListener/></object>
  <object name="Sun" rotation="-50 30 0"><Light type="directional" color="#FFF1D6" shadows="soft"/></object>
  <object name="Ground" static="true" scale="12 1 12"><MeshFilter mesh="plane"/><MeshRenderer material="Grass"/><MeshCollider/></object>

  <object name="Player" tag="Player" position="0 1 0">
    <MeshFilter mesh="capsule"/><MeshRenderer/>
    <CharacterController/>
    <Player speed="5"/>
    <AudioSource playOnAwake="false"/>
  </object>

  <object name="Coins">
    <object prefab="Coin" name="Coin 1" position="2 0.8 -1"/>
    <object prefab="Coin" name="Coin 2" position="-3 0.8 1"><Spin speed="300"/></object>
  </object>
</scene>
</script>

<script type="module">
import { AudioSource, Behaviour, CharacterController, Input, Time, register } from 'agentic-engine';

/** Turns the object at a steady speed. */
register(class Spin extends Behaviour {
  // [Tooltip("Degrees per second")]
  speed = 90;
  update() { this.transform.rotate(0, this.speed * Time.deltaTime, 0); }
});

/** Walks with WASD and collects coins. */
register(class Player extends Behaviour {
  // [Range(0, 20)]
  speed = 6;
  score = 0;
  start() { this.body = this.getComponent(CharacterController); }
  update() { this.body.simpleMove({ x: Input.getAxis('Horizontal') * this.speed, y: 0, z: -Input.getAxis('Vertical') * this.speed }); }
  onTriggerEnter(other) {
    if (!other.gameObject.compareTag('Coin')) return;
    this.destroy(other.gameObject);
    this.getComponent(AudioSource).playOneShot('Chime');
    document.getElementById('score').textContent = ++this.score;
  }
});
</script>
```

Components carry Unity's names and mostly Unity's properties, in camelCase, so what you know about Unity applies. Scripts are used as tags by their class name.

## Pages that are good to edit

These matter more than usual, because someone will open the scene and expect to find things in it.

- **Put what is placed by hand in the scene, not in code.** Objects a script creates don't exist until the game runs, so nobody can click them in the editor. Create things in code only when they really appear during play: bullets, enemies in waves, a random maze.
- **Name everything, and group it.** `Enemies > Guard 1` can be found. Forty objects called `Cube` can't.
- **Use a prefab for anything that appears twice.** Then one change reaches every copy.
- **Make tuning numbers into fields** with a tooltip or range: speeds, jump height, spawn rates. The person can change those while the game runs. A number buried in `update()` they will never find.
- **Name colours as materials** and reuse them, so the palette can be changed in one place.
- **Put scores, menus and buttons in HTML**, not in the 3D scene.

## Differences from Unity

- Forward is **-Z**, not +Z. Cameras and lights shine and look along -Z, and `transform.forward` is -Z. A sun that shines down needs a rotation such as `-50 30 0`, and a camera above the action looks down with a negative X.
- Characters you model facing the viewer face +Z. If a script steers with `forward`, model them facing -Z.
- A bright light has `intensity` 1 to 3, as in Unity's built-in renderer. The numbers from three.js examples (like 1000) are far too bright.
- `<MeshCollider/>` on something that moves needs `convex="true"`.
- Method names start with a small letter: `start`, `update`, `onTriggerEnter`.

## Making it look good

Default shapes on a grey floor look unfinished however good the game is. A few choices do most of the work: a palette of four to eight colours chosen for the subject; one shadow-casting sun plus a tinted ambient; fog in the horizon's colour so edges fade; and `<PostProcessing bloom="0.4" vignette="0.3"/>` on the camera. Go beyond cubes with `roundedCube`, `lathe` (vases, lamps, trees), `extrude` (an SVG path) and `tube` (wires, neon), and build things from several parts. For something that glows, such as a lantern, use a dark `color` with a bright `emission` in the same hue and `emissionIntensity` around 1.8 (a pale `color` washes out to cream), and put a point light of intensity 2 to 3 and range 5 to 6 inside it. Give actions a response: a sound from `<audio synth="…">`, a burst from a ParticleSystem, a little squash. A game also needs a way to restart, and on-screen buttons for phones.

## Changing a page the person has edited

They may have spent an hour placing things. Rewriting the file, or "cleaning it up", throws that away.

- Read the file again first, because your memory of it is out of date, and keep a copy to compare with.
- Change only what was asked, with small edits. Leave positions, values, names and order alone, including ones that look odd.
- If a change needs something moved or renamed that they placed, say so.
- Validate and look again afterwards. `node scripts/look.mjs page.html --same before.html` lists every object that is now drawn differently, which should be only what they asked for.

## Opening it for the person

- **On their computer** (Claude Code in a terminal or the desktop app): run `node scripts/open.mjs page.html` in the background and give them the address it prints. Their browser opens by itself. Saving in the editor writes the file, and changes you make to the file show up in the editor while it is open. Give it a folder instead when the page uses other files.
- **When your machine isn't theirs** (Claude Code on the web, a remote server): they can't reach that address. Give them the file instead, as an attachment if you can send one or else by its full path, and point them to https://smoothhliam.github.io/agentic-engine/, where they can drop it in. If the file is in a public repository, `https://smoothhliam.github.io/agentic-engine/?src=<raw address of the file>` opens it directly.
- **When it has to work entirely by itself** (offline, from a double-click, or on a site that blocks outside scripts): `node scripts/standalone.mjs page.html` writes a copy with the engine inside. The copy is for viewing. Keep editing the original, which stays small and readable.

The same exports are in the editor under File > Build Settings: the HTML itself, a standalone HTML that works offline, a ZIP for web hosts, or a .glb of the models, materials and lights, for Blender or for Unity with its glTFast package.

## Reference

- `references/components.md`: every component and shape with its properties. Look here before guessing a property.
- `references/scene-format.md`: value syntax, object attributes, materials, textures, sounds, animations, prefab overrides, sky, fog and gravity settings.
- `references/scripting.md`: script fields, lifecycle, physics, input, coroutines, sound, saving.
- `references/three-js-pages.md`: ordinary three.js pages and the saved-edits block.
