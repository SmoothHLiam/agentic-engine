# Design

Agentic Engine is a scene editor for 3D HTML projects. The person using it already knows
Unity, so the interface follows the Unity Editor (dark theme, 2020-era layout). When a
choice comes up, the question is "what does Unity do?", not "what looks nice?".

## Brief

- **Subject and audience:** people who have Claude Code write 3D HTML pages and want to edit
  the result by hand, with the reflexes they already have from Unity.
- **Colour:** Unity's dark theme, exactly. Blue (`#2C5D87`) means selected. Nothing else is blue.
- **Type:** Inter, because that is what the Unity Editor uses on every platform. Roboto Mono in
  the code window, because that is the Editor's monospace font.
- **Layout:** the scene gets the most room. The HTML code can sit beside it.
- **Tone:** plain. Labels are Unity's own words.
- **Motion:** none, except where something is actually changing state.

## Rules

1. **The HTML file is the source of truth.** Every edit in the scene is a small text change in
   the file. There is no hidden project format.
2. **No dead controls.** If something isn't built, it isn't in the interface.
3. **One naming system.** The attribute in the HTML, the property in a script and the label in
   the Inspector are the same word: `angularDrag`, `angularDrag`, "Angular Drag".
4. Icons are drawn for this project. No Unity artwork, logos or fonts files are copied.

## Verified values

Font and type scale, from Unity's Editor Design System (Typography):

| Use | Size |
|---|---|
| Most text | Inter 12px |
| Search fields inside toolbars | Inter 11px |
| Labels in grids and small areas | Inter 10px |
| Only when absolutely necessary | Inter 9px |
| List labels, sparingly | Inter 14px |
| Window titles (such as Project Settings) | Inter 19px |

Inter 3.19 is bundled rather than 4.x: the Editor adopted Inter in 2019.3, and 4.x redrew
some glyphs. Contextual alternates are switched off because the Editor doesn't apply them.

Colours, from the USS built-in variable reference (Professional theme) in the Unity Manual,
cross-checked against pixels sampled from a real Editor screenshot:

| Variable | Value |
|---|---|
| window-background | `#383838` |
| window-border | `#242424` |
| window-text | `#BDBDBD` |
| label-text / label-text-focus | `#C4C4C4` / `#81B4FF` |
| default-border | `#232323` |
| app_toolbar-background | `#191919` |
| app_toolbar_button-background / hover | `#383838` / `#424242` |
| tab-background / checked | `#353535` / `#3C3C3C` |
| inspector_titlebar-background | `#3E3E3E` |
| button-background / hover / pressed | `#585858` / `#676767` / `#46607C` |
| button-border-accent | `#242424` |
| dropdown-background / border | `#515151` / `#303030` |
| input_field-background / border / focus | `#2A2A2A` / `#212121` / `#3A79BB` |
| object_field-background / button | `#282828` / `#373737` |
| highlight-background / inactive | `#2C5D87` / `#4D4D4D` |
| helpbox-background | `rgba(96, 96, 96, 0.2039216)` |
| alternated_rows-background | `#3F3F3F` |
| preview-background | `#313131` |
| link-text / warning-text / error-text | `#4C7EFF` / `#F4BC02` / `#D32222` |

Sampled from the screenshot: tab strip `#282828`, asset grid `#333333`, breadcrumb and footer
bars `#404040`, scene header row `#505050`, scrollbar thumb `#5F5F5F`.

Metrics, measured from the same screenshot: tree rows are 16px, Inspector rows are 18px plus
2px spacing, component headers are 22px, the main toolbar is 30px.
