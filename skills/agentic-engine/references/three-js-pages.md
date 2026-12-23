# Ordinary three.js pages

The editor opens any page that draws with three.js: modules with an import map, or old global builds. It runs the page, pauses it on its first frame, and shows what it built. Nothing has to be converted.

## How edits get saved

When the person moves something or changes a colour, the editor changes the number in the page's own code. It works out which line decides the value, including through helper functions and lists:

| the code | what moving the object changes |
| --- | --- |
| `tree.position.set(3, 0, 1)` | those numbers |
| `const box = new THREE.Mesh(…)` and no position | adds `box.position.set(…)` below it |
| `addTree(3, 1)` and inside it `tree.position.set(x, 0, z)` | that call: `addTree(4.5, 1)` |
| `const cabin = createCabin();` and nothing that turns it | adds `cabin.rotation.y = …` below it |
| `addTree(3, 1);` where `addTree` returns the tree | names it: `const tree1 = addTree(3, 1);`, then adds the line |
| `scene.add(createLamp());` | splits it: `const lamp = createLamp();`, the new line, `scene.add(lamp);` |
| `for (const [x, z] of ROCKS)` over a list of numbers | that entry in the list |
| a loop with maths, such as `Math.cos(i) * 8` | nothing in the code fits one object, so it goes into the saved-edits block |

So code that is easy to edit gives each hand-placed thing its own line, its own call or its own entry in a list, with plain numbers, and stores it in a variable with a meaningful name. Helper functions should return what they make. Deleting, copying, and changing one part of something that a helper makes many times always go into the block. The Hierarchy takes its names from `object.name`, then from variable names, then from function names (`createCabin` shows as "Cabin").

Values that the code sets on every frame can't be changed from the editor. It tells the person which line sets them.

## The saved-edits block

Edits that no single line decides are kept at the top of the page:

```html
<script type="application/json" id="ae-edits">
{
  "objects": {
    "10:Group": { "at": [9, 0, 15.6], "position": [1, 0, 9] },
    "3.0:Mesh": { "at": [0, 1.25, 0], "material.color": "#aa3322", "removed": true }
  },
  "added": [ { "id": "a1", "of": "3:Group", "name": "Cabin (1)", "position": [-12, 0, 2] } ]
}
</script>
<script id="ae-apply">…</script>
```

A key is a place in the scene: `3.0:Mesh` is the first child of the scene's fourth child. `at` is where the code first put the object, which is how it is recognised if the code later gains or loses objects. Rotations are in radians. `removed` hides an object, and `added` holds copies.

These are the person's changes, so keep the block when you edit the page. If they ask you to clean it up or fold it into the code:

1. Work out which object each key means. Counting `scene.add` calls in order usually does it, and `at` confirms it.
2. Make the code produce the new value, in a place the editor can change next time: turn a formula loop into a list with an entry for each object, or give the object its own line or call. Give one that is turned or resized a variable (`const oak = addTree(3, 1); oak.rotation.y = 0.7;`), so that there is a name for later changes to use. The Hierarchy shows that name. A copy from the block already had one, so set it with `cabin2.name = 'Cabin (1)'`. Write out what a formula gave with seven decimals, or the picture shifts by a few pixels.
3. Remove that entry. When nothing is left, remove both script tags and the comment above them.
4. Check with `node scripts/look.mjs page.html --same before.html`, where `before.html` is a copy from before you started. It compares every object to within half a millimetre, wherever the camera points, and holds time still so that animation doesn't get in the way.

## Converting to an engine page

Do this only when asked, because it is a rewrite. It is worth it when the person wants prefabs, physics, components and scripts they can set up in the Inspector. Turn hand-placed objects into `<object>` tags with names, helper functions into prefabs, constants at the top of the file into script fields, and the animation loop into `update()` methods. `look.mjs --objects` on both versions shows whether everything arrived in the right place.
