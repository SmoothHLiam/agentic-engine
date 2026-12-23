import { useEffect, useRef, useState } from 'preact/hooks';
import { ed, type Tool } from '../core/editor.ts';
import { runtime } from '../core/session.ts';
import { Icon } from './icons.tsx';
import { closeMenu, closeTop, dialogOpen, isMac, keyText, menuOpen, openMenu, SEP, type MenuItem } from './overlay.tsx';
import { useEd } from './hooks.ts';
import { Dock, dock, layoutMenu, WINDOWS } from './dock.tsx';
import { Hierarchy, beginRename } from './windows/hierarchy.tsx';
import { SceneWindow } from './windows/scene.tsx';
import { GameWindow } from './windows/game.tsx';
import { Inspector } from './windows/inspector.tsx';
import { ProjectWindow } from './windows/project.tsx';
import { ConsoleWindow, openLog } from './windows/console.tsx';
import { CodeWindow } from './windows/code.tsx';
import { LightingWindow } from './windows/lighting.tsx';
import { AnimationWindow } from './windows/animation.tsx';
import { assetMenu, componentMenu, copy, copyForClaude, createEmpty, createMenu, duplicate, edit, groupSelection, newScene, paste, remove, selectAll, toggleActive } from '../core/commands.ts';
import { SAMPLES, buildAndRun, canClose, openDrop, openRecent, openSample, pickFolder, pickImport, pickOpen, recents, save, saveAs, shareLink, type Recent } from '../core/io.ts';
import { about, buildSettings, newProject, openClipboard, openUrlDialog, preferences, shortcuts, skillDialog, SmallScreenNote } from './dialogs.tsx';
import { view } from '../scene/sceneview.ts';
import { DEFAULT_LAYERS } from '../../shared/schema.ts';

Object.assign(WINDOWS, {
  hierarchy: { title: 'Hierarchy', icon: 'hierarchy', comp: Hierarchy }, scene: { title: 'Scene', icon: 'scene', comp: SceneWindow }, game: { title: 'Game', icon: 'game', comp: GameWindow }, code: { title: 'HTML', icon: 'code', comp: CodeWindow }, inspector: { title: 'Inspector', icon: 'inspector', comp: Inspector }, lighting: { title: 'Lighting', icon: 'lighting', comp: LightingWindow }, project: { title: 'Project', icon: 'project', comp: ProjectWindow }, console: { title: 'Console', icon: 'console', comp: ConsoleWindow }, animation: { title: 'Animation', icon: 'animation', comp: AnimationWindow },
});

let recent: Recent[] = [];
const refreshRecent = () => void recents().then((r) => { recent = r; });

function menus(): Record<string, () => MenuItem[]> {
  const n = ed.native, some = ed.ids.length > 0, any = ed.project.files.size > 0, stopped = ed.play === 'stopped';
  return {
    File: () => [
      { label: 'New Project...', run: newProject }, { label: 'Open...', key: 'Ctrl+O', run: () => void pickOpen() }, { label: 'Open Folder...', run: () => void pickFolder() }, { label: 'Open From Address...', run: () => void openUrlDialog() }, { label: 'Open From Clipboard', run: () => void openClipboard() },
      { label: 'Open Recent', disabled: !recent.length, sub: recent.map((r) => ({ label: r.name, icon: r.kind === 'folder' ? 'folder' : 'html', run: () => void openRecent(r) })) }, { label: 'Open Sample', disabled: !SAMPLES.length, sub: SAMPLES.map((s) => ({ label: s.name, run: async () => { if (await canClose()) void openSample(s.file); } })) }, SEP,
      { label: 'Save', key: 'Ctrl+S', disabled: !any, run: () => void save() }, { label: 'Save As...', key: 'Ctrl+Shift+S', disabled: !any, run: () => void saveAs() }, SEP, { label: 'New Scene...', disabled: !n, run: () => void newScene() }, SEP,
      { label: 'Build Settings...', key: 'Ctrl+Shift+B', disabled: !any, run: () => buildSettings() }, { label: 'Build And Run', key: 'Ctrl+B', disabled: !any, run: () => void buildAndRun() }, { label: 'Copy Share Link', disabled: !any, run: async () => { const l = await shareLink(); if (l.length > 60000) { ed.notify('This page is too big to fit in a link. Export it instead.', 'warn'); return; } await navigator.clipboard?.writeText(l); ed.notify('Copied a link that opens this page in the editor'); } },
    ],
    Edit: () => { const u = ed.project.undoStack, r = ed.project.redoStack; return [
      { label: `Undo${u.length ? ' ' + u[u.length - 1].label : ''}`, key: 'Ctrl+Z', disabled: !u.length, run: () => ed.undo() }, { label: `Redo${r.length ? ' ' + r[r.length - 1].label : ''}`, key: 'Ctrl+Y', disabled: !r.length, run: () => ed.redo() }, SEP,
      { label: 'Select All', key: 'Ctrl+A', disabled: !ed.backend, run: selectAll }, { label: 'Deselect All', disabled: !ed.selection, run: () => ed.setSelection(null) }, SEP,
      { label: 'Cut', key: 'Ctrl+X', disabled: !some || !n, run: () => copy(true) }, { label: 'Copy', key: 'Ctrl+C', disabled: !some || !n, run: () => copy() }, { label: 'Paste', key: 'Ctrl+V', disabled: ed.clipboard?.kind !== 'nodes', run: () => paste() }, SEP,
      { label: 'Duplicate', key: 'Ctrl+D', disabled: !some, run: duplicate }, { label: 'Rename', key: 'F2', disabled: !some, run: beginRename }, { label: 'Delete', key: 'Delete', disabled: !ed.selection, run: remove }, SEP,
      { label: 'Frame Selected', key: 'F', disabled: !ed.backend, run: () => view?.frame() }, SEP,
      { label: 'Play', key: 'Ctrl+P', checked: !stopped, disabled: !any, run: () => runtime.toggle() }, { label: 'Pause', key: 'Ctrl+Shift+P', checked: ed.play === 'paused', disabled: !any, run: () => runtime.pause() }, { label: 'Step', key: 'Ctrl+Alt+P', disabled: stopped, run: () => runtime.step() }, SEP, { label: 'Preferences...', run: preferences },
    ]; },
    Assets: () => [{ label: 'Create', disabled: !n, sub: assetMenu() }, { label: 'Import New Asset...', disabled: !n, run: () => void pickImport() }, SEP, { label: 'Find References In Scene', disabled: ed.selection?.kind !== 'asset', run: () => { if (ed.selection?.kind === 'asset') { const u = n!.usersOf(ed.selection.list[0]); if (u.length) ed.select(u); else ed.notify('Nothing in the scene uses it.'); } } }],
    GameObject: () => [...createMenu(null), SEP, { label: 'Create Empty Child', key: 'Alt+Shift+N', disabled: !some || !n, run: () => createEmpty(ed.active!.id) }, { label: 'Create Empty Parent', disabled: !some || !n, run: groupSelection }, SEP, { label: 'Move To View', key: 'Ctrl+Alt+F', disabled: !some, run: () => edit(() => view?.moveToView()) }, { label: 'Align With View', key: 'Ctrl+Shift+F', disabled: !some, run: () => edit(() => view?.alignWithView()) }, { label: 'Align View to Selected', disabled: !some, run: () => view?.alignToSelected() }, { label: 'Toggle Active State', key: 'Alt+Shift+A', disabled: !some, run: toggleActive }, SEP, { label: 'Copy for Claude Code', disabled: !some, run: copyForClaude }],
    Component: () => componentMenu(),
    Window: () => [{ label: 'Layouts', sub: layoutMenu() }, SEP, ...Object.entries(WINDOWS).map(([k, w]) => ({ label: w.title, icon: w.icon, checked: false, run: () => dock.show(k) }))],
    Help: () => [{ label: 'Shortcuts', run: shortcuts }, { label: 'Claude Skill', run: skillDialog }, { label: 'Scene Format', run: () => { open('https://github.com/SmoothHLiam/agentic-engine#the-scene-format', '_blank', 'noopener'); } }, { label: 'Report a Problem', run: () => { open('https://github.com/SmoothHLiam/agentic-engine/issues/new', '_blank', 'noopener'); } }, SEP, { label: 'About', run: about }],
  };
}

function MenuBar() {
  useEd('project', 'files', 'history'); const [on, setOn] = useState<string | null>(null), refs = useRef<Record<string, HTMLButtonElement | null>>({}), names = Object.keys(menus());
  // The button has the focus while its menu is open, so the arrow keys can move on to the next one.
  const show = (k: string) => { const b = refs.current[k]!, r = b.getBoundingClientRect(); setOn(k); openMenu(menus()[k](), { x: r.left, y: r.bottom }, () => { setOn((c) => (c === k ? null : c)); if (!document.body.classList.contains('kbd')) b.blur(); }); b.focus(); };
  const p = ed.project;
  return <div class="menubar" role="menubar"><span class="logo"><img src="icon.svg" width={16} height={16} alt="Agentic Engine" /></span>{names.map((k, i) => <button key={k} ref={(e) => { refs.current[k] = e; }} role="menuitem" aria-haspopup="menu" aria-expanded={on === k} class={on === k ? 'on' : ''} onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); if (on === k) closeMenu(); else show(k); }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') { e.preventDefault(); show(k); } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); const next = names[(i + (e.key === 'ArrowRight' ? 1 : -1) + names.length) % names.length]; if (on) show(next); else refs.current[next]?.focus(); } }} onPointerEnter={() => { if (on && on !== k) show(k); }}>{k}</button>)}
    <span class="title clip">{p.files.size ? <><b class="clip">{p.name}</b><span class="dim clip">{p.main}{p.dirty ? ' (unsaved)' : ''}</span></> : null}</span></div>;
}

const TOOLS: [Tool, string, string][] = [['hand', 'Hand', 'Q'], ['move', 'Move', 'W'], ['rotate', 'Rotate', 'E'], ['scale', 'Scale', 'R'], ['rect', 'Rect', 'T'], ['transform', 'Transform', 'Y']];
function Toolbar() {
  const e = useEd('tool', 'play', 'layout', 'project', 'scene', 'files'), any = e.project.files.size > 0;
  return <div class="toolbar"><div class="side"><div class="seg" role="radiogroup" aria-label="Tools">{TOOLS.map(([t, l, k]) => <button key={t} class={`tb ${e.tool === t ? 'on' : ''}`} role="radio" aria-checked={e.tool === t} aria-label={`${l} tool`} title={`${l} (${k})`} onClick={() => e.setTool(t)}><Icon name={t} /></button>)}</div>
    <div class="seg"><button class="tb" aria-label={`Handles at the ${e.pivot}`} title="Where the handles sit (Z)" onClick={() => e.set('pivot', e.pivot === 'center' ? 'pivot' : 'center')}><Icon name={e.pivot === 'center' ? 'pivotCenter' : 'pivotPivot'} /><span class="tx">{e.pivot === 'center' ? 'Center' : 'Pivot'}</span></button><button class="tb" aria-label={`Handles point the ${e.space} way`} title="Which way the handles point (X)" onClick={() => e.set('space', e.space === 'local' ? 'global' : 'local')}><Icon name={e.space} /><span class="tx">{e.space === 'local' ? 'Local' : 'Global'}</span></button><button class={`tb ${e.snap ? 'on' : ''}`} aria-pressed={e.snap} aria-label="Snapping" title={`Snap: move ${e.prefs.moveSnap}, rotate ${e.prefs.rotateSnap}\u00b0. Hold Ctrl for the opposite.`} onClick={() => e.set('snap', !e.snap)}><Icon name="snap" /></button></div></div>
    <div class="seg"><button class={`tb play ${e.play !== 'stopped' ? 'on' : ''}`} aria-pressed={e.play !== 'stopped'} aria-label={e.play === 'stopped' ? 'Play' : 'Stop'} title={`${e.play === 'stopped' ? 'Play' : 'Stop'} (${keyText('Ctrl+P')})`} disabled={!any} onClick={() => runtime.toggle()}><Icon name="play" /></button><button class={`tb play ${e.play === 'paused' ? 'on' : ''}`} aria-pressed={e.play === 'paused'} aria-label="Pause" title={`Pause (${keyText('Ctrl+Shift+P')})`} disabled={!any} onClick={() => runtime.pause()}><Icon name="pause" /></button><button class="tb" aria-label="Step" title={`Step (${keyText('Ctrl+Alt+P')})`} disabled={e.play === 'stopped'} onClick={() => runtime.step()}><Icon name="step" /></button></div>
    <div class="side r"><div class="seg"><button class={`tb ${dock.isVisible('code') ? 'on' : ''}`} aria-pressed={dock.isVisible('code')} aria-label="HTML" title="Show the HTML beside the scene" onClick={() => { if (dock.isVisible('code') && dock.groupOf('code')!.tabs.length === 1) dock.close('code'); else if (dock.isVisible('code')) { const g = dock.groupOf('code')!; g.on = g.tabs.find((t) => t !== 'code')!; dock.changed(); } else dock.show('code'); }}><Icon name="code" /><span class="tx">HTML</span></button></div>
      <div class="seg opn"><button class="tb" aria-label="Open" title={`Open an HTML file (${keyText('Ctrl+O')}). The File menu also opens folders, addresses and samples.`} onClick={() => void pickOpen()}><Icon name="folderOpen" /><span class="tx">Open</span></button></div>
      <div class="seg"><button class="tb" aria-label="Export" title="Export" disabled={!any} onClick={() => buildSettings()}><Icon name="export" /><span class="tx">Export</span></button></div>
      <div class="seg"><button class="tb" aria-haspopup="menu" onClick={(ev) => openMenu(layersMenu(), ev.currentTarget)}>Layers<Icon name="down" size={10} /></button></div><div class="seg"><button class="tb" aria-haspopup="menu" onClick={(ev) => openMenu(layoutMenu(), ev.currentTarget)}>Layout<Icon name="down" size={10} /></button></div></div></div>;
}
function layersMenu(): MenuItem[] { const all = [...new Set([...DEFAULT_LAYERS, ...[...(ed.backend?.byId.values() ?? [])].map((n) => n.layer)])], h = ed.hiddenLayers, set = (f: () => void) => () => { f(); ed.applyHidden(); }; return [{ head: 'Shown in the Scene view' }, { label: 'Everything', checked: !h.size, run: set(() => h.clear()) }, { label: 'Nothing', checked: all.every((l) => h.has(l)), run: set(() => all.forEach((l) => h.add(l))) }, SEP, ...all.map((l) => ({ label: l, checked: !h.has(l), run: set(() => { if (h.has(l)) h.delete(l); else h.add(l); }) }))]; }

function StatusBar() {
  const e = useEd('console', 'project', 'scene', 'files'), l = [...e.logs].reverse().find((x) => x.level === 'error') ?? e.logs[e.logs.length - 1];
  return <div class="statusbar">{l ? <button class={`msg ${l.level === 'error' ? 'err' : ''}`} onClick={() => { dock.show('console'); }} onDblClick={() => openLog(l)}><Icon name={l.level} size={14} /><span class="clip">{l.text.split('\n')[0]}</span></button> : <span class="msg dim hint"><span class="clip">Drop an HTML file, a folder or a zip anywhere to open it</span></span>}{e.backend && <span class="dim" style={{ flex: 'none' }}>{e.backend.kind === 'live' ? 'three.js page' : 'Engine project'}, {e.backend.byId.size} objects</span>}</div>;
}

export function App() {
  const [drop, setDrop] = useState(false);
  useEffect(() => {
    refreshRecent();
    const offs = [ed.on('project', () => { refreshRecent(); document.title = ed.project.files.size ? `${ed.project.name}${ed.project.dirty ? '*' : ''} - Agentic Engine` : 'Agentic Engine'; }), ed.on('files', () => { document.title = `${ed.project.name}${ed.project.dirty ? '*' : ''} - Agentic Engine`; }), ed.on('play', () => { if (ed.play === 'playing') { dock.show('game', true); if (ed.prefs.maximizeOnPlay && !dock.max) { dock.max = 'game'; dock.changed(); } } else if (ed.play === 'stopped') { if (dock.max === 'game' && ed.prefs.maximizeOnPlay) { dock.max = null; dock.changed(); } const g = dock.groupOf('game'); if (g?.tabs.includes('scene')) { g.on = 'scene'; dock.focus = 'scene'; dock.changed(); } } })];
    let depth = 0;
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const enter = (e: DragEvent) => { if (!files(e)) return; e.preventDefault(); depth++; setDrop(true); }, over = (e: DragEvent) => { if (files(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; } }, leave = (e: DragEvent) => { if (files(e) && --depth <= 0) { depth = 0; setDrop(false); } }, end = () => { depth = 0; setDrop(false); }, dropped = (e: DragEvent) => { end(); if (!files(e) || e.defaultPrevented) return; e.preventDefault(); void openDrop(e.dataTransfer!); };
    const gone = (e: BeforeUnloadEvent) => { if (ed.project.dirty) { e.preventDefault(); e.returnValue = ''; } }, tab = () => document.body.classList.add('kbd'), mouse = () => document.body.classList.remove('kbd');
    addEventListener('dragenter', enter); addEventListener('dragover', over); addEventListener('dragleave', leave); addEventListener('drop', dropped); addEventListener('ae-drop-done', end); addEventListener('beforeunload', gone); addEventListener('keydown', keys); addEventListener('ae-game-focus', focusGame);
    addEventListener('keydown', (e) => { if (e.key === 'Tab') tab(); }, true); addEventListener('pointerdown', mouse, true);
    return () => { offs.forEach((f) => f()); };
  }, []);
  return <><MenuBar /><Toolbar /><SmallScreenNote /><Dock /><StatusBar />{drop && <div class="dropall"><div>Drop an HTML file, a folder or a zip to open it</div></div>}</>;
}
const focusGame = () => { closeMenu(); if (dock.focus !== 'game') { dock.focus = 'game'; dock.bump(); } };

// ---------------------------------------------------------------- shortcuts

function keys(e: KeyboardEvent): void {
  const t = e.target as HTMLElement, typing = !!t.closest?.('input:not([type=range]), textarea, [contenteditable=true], .cm-editor'), mod = isMac ? e.metaKey : e.ctrlKey, anyMod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), code = e.code;
  const run = (f: () => void) => { e.preventDefault(); f(); };
  if (e.key === 'Escape') { if (menuOpen()) closeMenu(); else if (!closeTop() && !typing) { if (view?.editing) { view.editing = null; view.dirty = true; } } return; }
  // These work everywhere, even while typing.
  if (anyMod && code === 'KeyS') return run(() => void (e.shiftKey ? saveAs() : save()));
  if (anyMod && code === 'KeyP') return run(() => { if (e.shiftKey) runtime.pause(); else if (e.altKey) runtime.step(); else runtime.toggle(); });
  if (anyMod && code === 'KeyO' && !e.shiftKey) return run(() => void pickOpen());
  if (anyMod && code === 'KeyB' && !typing) return run(() => (e.shiftKey ? buildSettings() : void buildAndRun()));
  if (typing || dialogOpen()) return;
  if (e.shiftKey && code === 'Space') return run(() => { const w = document.querySelector('.win:hover')?.getAttribute('data-win'); dock.toggleMax(dock.max ?? w ?? dock.focus); });
  if (mod && !e.altKey) {
    if (k === 'z') return run(() => (e.shiftKey ? ed.redo() : ed.undo()));
    if (k === 'y') return run(() => ed.redo());
    if (k === 'd') return run(duplicate);
    if (k === 'a') return run(selectAll);
    if (k === 'c' && !getSelection()?.toString()) return run(() => copy());
    if (k === 'x') return run(() => copy(true));
    if (k === 'v') return run(() => paste());
    if (e.shiftKey && code === 'KeyN') return run(() => createEmpty(null));
    if (e.shiftKey && k === 'f') return run(() => edit(() => view?.alignWithView()));
    return;
  }
  if (mod && e.altKey && code === 'KeyF') return run(() => edit(() => view?.moveToView()));
  if (e.altKey && e.shiftKey && code === 'KeyN' && ed.active) return run(() => createEmpty(ed.active!.id));
  if (e.altKey && e.shiftKey && code === 'KeyA') return run(toggleActive);
  if (anyMod || e.altKey) return;
  if (e.key === 'Delete' || (isMac && e.key === 'Backspace')) return run(remove);
  if (e.key === 'F2' || (isMac && e.key === 'Enter' && dock.focus === 'hierarchy')) return run(beginRename);
  if (k === 'f') return run(() => view?.frame());
  if (k === 'z') return run(() => ed.set('pivot', ed.pivot === 'center' ? 'pivot' : 'center'));
  if (k === 'x') return run(() => ed.set('space', ed.space === 'local' ? 'global' : 'local'));
  const tool = TOOLS.find((x) => x[2].toLowerCase() === k);
  if (tool && !e.shiftKey) return run(() => ed.setTool(tool[0]));
}
