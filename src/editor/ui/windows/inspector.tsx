import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { ed, type Sel } from '../../core/editor.ts';
import type { GComp, GNode, PropTarget } from '../../core/backend.ts';
import type { AssetRef } from '../../core/native.ts';
import { ASSETS, COMPONENTS, DEFAULT_LAYERS, DEFAULT_TAGS, SETTINGS, assetDef, componentDef } from '../../../shared/schema.ts';
import { formatValue, nicify, sameValue, type PropDef } from '../../../shared/values.ts';
import { Icon } from '../icons.tsx';
import { ask, openMenu, openPopup, SEP, type MenuItem } from '../overlay.tsx';
import { useEd } from '../hooks.ts';
import { AssetField, Check, Fold, PropField, Row, Select, Text, Thumb, Vec, closed, kindLabel, mergeKey } from '../fields.tsx';
import { addComponent, copyForClaude, edit, newScript, tweak } from '../../core/commands.ts';
import type { LiveBackend } from '../../core/live.ts';
import { SCRIPTS } from '../../core/templates.ts';
import { view } from '../../scene/sceneview.ts';
import { PREVIEW_SHAPES, prefabObject, renderMaterial, renderObject } from '../../scene/previews.ts';
import { dock } from '../dock.tsx';
import { beginDrag, useDrop, type Payload } from '../dnd.tsx';
import { runtime } from '../../core/session.ts';
import { short } from '../../../runtime/assets.ts';

const folded = new Set<string>();

export function Inspector() {
  const e = useEd('scene', 'selection', 'project', 'play', 'tool', 'files', 'assets'), held = useRef<Sel>(null);
  if (!e.locked) held.current = e.selection;
  const s = e.locked ? held.current : e.selection;
  if (!e.backend && !(s?.kind === 'file')) return <div class="empty">Nothing selected.</div>;
  if (s?.kind === 'asset') return <AssetInspector key={s.list.map((a) => a.kind + a.name).join()} list={s.list} />;
  if (s?.kind === 'file') return <FileInspector path={s.path} />;
  if (s?.kind === 'script') return <ScriptInspector name={s.name} />;
  if (s?.kind === 'scene') return <SceneInspector />;
  const map = runtime.active ? runtime.byId : e.backend!.byId, nodes = (s?.kind === 'nodes' ? s.ids : []).map((id) => map.get(id)).filter(Boolean) as GNode[];
  if (!nodes.length) return <div class="insp" />;
  return <NodeInspector nodes={nodes} />;
}

// ---------------------------------------------------------------- objects

function NodeInspector({ nodes }: { nodes: GNode[] }) {
  const n = nodes[nodes.length - 1], b = ed.backend!, native = ed.native, live = b.kind === 'live', playing = runtime.active, ids = nodes.map((x) => x.id), multi = nodes.length > 1;
  const set = (attrs: Record<string, string | null>, label: string) => { if (playing) { runtime.setNode(ids, attrs); return; } tweak(() => b.setNode(ids, attrs, label)); };
  const same = (f: (x: GNode) => any) => nodes.every((x) => f(x) === f(n));
  const tags = [...new Set([...DEFAULT_TAGS, ...[...b.byId.values()].map((x) => x.tag)])], layers = [...new Set([...DEFAULT_LAYERS, ...[...b.byId.values()].map((x) => x.layer)])];
  const pick = (list: string[], cur: string, what: string, go: (v: string) => void) => (ev: MouseEvent) => openMenu([...list.map((t) => ({ label: t, checked: same((x) => (what === 'Tag' ? x.tag : x.layer)) && t === cur, run: () => go(t) })), SEP, { label: `Add ${what}...`, run: async () => { const t = await ask(`New ${what}`, '', 'Name', 'Add'); if (t) go(t); } }], ev.currentTarget as Element);
  // Component types every selected object has, in the active object's order.
  const comps = n.comps.map((c, i) => ({ c, peers: nodes.map((x) => { const nth = n.comps.slice(0, i).filter((y) => y.type === c.type).length; return { node: x.id, comp: x.comps.filter((y) => y.type === c.type)[nth] }; }) })).filter((x) => x.peers.every((p) => p.comp));
  const mats = [...new Set(comps.filter((x) => x.c.type === 'MeshRenderer').flatMap((x) => x.peers.map((p) => p.comp.get('material') as string)))];
  const pf = n.prefab;
  return <div class="insp" onContextMenu={(e) => e.preventDefault()}>
    <div class="head"><div class="big"><Icon name={n.icon} size={24} /></div><div>
      <div class="l1"><Check value={n.active} mixed={!same((x) => x.active)} label="Active" onChange={(v) => set({ active: v ? null : 'false' }, 'Set Active')} /><NameField n={n} multi={multi} set={(v) => set({ name: v }, 'Rename')} />
        {!live && <label class="row" style={{ gap: 4, flex: 'none' }}><Check value={n.isStatic} mixed={!same((x) => x.isStatic)} label="Static" onChange={(v) => set({ static: v ? 'true' : null }, 'Set Static')} />Static</label>}</div>
      {!live && <div class="l2"><span class="f" style={{ margin: 0 }}><span>Tag</span><button class="dd" aria-label="Tag" onClick={pick(tags, n.tag, 'Tag', (t) => set({ tag: t === 'Untagged' ? null : t }, 'Set Tag'))}><span class="clip">{same((x) => x.tag) ? n.tag : '—'}</span><Icon name="down" /></button></span><span class="f" style={{ margin: 0 }}><span>Layer</span><button class="dd" aria-label="Layer" onClick={pick(layers, n.layer, 'Layer', (t) => set({ layer: t === 'Default' ? null : t }, 'Set Layer'))}><span class="clip">{same((x) => x.layer) ? n.layer : '—'}</span><Icon name="down" /></button></span></div>}
      {pf && pf.isRoot && !multi && !playing && native && <div class="l2">{pf.missing ? <span style={{ color: 'var(--error-text)' }}>Missing prefab "{pf.name}"</span> : <><span style={{ width: 38 }}>Prefab</span><button class="btn grow" onClick={() => native.open({ stage: pf.name })}>Open</button><button class="btn grow" onClick={() => { ed.setSelection({ kind: 'asset', list: [{ kind: 'prefab', name: pf.name }] }); dock.show('project'); }}>Select</button><button class="btn grow" disabled={!native.hasOverrides(n.id)} onClick={(e) => openMenu([{ label: 'Apply All', run: () => edit(() => native.applyAll(n.id)) }, { label: 'Revert All', run: () => edit(() => native.revertAll(n.id)) }], e.currentTarget)}>Overrides<Icon name="down" size={10} /></button></>}</div>}
      {live && pf && !multi && <div class="l2 dim" style={{ gap: 6 }}><span class="clip grow" title={`Made by ${pf.name}, which runs more than once.`}>One of {(b as any).instancesOf(pf.name).length} made by {pf.name}</span><button class="btn" onClick={() => ed.select((b as any).instancesOf(pf.name))}>Select All</button></div>}
    </div></div>
    {(playing || (live && ed.play !== 'stopped')) && <div class="help"><Icon name="info" /><span>Changes made while playing are lost when you stop.</span></div>}
    {b.blocked && !playing && <div class="help"><Icon name="error" /><span>{b.blocked}</span></div>}
    <TransformBlock nodes={nodes} />
    {comps.map(({ c, peers }) => <CompBlock key={c.id + c.type} c={c} peers={peers} node={n} multi={multi} />)}
    {multi && n.comps.length !== comps.length && <div class="help"><Icon name="info" /><span>Components that are only on some of the selected objects aren't shown.</span></div>}
    {live && !multi && <LiveNotes n={n} b={b as LiveBackend} />}
    {native && !playing && mats.length === 1 && <MaterialBlock name={mats[0]} />}
    {!live && !playing && <button class="btn addc" style={{ display: 'flex' }} onClick={(e) => openAdd(e.currentTarget)}>Add Component</button>}
  </div>;
}

function NameField({ n, multi, set }: { n: GNode; multi: boolean; set(v: string): void }) {
  const [t, setT] = useState<string | null>(null), go = (v: string) => { if (v.trim() && v !== n.name) set(v.trim()); setT(null); };
  return <input class="in b" aria-label="Name" value={t ?? (multi && !ed.nodes.every((x) => x.name === n.name) ? '—' : n.name)} onFocus={(e) => { setT(n.name); e.currentTarget.select(); }} onInput={(e) => setT(e.currentTarget.value)} onBlur={(e) => { if (t !== null) go(e.currentTarget.value); }} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setT(null); e.currentTarget.value = n.name; e.currentTarget.blur(); } }} />;
}

/** What the page's own code does with this object, and what is saved outside it. */
function LiveNotes({ n, b }: { n: GNode; b: LiveBackend }) {
  const notes = b.notes(n.id), saved = b.savedList(n.id);
  return <>{notes.map((x) => <div key={x.text} class="help"><Icon name="info" /><span>{x.text} {x.at && <button class="lk" onClick={() => { dock.show('code'); ed.emit('reveal', { ...x.at!, focus: true }); }}>Show the line</button>}</span></div>)}
    {saved.length > 0 && <div class="help"><Icon name="info" /><span>{saved.join(', ')}: kept in the saved-edits block at the top of the page, because no single line of its code decides {saved.length > 1 ? 'them' : 'it'}.</span></div>}</>;
}

/** Background, fog and exposure of a three.js page. */
export function LiveSettings() {
  const b = ed.backend as LiveBackend, c = b.settings();
  if (!c?.props.length) return <div class="dim">This page sets no background or fog.</div>;
  return <>{[...new Set(c.props.map((p) => p.section!))].map((s) => <Fold key={s} id={`live/${s}`} title={s}>{c.props.filter((p) => p.section === s).map((p) => <PropField key={p.name} def={p} value={c.get(p.name)} ov={c.isOverride(p.name)} indent set={(v, merge) => tweak(() => b.setProp([{ node: 'scene', comp: c.id }], p.name, v, { merge, label: `Set ${p.label ?? nicify(p.name)}` }))} />)}</Fold>)}</>;
}

let linkScale = false;
function TransformBlock({ nodes }: { nodes: GNode[] }) {
  const b = ed.backend!, n = nodes[nodes.length - 1], all = nodes.map((x) => (runtime.active ? runtime.transformOf(x.id) : b.transformOf(x.id))), t = all[all.length - 1], [, bump] = useState(0), open = !folded.has('Transform');
  const put = (k: 'position' | 'rotation' | 'scale', v: number[], merge?: string) => {
    if (runtime.active) { runtime.setTransform(nodes.map((x) => x.id), k, v); return; }
    // With several objects selected, only the axis that was typed changes on each.
    tweak(() => b.setTransforms(nodes.map((x, i) => ({ id: x.id, [k]: nodes.length > 1 ? all[i][k].map((o, a) => (v[a] !== t[k][a] ? v[a] : o)) : v })), { merge, label: `Set ${nicify(k)}` }));
  };
  const mixed = (k: 'position' | 'rotation' | 'scale') => [0, 1, 2].map((i) => all.some((x) => Math.abs(x[k][i] - t[k][i]) > 1e-5));
  const reset = (k: 'position' | 'rotation' | 'scale') => () => put(k, k === 'scale' ? [1, 1, 1] : [0, 0, 0]);
  const menu = (k: 'position' | 'rotation' | 'scale') => (): MenuItem[] => [{ label: `Copy ${nicify(k)}`, run: () => { void navigator.clipboard?.writeText(formatValue({ type: 'vector3' }, t[k])); } }, { label: `Paste ${nicify(k)}`, run: async () => { const v = (await navigator.clipboard.readText()).trim().split(/[\s,]+/).map(Number); if (v.length === 3 && v.every(Number.isFinite)) put(k, v); else ed.notify('The clipboard has no "x y z" numbers.', 'warn'); } }, SEP, { label: 'Reset', run: reset(k) }];
  const ov = (k: string) => !runtime.active && n.overrides(k);
  return <div class="comp"><Title id="Transform" icon="transformAxes" label="Transform" menu={() => [{ label: 'Reset', run: () => edit(() => b.setTransforms(nodes.map((x) => ({ id: x.id, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] })), { label: 'Reset Transform' })) }, SEP, { label: 'Move To View', run: () => edit(() => view?.moveToView()) }, { label: 'Align With View', run: () => edit(() => view?.alignWithView()) }]} onFold={() => bump((x) => x + 1)} />
    {open && <div class="cbody">
      <Row label="Position" ov={ov('position')} menu={menu('position')} tip="Relative to the parent"><Vec value={t.position} mixed={mixed('position')} onChange={(v, m) => put('position', v, m)} /></Row>
      <Row label="Rotation" ov={ov('rotation')} menu={menu('rotation')} tip="Degrees, relative to the parent"><Vec value={t.rotation} mixed={mixed('rotation')} onChange={(v, m) => put('rotation', v, m)} /></Row>
      <Row label="Scale" ov={ov('scale')} menu={menu('scale')}><button class={`ib ${linkScale ? 'on' : ''}`} style={{ marginLeft: -22 }} title="Keep proportions" aria-label="Keep proportions" aria-pressed={linkScale} onClick={() => { linkScale = !linkScale; bump((x) => x + 1); }}><Icon name="link" size={12} /></button><Vec value={t.scale} mixed={mixed('scale')} scaleLink={linkScale} onChange={(v, m) => put('scale', v, m)} /></Row>
    </div>}</div>;
}

function Title({ id, icon, label, menu, onFold, check, extra, drag, children }: { id: string; icon: string; label: string; menu?: () => MenuItem[]; onFold(): void; check?: ComponentChildren; extra?: ComponentChildren; drag?: (e: PointerEvent) => void; children?: ComponentChildren }) {
  const flip = () => { if (folded.has(id)) folded.delete(id); else folded.add(id); onFold(); };
  return <div class="ctitle" onPointerDown={(e) => { if (!(e.target as Element).closest('button')) drag?.(e); }} onClick={(e) => { if (!(e.target as Element).closest('button')) flip(); }} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); if (menu) openMenu(menu(), { x: e.clientX, y: e.clientY }); }}>
    <button class="fold" aria-label={`${folded.has(id) ? 'Expand' : 'Collapse'} ${label}`} aria-expanded={!folded.has(id)} onClick={flip}><Icon name={folded.has(id) ? 'right' : 'down'} /></button><Icon name={icon} />{check ?? <span style={{ width: 14 }} />}<span class="nm clip">{label}</span>{extra}{children}
    {menu && <button class="ib" aria-label={`${label} menu`} onClick={(e) => openMenu(menu(), e.currentTarget)}><Icon name="kebab" size={13} /></button>}</div>;
}

function CompBlock({ c, peers, node, multi }: { c: GComp; peers: { node: string; comp: GComp }[]; node: GNode; multi: boolean }) {
  const [, bump] = useState(0), b = ed.backend!, native = ed.native, playing = runtime.active, targets: PropTarget[] = peers.map((p) => ({ node: p.node, comp: p.comp.id })), fold = c.type;
  const put = (p: PropDef) => (v: any, merge?: string) => { if (playing) { runtime.setProp(targets, p.name, formatValue(p, v)); return; } tweak(() => b.setProp(targets, p.name, v, { merge, label: `Set ${p.label ?? nicify(p.name)}` })); };
  const flip = (v: boolean) => { if (playing) runtime.setProp(targets, 'enabled', String(v)); else edit(() => b.setProp(targets, 'enabled', v, { label: v ? 'Enable Component' : 'Disable Component' })); };
  const list = node.comps, i = list.indexOf(c), script = native?.scripts.get(c.type);
  const goCode = () => { const s = script ? { path: script.path, from: script.from, to: script.to } : null; if (s) { dock.show('code'); ed.emit('reveal', { ...s, focus: true }); } };
  const menu = (): MenuItem[] => [
    { label: 'Reset', disabled: !native || playing, run: () => edit(() => native!.resetComponent(targets)) }, SEP,
    { label: 'Remove Component', disabled: !native || playing, run: () => edit(() => native!.removeComponent(targets)) },
    { label: 'Move Up', disabled: !native || multi || i <= 0 || playing, run: () => edit(() => native!.moveComponent(node.id, c.id, -1)) }, { label: 'Move Down', disabled: !native || multi || i >= list.length - 1 || playing, run: () => edit(() => native!.moveComponent(node.id, c.id, 1)) },
    { label: 'Copy Component', disabled: !native, run: () => { ed.clipboard = { kind: 'component', markup: playing ? runtime.componentMarkup(c) : native!.componentMarkup(node.id, c.id) }; } },
    { label: 'Paste Component As New', disabled: !native || ed.clipboard?.kind !== 'component' || playing, run: () => edit(() => native!.pasteComponent(peers.map((p) => p.node), ed.clipboard!.markup)) },
    { label: 'Paste Component Values', disabled: !native || playing || ed.clipboard?.kind !== 'component' || !ed.clipboard.markup.startsWith('<' + c.type), run: () => edit(() => targets.forEach((t) => native!.pasteComponentValues(t, ed.clipboard!.markup))) }, SEP,
    ...(c.isScript ? [{ label: 'Edit Script', disabled: !script, run: goCode }] : []), { label: 'Show in HTML', run: () => { dock.show('code'); ed.showSource(c.id, true); } },
  ];
  const propMenu = (p: PropDef) => (): MenuItem[] => { const ov = c.isOverride(p.name); return [{ label: 'Reset to Default', disabled: !native || playing || !c.isSet(p.name), run: () => edit(() => b.setProp(targets, p.name, null, { label: 'Reset' })) }, ...(ov ? [SEP, { label: `Apply to Prefab "${node.prefab?.name}"`, run: () => edit(() => native!.applyProp(targets[targets.length - 1], p.name)) }, { label: 'Revert', run: () => edit(() => targets.forEach((t) => native!.revertProp(t, p.name))) }] : []), SEP, { label: 'Copy', run: () => { void navigator.clipboard?.writeText(formatValue(p, c.get(p.name))); } }, { label: `Written as ${p.name}="${short(formatValue(p, c.get(p.name)))}"`, disabled: true }]; };
  const shown = c.props.filter((p) => !p.showIf || p.showIf.in.includes(c.get(p.showIf.prop))), sections: { name: string; props: PropDef[] }[] = [];
  for (const p of shown) { const s = p.section ?? '', last = sections[sections.length - 1]; if (last?.name === s) last.props.push(p); else sections.push({ name: s, props: [p] }); }
  const field = (p: PropDef) => <PropField key={p.name} def={p} value={c.get(p.name)} mixed={multi && peers.some((x) => !sameValue(p, x.comp.get(p.name), c.get(p.name)))} ov={!playing && c.isOverride(p.name)} bad={c.error?.(p.name)} set={put(p)} menu={propMenu(p)} indent={!!p.section} />;
  const canEdit = /^(Box|Sphere|Capsule)Collider$|^CharacterController$/.test(c.type) && !multi && !playing && !!native, on = view?.editing?.comp === c.id;
  const ref = useRef<HTMLDivElement>(null), [over, setOver] = useState(false);
  useDrop(ref, { over: (p: Payload) => { const y = p.type === 'component' && p.node === node.id && p.comp !== c.id; setOver(y); return y; }, leave: () => setOver(false), drop: (p) => { if (p.type !== 'component') return; edit(() => ed.project.group('Move Component', () => { const at = () => native!.byId.get(node.id)!.comps; for (let k = 0; k < 40; k++) { const a = at().findIndex((x) => x.id === p.comp), z = at().findIndex((x) => x.id === c.id); if (a === z - 1 || a < 0) break; native!.moveComponent(node.id, p.comp, a < z ? 1 : -1); if (at().findIndex((x) => x.id === p.comp) === a) break; } })); } });
  return <div class="comp" ref={ref}><div class={over ? 'ctitle dragline' : ''} style={over ? { height: 0, border: 0, padding: 0 } : undefined} />
    <Title id={fold} icon={c.icon} label={c.label} menu={menu} onFold={() => bump((x) => x + 1)} check={c.hasEnabled ? <Check value={c.enabled} mixed={multi && peers.some((p) => p.comp.enabled !== c.enabled)} label={`${c.label} enabled`} onChange={flip} /> : undefined}
      drag={native && !multi && !playing ? (e) => beginDrag(e, { type: 'component', node: node.id, comp: c.id }, c.label, c.icon) : undefined}
      extra={c.def ? <button class="ib" title={c.def.description} aria-label={`About ${c.label}`} onClick={(e) => openPopup(() => <About type={c.type} />, e.currentTarget, { w: 340, title: nicify(c.type) })}><Icon name="help" size={13} /></button> : undefined} />
    {!folded.has(fold) && <div class="cbody">
      {c.missing && !playing && <div class="help" style={{ margin: '2px 0 6px' }}><Icon name="warn" /><span>There's no script called {c.type} in the page. Add <b>register(class {c.type} extends Behaviour {'{ ... }'})</b> or remove this component.</span></div>}
      {c.isScript && !c.missing && <Row label="Script"><button class="obj" onClick={goCode} title="Open the code"><Icon name="script" size={14} /><span class="nm clip" style={{ textAlign: 'left' }}>{c.type}</span></button></Row>}
      {canEdit && <Row label="Edit Collider"><button class={`btn ${on ? 'on' : ''}`} aria-pressed={on} style={{ width: 32, padding: 0 }} aria-label="Edit Collider" title="Drag the green dots in the Scene view" onClick={() => { view!.editing = on ? null : { node: node.id, comp: c.id }; view!.dirty = true; bump((x) => x + 1); }}><Icon name="boxcollider" /></button></Row>}
      {c.note && <div class="dim" style={{ padding: '1px 0 3px' }}>{c.note}</div>}
      {sections.map((s) => (s.name ? <Fold key={s.name} id={`${c.type}/${s.name}`} title={s.name}>{s.props.map(field)}</Fold> : s.props.map((p) => <>{(p as any).header && <div class="hdr">{(p as any).header}</div>}{(p as any).space && <div style={{ height: 8 }} />}{field(p)}</>)))}
      {c.type === 'Rigidbody' && <Fold id="Rigidbody/Info" title="Info"><Row label="Speed" indent><span class="dim">{playing ? `${(runtime.info(node.id)?.speed ?? 0).toFixed(2)} m/s` : 'Shown while playing'}</span></Row></Fold>}
      {!shown.length && !c.missing && !c.note && <div class="dim" style={{ padding: '2px 0' }}>{c.isScript ? 'No fields to set.' : 'Nothing to set.'}</div>}
    </div>}</div>;
}

function About({ type }: { type: string }) {
  const d = componentDef(type)!;
  return <div style={{ padding: 10, overflow: 'auto', maxHeight: 420 }}><p style={{ margin: '0 0 8px' }}>{d.description}</p>{d.props.map((p) => <div key={p.name} style={{ margin: '0 0 6px' }}><b>{p.label ?? nicify(p.name)}</b> <span class="dim">{p.name}</span><div style={{ color: 'var(--window-text)' }}>{p.tooltip}</div></div>)}</div>;
}

// ---------------------------------------------------------------- Add Component

export function openAdd(at: Element): void { openPopup((close) => <AddList close={close} ids={ed.ids} />, at, { w: 234, h: 320 }); }
function AddList({ close, ids }: { close(): void; ids: string[] }) {
  const [q, setQ] = useState(''), [cat, setCat] = useState<string | null>(null), [hot, setHot] = useState(0), box = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  type It = { label: string; icon?: string; run(): void; sub?: boolean };
  const own = [...(ed.native?.scripts.keys() ?? [])], add = (t: string) => { close(); addComponent(t, ids); };
  const scripts: It[] = own.map((s) => ({ label: nicify(s), icon: 'script', run: () => add(s) })), fresh: It[] = Object.entries(SCRIPTS).filter(([k]) => !own.includes(k)).map(([k, s]) => ({ label: k === 'Empty' ? 'New Script...' : s.label, icon: k === 'Empty' ? 'plus' : 'script', run: () => { close(); void newScript(k, ids); } }));
  const all: It[] = [...COMPONENTS.map((c): It => ({ label: nicify(c.type), icon: c.icon, run: () => add(c.type) })), ...scripts, ...fresh];
  const cats = [...new Set(COMPONENTS.map((c) => c.category))].sort();
  const list: It[] = q ? all.filter((x) => x.label.toLowerCase().replace(/ /g, '').includes(q.toLowerCase().replace(/ /g, ''))) : cat === null ? [...cats, 'Scripts'].map((c) => ({ label: c, sub: true, run: () => { setCat(c); setHot(0); } })) : cat === 'Scripts' ? [...scripts, ...fresh] : COMPONENTS.filter((c) => c.category === cat).map((c) => ({ label: nicify(c.type), icon: c.icon, run: () => add(c.type) }));
  useEffect(() => { input.current!.focus(); }, [cat]);
  useEffect(() => { box.current?.querySelector('.hot')?.scrollIntoView({ block: 'nearest' }); }, [hot]);
  return <><div class="tbar"><label class="search"><Icon name="search" size={12} /><input ref={input} aria-label="Search components" placeholder="Search" value={q} onInput={(e) => { setQ(e.currentTarget.value); setHot(0); }} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'ArrowDown') { e.preventDefault(); setHot((h) => Math.min(list.length - 1, h + 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setHot((h) => Math.max(0, h - 1)); } else if (e.key === 'Enter' || (e.key === 'ArrowRight' && list[hot]?.sub)) list[hot]?.run(); else if (e.key === 'ArrowLeft' && cat !== null && !q) { setCat(null); setHot(0); } else if (e.key === 'Escape') { if (q) setQ(''); else close(); } }} /></label></div>
    <div class="phead">{cat !== null && !q && <button class="bk" aria-label="Back" onClick={() => { setCat(null); setHot(0); }}><Icon name="chevron" size={12} class="flip" /></button>}{q ? 'Search' : cat ?? 'Component'}</div>
    <div class="plist" ref={box} role="listbox">{list.map((x, i) => <button key={x.label + i} class={`pi ${i === hot ? 'hot' : ''}`} role="option" aria-selected={i === hot} onPointerEnter={() => setHot(i)} onClick={x.run}>{x.icon && <Icon name={x.icon} size={14} />}<span class="clip">{x.label}</span>{x.sub && <span class="ar"><Icon name="chevron" size={11} /></span>}</button>)}{!list.length && <div class="empty">Nothing matches.</div>}</div></>;
}

// ---------------------------------------------------------------- assets

function assetFields(a: AssetRef, list: AssetRef[]): ComponentChildren {
  const n = ed.native!, def = ASSETS.find((x) => x.kind === a.kind)!, get = (p: string) => n.assetGet(a, p), shown = def.props.filter((p) => !p.showIf || p.showIf.in.includes(get(p.showIf.prop)));
  const sections: { name: string; props: PropDef[] }[] = [];
  for (const p of shown) { const s = p.section ?? '', last = sections[sections.length - 1]; if (last?.name === s) last.props.push(p); else sections.push({ name: s, props: [p] }); }
  const field = (p: PropDef) => <PropField key={p.name} def={p} value={get(p.name)} indent={!!p.section} mixed={list.some((x) => !sameValue(p, n.assetGet(x, p.name), get(p.name)))}
    set={(v, m) => edit(() => ed.project.group(`Set ${nicify(p.name)}`, () => list.forEach((x) => n.setAsset(x, p.name, v)), m ?? null))} menu={() => [{ label: 'Reset to Default', run: () => edit(() => list.forEach((x) => n.setAsset(x, p.name, null))) }, SEP, { label: `Written as ${p.name}="${short(formatValue(p, get(p.name)))}"`, disabled: true }]} />;
  return sections.map((s) => (s.name ? <Fold key={s.name} id={`${a.kind}/${s.name}`} title={s.name}>{s.props.map(field)}</Fold> : s.props.map(field)));
}

/** The material of the selected object, at the bottom of the Inspector as in Unity. */
function MaterialBlock({ name }: { name: string }) {
  const n = ed.native!, [, bump] = useState(0), id = 'mat', ref: AssetRef = { kind: 'material', name }, has = !!n.assetEl(ref);
  if (!name || !has) return <div class="comp"><div class="head" style={{ gridTemplateColumns: '34px 1fr', borderTop: '1px solid var(--titlebar-line)' }}><div class="big"><Icon name="material" size={24} /></div><div><div class="l1"><b class="clip">{name ? `${name} (Missing)` : 'Default-Material'}</b></div><div class="l2"><button class="btn" onClick={() => edit(() => ed.project.group('Create Material', () => { const nm = name && !has ? name : n.uniqueAssetName('material', `${ed.active!.name} Material`); n.addAsset(`<material name="${nm.replace(/"/g, '&quot;')}" color="#CCCCCC"/>`); for (const x of ed.nodes) for (const c of x.comps) if (c.type === 'MeshRenderer') n.setProp([{ node: x.id, comp: c.id }], 'material', nm); }))}>{name ? 'Create it' : 'Give it its own material'}</button></div></div></div></div>;
  const open = !folded.has(id);
  return <div class="comp"><div class="head" style={{ gridTemplateColumns: '40px 1fr', borderTop: '1px solid var(--titlebar-line)' }} onContextMenu={(e) => { e.preventDefault(); openMenu([{ label: 'Select Material', run: () => ed.setSelection({ kind: 'asset', list: [ref] }) }, { label: 'Show in HTML', run: () => { dock.show('code'); const el = n.assetEl(ref)!; ed.emit('reveal', { path: ed.project.main, from: el.start, to: el.end, focus: true }); } }], { x: e.clientX, y: e.clientY }); }}>
    <button class="row" style={{ gap: 1 }} aria-expanded={open} aria-label="Material" onClick={() => { if (open) folded.add(id); else folded.delete(id); bump((x) => x + 1); }}><Icon name={open ? 'down' : 'right'} size={11} /><Thumb kind="material" name={name} size={26} icon="material" /></button>
    <div><div class="l1"><b class="clip">{name} (Material)</b></div><div class="l2"><span class="f" style={{ margin: 0 }}><span>Shader</span><Select label="Shader" value={n.assetGet(ref, 'shader')} options={assetDef('material')!.props[0].options!} onChange={(v) => edit(() => n.setAsset(ref, 'shader', v))} /></span></div></div></div>
    {open && <div class="cbody">{skipShader(assetFields(ref, [ref]))}</div>}</div>;
}
const skipShader = (x: any) => (Array.isArray(x) ? x.map((y: any) => (Array.isArray(y) ? y.filter((z: any) => z?.props?.def?.name !== 'shader') : y)) : x);

function AssetInspector({ list }: { list: AssetRef[] }) {
  const n = ed.native, a = list[0], def = ASSETS.find((x) => x.kind === a.kind)!, el = n?.assetEl(a), [name, setName] = useState<string | null>(null);
  if (!n || !el) return <div class="empty">That asset is gone.</div>;
  const rename = (v: string) => { setName(null); if (v.trim() && v !== a.name) edit(() => { if (n.assetEl({ kind: a.kind, name: v.trim() })) { ed.notify(`There is already a ${kindLabel(a.kind).toLowerCase()} called "${v.trim()}".`, 'warn'); return; } n.renameAsset(a, v.trim()); ed.setSelection({ kind: 'asset', list: [{ kind: a.kind, name: v.trim() }] }); }); };
  const users = n.usersOf(a), mixedKinds = list.some((x) => x.kind !== a.kind);
  return <><div class="insp">
    <div class="head" style={{ gridTemplateColumns: '40px 1fr' }}><div class="big"><Thumb kind={a.kind} name={a.name} size={30} icon={def.icon} /></div><div><div class="l1">{list.length > 1 ? <b>{list.length} assets</b> : <input class="in b" aria-label="Asset name" value={name ?? a.name} onFocus={() => setName(a.name)} onInput={(e) => setName(e.currentTarget.value)} onBlur={(e) => rename(e.currentTarget.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); }} />}</div><div class="l2 dim">{kindLabel(a.kind)}</div></div></div>
    <div class="cbody" style={{ paddingTop: 8 }}>
      {mixedKinds ? <div class="dim">Different kinds of asset are selected.</div> : <>{assetFields(a, list)}{a.kind === 'prefab' && <PrefabInfo name={a.name} />}{a.kind === 'animation' && <><Row label="Curves"><span class="dim">{el.children.length}</span></Row><button class="btn" onClick={() => dock.show('animation')}>Open in Animation Window</button></>}{a.kind === 'audio' && <AudioTest a={a} />}</>}
      {!mixedKinds && <Row label="Used by"><button class="btn" disabled={!users.length} onClick={() => ed.select(users)}>{users.length ? `${users.length} object${users.length > 1 ? 's' : ''}` : 'Nothing'}</button></Row>}
    </div></div>
    {!mixedKinds && ['material', 'prefab', 'texture'].includes(a.kind) && <Preview a={a} />}</>;
}
function PrefabInfo({ name }: { name: string }) { const n = ed.native!; return <><div class="row" style={{ gap: 6, margin: '2px 0 6px' }}><button class="btn" onClick={() => n.open({ stage: name })}>Open Prefab</button><button class="btn" onClick={() => edit(() => { const p = view?.pivot.toArray().map((x) => Math.round(x * 100) / 100).join(' '); ed.select(n.create(`<object prefab="${name.replace(/"/g, '&quot;')}" name="${n.uniqueName(name, null).replace(/"/g, '&quot;')}" position="${p ?? '0 0 0'}"/>`)); })}>Place in Scene</button></div></>; }
function AudioTest({ a }: { a: AssetRef }) {
  const play = async () => { const { synthesize } = await import('../../../runtime/audio.ts'), d = ed.native!.world.assets.audio(a.name)!, c = new AudioContext(), s = c.createBufferSource(); try { if (d.src) s.buffer = await c.decodeAudioData(await (await fetch(ed.project.resolve(d.src))).arrayBuffer()); else { const x = synthesize(d, c.sampleRate); s.buffer = c.createBuffer(1, x.length, c.sampleRate); s.buffer.copyToChannel(x as any, 0); } s.connect(c.destination); s.onended = () => c.close(); s.start(); } catch { ed.notify("Couldn't play that sound.", 'error'); } };
  return <Row label="Listen"><button class="btn" onClick={play}><Icon name="play" size={12} />Play</button></Row>;
}

function Preview({ a }: { a: AssetRef }) {
  const ref = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null), [ang, setAng] = useState({ y: -0.5, p: 0.3 }), [shape, setShape] = useState(0), [w, setW] = useState(240), n = ed.native!;
  useEffect(() => { const o = new ResizeObserver(() => setW(box.current!.clientWidth)); o.observe(box.current!); return () => o.disconnect(); }, []);
  const h = 190;
  useLayoutEffect(() => {
    const c = ref.current;
    if (!c) return;
    const d = Math.min(2, devicePixelRatio || 1);
    c.width = Math.max(1, Math.round(w * d)); c.height = Math.round(h * d);
    if (a.kind === 'material') renderMaterial(n.world.assets.material(a.name), c, ang.y, ang.p, PREVIEW_SHAPES[shape]);
    else if (a.kind === 'prefab') { const o = prefabObject(n, a.name), p = o?.parent; if (o) { renderObject(o, c, ang.y, ang.p); p?.add(o); } }
  });
  return <><div class="pvhead"><span class="grow">Preview</span>{a.kind === 'material' && <button class="ib" title="Change the preview shape" aria-label="Preview shape" onClick={() => setShape((s) => (s + 1) % PREVIEW_SHAPES.length)}><Icon name="spherecollider" size={13} /></button>}</div>
    <div class="pvw" ref={box} style={{ height: h, touchAction: 'none' }} onPointerDown={(e) => { const el = e.currentTarget; el.setPointerCapture(e.pointerId); let x = e.clientX, y = e.clientY; const mv = (v: PointerEvent) => { const dx = v.clientX - x, dy = v.clientY - y; x = v.clientX; y = v.clientY; setAng((q) => ({ y: q.y - dx * 0.012, p: Math.max(-1.5, Math.min(1.5, q.p + dy * 0.012)) })); }, up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); }; el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); }}>
      {a.kind === 'texture' ? <Thumb kind="texture" name={a.name} size={h} icon="texture" /> : <canvas ref={ref} style={{ width: w, height: h }} />}</div></>;
}

// ---------------------------------------------------------------- scripts, files, the scene itself

function ScriptInspector({ name }: { name: string }) {
  const s = ed.native?.scripts.get(name);
  if (!s) return <div class="empty">That script is gone.</div>;
  const code = ed.project.text(s.path).slice(s.from, s.to);
  return <div class="insp"><div class="head"><div class="big"><Icon name="script" size={24} /></div><div><div class="l1"><b class="grow clip">{name}</b><button class="btn" onClick={() => { dock.show('code'); ed.emit('reveal', { path: s.path, from: s.from, to: s.to, focus: true }); }}>Open</button></div><div class="l2 dim">Script in {s.path}</div></div></div>
    <div class="cbody" style={{ paddingTop: 8 }}>{s.summary && <p style={{ margin: '0 0 8px' }}>{s.summary}</p>}{s.fields.map((f) => <Row key={f.name} label={nicify(f.name)} tip={f.tooltip}><span class="dim clip">{f.type}{formatValue(f, f.default) ? ` = ${formatValue(f, f.default)}` : ''}</span></Row>)}<code class="code" style={{ marginTop: 8, maxHeight: 420 }}>{code}</code></div></div>;
}
function FileInspector({ path }: { path: string }) {
  const f = ed.project.files.get(path);
  if (!f) return <div class="empty">That file is gone.</div>;
  const size = f.bytes?.length ?? new Blob([f.text ?? '']).size;
  return <div class="insp"><div class="head"><div class="big"><Icon name="file" size={24} /></div><div><div class="l1"><b class="clip grow">{path}</b>{f.text !== null && <button class="btn" onClick={() => { dock.show('code'); ed.emit('reveal', { path, from: 0, focus: true }); }}>Open</button>}</div><div class="l2 dim">{size < 1024 ? `${size} bytes` : size < 1048576 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1048576).toFixed(1)} MB`}</div></div></div>
    {f.mime.startsWith('image/') && <div class="pvw" style={{ padding: 10 }}><img src={ed.project.resolve(path)} alt={path} style={{ maxHeight: 320 }} /></div>}{f.mime.startsWith('audio/') && <div style={{ padding: 10 }}><audio controls src={ed.project.resolve(path)} style={{ width: '100%' }} /></div>}{f.text !== null && <div class="cbody"><code class="code" style={{ maxHeight: 480 }}>{f.text.slice(0, 6000)}</code></div>}</div>;
}

export function SettingsFields({ only }: { only?: string[] }) {
  const n = ed.native!, list = SETTINGS.filter((p) => (!only || only.includes(p.section!)) && (!p.showIf || p.showIf.in.includes(n.setting(p.showIf.prop)))), names = [...new Set(list.map((p) => p.section!))];
  return <>{names.map((s) => <Fold key={s} id={`settings/${s}`} title={s}>{list.filter((p) => p.section === s).map((p) => <PropField key={p.name} def={p} value={n.setting(p.name)} indent set={(v, m) => edit(() => n.setSetting(p.name, v, m))} menu={() => [{ label: 'Reset to Default', disabled: !n.settingIsSet(p.name), run: () => edit(() => n.setSetting(p.name, null)) }, SEP, { label: `Written as ${p.name}="${short(formatValue(p, n.setting(p.name)))}"`, disabled: true }]} />)}</Fold>)}</>;
}

function SceneInspector() {
  const n = ed.native, b = ed.backend!, title = pageTitle();
  return <div class="insp"><div class="head"><div class="big"><Icon name="sceneAsset" size={24} /></div><div><div class="l1"><b class="clip">{b.sceneName}</b></div><div class="l2 dim">{n ? `Scene in ${ed.project.main}` : 'three.js page'}</div></div></div>
    <div class="cbody" style={{ paddingTop: 8 }}>
      <Row label="Page Title"><Text label="Page Title" value={title.text} onChange={(v, m) => { if (title.set) edit(() => title.set!(v, m)); }} /></Row>
      {n && <><Row label="Scene Name"><Text label="Scene Name" value={n.sceneName} onChange={(v) => edit(() => n.renameScene(n.active, v))} /></Row><Row label="Contents"><span class="dim">{b.byId.size} objects, {n.assets().length} assets, {n.scripts.size} scripts</span></Row><SettingsFields /></>}
      {!n && <Row label="Contents"><span class="dim">{b.byId.size} objects</span></Row>}
      {!n && <LiveSettings />}
      {!n && <p class="dim" style={{ lineHeight: '17px' }}>This page builds its scene in JavaScript. The editor changes the numbers in that code where it can. Edits no single line decides are saved in a small block at the top of the page.</p>}
      <div class="row" style={{ gap: 6, marginTop: 8 }}><button class="btn" onClick={() => dock.show('code')}>Open HTML</button>{ed.nodes.length > 0 && <button class="btn" onClick={copyForClaude}>Copy for Claude Code</button>}</div>
    </div></div>;
}
function pageTitle(): { text: string; set?: (v: string, m?: string) => void } {
  const p = ed.project, m = /<title[^>]*>([^<]*)<\/title>/i.exec(p.mainText);
  if (!m) return { text: '', set: (v) => { const h = /<head[^>]*>/i.exec(p.mainText); if (h) { const at = h.index + h[0].length; p.edit(p.main, [{ from: at, to: at, insert: `\n<title>${v.replace(/</g, '&lt;')}</title>` }], { label: 'Set Title' }); } } };
  const from = m.index + m[0].indexOf('>') + 1;
  return { text: m[1].replace(/&lt;/g, '<').replace(/&amp;/g, '&'), set: (v, k) => p.edit(p.main, [{ from, to: from + m[1].length, insert: v.replace(/&/g, '&amp;').replace(/</g, '&lt;') }], { label: 'Set Title', merge: k }) };
}
export { AssetField, closed, mergeKey };
