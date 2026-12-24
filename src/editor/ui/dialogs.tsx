import { build } from '../core/page.ts';
import { useEffect, useState } from 'preact/hooks';
import { ed } from '../core/editor.ts';
import { TEMPLATES, SITE } from '../core/templates.ts';
import { SAMPLES, buildAndRun, canClose, openHtml, openSample, openUrl, runExport, type ExportKind } from '../core/io.ts';
import { ask, isMac, keyText, openDialog } from './overlay.tsx';
import { Icon } from './icons.tsx';
import { Check, NumberField, Row } from './fields.tsx';

export function newProject(): void {
  openDialog({ title: 'New Project', body: (close) => <NewBody close={close} /> });
}
function NewBody({ close }: { close(): void }) {
  const go = async (id: string) => { close(); if (await canClose()) openHtml('index.html', TEMPLATES.find((t) => t.id === id)!.html(), { kind: 'new', label: '' }); };
  return <><h2>New Project</h2>{TEMPLATES.map((t, i) => <button key={t.id} class="opt" data-focus={i === 0 ? true : undefined} onClick={() => void go(t.id)}><Icon name={t.icon} size={18} /><b>{t.label}</b><span>{t.about}</span></button>)}
    {SAMPLES.length > 0 && <><h2 style={{ marginTop: 14 }}>Samples</h2>{SAMPLES.map((s) => <button key={s.file} class="opt" onClick={async () => { close(); if (await canClose()) void openSample(s.file); }}><Icon name="html" size={18} /><b>{s.name}</b><span>{s.about}</span></button>)}</>}</>;
}

export async function openUrlDialog(): Promise<void> { const u = await ask('Open From Address', '', 'Address', 'Open'); if (u && (await canClose())) await openUrl(/^https?:/.test(u) ? u : 'https://' + u); }
export async function openClipboard(): Promise<void> {
  let t = '';
  try { t = await navigator.clipboard.readText(); } catch { ed.notify("The browser didn't allow reading the clipboard.", 'warn'); return; }
  if (!/<\w+[\s>]/.test(t)) { ed.notify('The clipboard has no HTML in it.', 'warn'); return; }
  if (await canClose()) openHtml('index.html', t.replace(/^\s*```(?:html)?\n/, '').replace(/\n```\s*$/, ''), { kind: 'new', label: 'Clipboard' });
}

const EXPORTS: { id: ExportKind; label: string; icon: string; about: string }[] = [
  { id: 'html', label: 'HTML', icon: 'html', about: 'The page as you see it in the HTML window. Small, readable, and loads the engine from the web.' },
  { id: 'standalone', label: 'Standalone HTML', icon: 'maximize', about: 'One file with everything inside. Works offline, from a double-click, and on sites that block outside scripts.' },
  { id: 'zip', label: 'ZIP', icon: 'folder', about: 'The whole project folder, for a web host or itch.io.' },
  { id: 'glb', label: 'glTF (.glb)', icon: 'model', about: 'The models, materials and lights, for Blender, or for Unity with its glTFast package. Scripts, particles and physics stay behind.' },
];
export function buildSettings(first: ExportKind = 'html'): void { openDialog({ title: 'Build Settings', body: (close) => <Build close={close} first={first} /> }); }
function Build({ close, first }: { close(): void; first: ExportKind }) {
  const [kind, setKind] = useState<ExportKind>(first), [busy, setBusy] = useState(false), [done, setDone] = useState<string>(''), [bad, setBad] = useState('');
  const errors = ed.logs.filter((l) => l.source === 'check' && l.level === 'error').length;
  const go = async () => { setBusy(true); setBad(''); setDone(''); try { const r = await runExport(kind); setDone(`Saved ${r.name} (${r.size > 1e6 ? (r.size / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(r.size / 1000)) + ' KB'})`); } catch (e) { setBad((e as Error).message); } setBusy(false); };
  return <><h2>Build Settings</h2><div role="radiogroup" aria-label="Format">{EXPORTS.map((x) => <button key={x.id} role="radio" aria-checked={kind === x.id} class={`opt ${kind === x.id ? 'on' : ''}`} disabled={x.id === 'glb' && !ed.backend} data-focus={kind === x.id ? true : undefined} onClick={() => { setKind(x.id); setDone(''); setBad(''); }}><Icon name={x.icon} size={18} /><b>{x.label}</b><span>{x.about}</span></button>)}</div>
    {errors > 0 && <div class="help" style={{ margin: '10px 0 0' }}><Icon name="warn" /><span>The Console lists {errors} error{errors > 1 ? 's' : ''} in this page. It may not run properly until {errors > 1 ? 'they are' : 'it is'} fixed.</span></div>}
    {bad && <div class="help" style={{ margin: '10px 0 0' }}><Icon name="error" /><span>{bad}</span></div>}{done && <div class="help" style={{ margin: '10px 0 0' }}><Icon name="info" /><span>{done}</span></div>}
    <div class="row" style={{ justifyContent: 'flex-end', gap: 8, marginTop: 14 }}><button class="btn" onClick={close}>Close</button><button class="btn" title="Open the finished page in a new tab" onClick={() => void buildAndRun()}>Build And Run</button><button class="btn pri" disabled={busy || !ed.project.files.size} onClick={() => void go()}>{busy ? 'Building...' : 'Build'}</button></div></>;
}

export function preferences(): void { openDialog({ title: 'Preferences', body: () => <Prefs /> }); }
function Prefs() {
  const [, bump] = useState(0), p = ed.prefs, set = (k: any, v: any) => { ed.pref(k, v); bump((n) => n + 1); };
  return <><h2>Preferences</h2><div class="hdr">General</div><Row label="Keep a Backup"><Check value={p.autosave} label="Keep a backup" onChange={(v) => set('autosave', v)} /><span class="dim">Stored in this browser, and opened again next time</span></Row>
    <div class="hdr">Grid and Snapping</div><NumberField label="Move" value={p.moveSnap} min={0.001} onChange={(v) => set('moveSnap', v)} /><NumberField label="Rotate" value={p.rotateSnap} min={0.1} max={180} onChange={(v) => set('rotateSnap', v)} /><NumberField label="Scale" value={p.scaleSnap} min={0.001} onChange={(v) => set('scaleSnap', v)} /><NumberField label="Grid Size" value={p.gridSize} min={0.01} onChange={(v) => set('gridSize', v)} />
    <div class="hdr">Scene View</div><NumberField label="Fly Speed" value={p.flySpeed} min={0.1} max={10} onChange={(v) => set('flySpeed', v)} /><NumberField label="Icon Size" value={p.iconSize} min={0.2} max={3} slider onChange={(v) => set('iconSize', v)} />
    <div class="hdr">Code</div><NumberField label="Text Size" value={p.codeSize} min={8} max={26} int onChange={(v) => set('codeSize', v)} /><Row label="Wrap Lines"><Check value={p.wrap} label="Wrap lines" onChange={(v) => set('wrap', v)} /></Row><Row label="Follow Selection"><Check value={p.follow} label="Follow selection" onChange={(v) => set('follow', v)} /></Row></>;
}

const KEYS: [string, [string, string][]][] = [
  ['Tools', [['Q', 'Hand'], ['W', 'Move'], ['E', 'Rotate'], ['R', 'Scale'], ['T', 'Rect'], ['Y', 'Transform'], ['Z', 'Pivot or Center'], ['X', 'Local or Global'], ['Ctrl', 'Hold while dragging to snap']]],
  ['Scene view', [['Right mouse + WASD', 'Fly. Q and E go down and up, Shift is faster, scroll sets the speed'], ['Alt + left mouse', 'Orbit'], ['Middle mouse', 'Pan'], ['Scroll', 'Zoom'], ['F', 'Frame the selection'], ['Ctrl+Shift+F', 'Align with view'], ['Ctrl+Alt+F', 'Move to view']]],
  ['Editing', [['Ctrl+Z', 'Undo'], ['Ctrl+Y', 'Redo'], ['Ctrl+D', 'Duplicate'], ['Delete', 'Delete'], ['F2', 'Rename'], ['Ctrl+Shift+N', 'Create empty object'], ['Ctrl+C / Ctrl+V', 'Copy and paste objects'], ['Alt+Shift+A', 'Turn the object on or off']]],
  ['Play and files', [['Ctrl+P', 'Play or stop'], ['Ctrl+Shift+P', 'Pause'], ['Ctrl+Alt+P', 'Step one frame'], ['Shift+Space', 'Maximize the window under the mouse'], ['Ctrl+S', 'Save'], ['Ctrl+O', 'Open'], ['Ctrl+B', 'Build and run']]],
];
export function shortcuts(): void { openDialog({ title: 'Shortcuts', wide: true, body: () => <><h2>Shortcuts</h2><div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '4px 28px' }}>{KEYS.map(([h, l]) => <div key={h}><div class="hdr">{h}</div><div class="keys">{l.map(([k, d]) => <><kbd>{keyText(k)}</kbd><span>{d}</span></>)}</div></div>)}</div></> }); }

export function skillDialog(): void {
  const lines = ['/plugin marketplace add SmoothHLiam/agentic-engine', '/plugin install agentic-engine@agentic-engine'];
  openDialog({ title: 'Claude Skill', body: () => <><h2>Teach Claude Code this engine</h2><p>The skill tells Claude how to write pages this editor can open, check them for mistakes, and open them here for you. In Claude Code, run these one at a time:</p>{lines.map((l) => <code class="code" key={l}>{l}</code>)}<p>Then ask for something, such as "make a 3D marble run I can edit", and say "open it in the engine" when it's done. Claude starts a small local server, so what you save here lands in the file, and what Claude changes shows up here.</p><button class="btn" onClick={() => void navigator.clipboard?.writeText(lines.join('\n')).then(() => ed.notify('Copied'))}>Copy</button></> });
}
export function about(): void {
  openDialog({ title: 'About', body: () => <><div class="row" style={{ gap: 12, marginBottom: 8 }}><img src="icon.svg" width={42} height={42} alt="" /><div><h2 style={{ margin: 0 }}>Agentic Engine</h2><span class="dim">Version 1.0.0{build && `, build ${build.slice(3)}`}</span></div></div><p>Edits 3D HTML pages the way the Unity Editor edits scenes. The HTML file is the project: every change you make here is a change in that file.</p><p>Built with three.js, Rapier, CodeMirror, Preact, Acorn and fflate. Set in Inter and Roboto Mono, the fonts the Unity Editor uses. Icons were drawn for this project.</p><p class="dim">Not made by or connected to Unity Technologies. Unity is their trademark.</p><p><a href="https://github.com/SmoothHLiam/agentic-engine" target="_blank" rel="noopener">Source code</a> &nbsp; <a href={SITE + 'licenses.txt'} target="_blank" rel="noopener">Licences</a></p></> });
}

/** A one-time nudge for people who open the site on a phone. */
export function SmallScreenNote() { const [on, set] = useState(innerWidth < 760 && !sessionStorage.getItem('ae-small')); useEffect(() => { if (on) try { sessionStorage.setItem('ae-small', '1'); } catch { /* fine */ } }, []); return on ? <div class="banner warn"><span class="grow">This works on a phone, but it's far easier on a computer.</span><button class="ib" aria-label="Dismiss" onClick={() => set(false)}><Icon name="close" size={12} /></button></div> : null; }
export { isMac };
