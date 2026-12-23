// Turns parsed scene markup into the tree that is actually instantiated: prefab instances are
// expanded and their overrides merged in. The runtime and the editor both build from this, so
// what the editor shows is what the page runs.

import { getAttr, type MNode } from './markup.ts';
import { ASSETS, isComponentTag } from './schema.ts';

export interface RComp {
  id: string;
  type: string;
  attrs: Map<string, string>;
  /** Element in the scene that holds this component's (overriding) attributes, if any. */
  src: MNode | null;
  /** The prefab element it comes from, when it is part of an instance. */
  base: MNode | null;
}

export interface RNode {
  id: string;
  attrs: Map<string, string>;
  comps: RComp[];
  children: RNode[];
  parent: RNode | null;
  src: MNode | null;
  base: MNode | null;
  /** Set on the root of a prefab instance. */
  prefab: string | null;
  /** The instance this node belongs to, or null for ordinary objects. */
  instance: RNode | null;
  /** True when `prefab` names something that doesn't exist. */
  missing?: boolean;
}

export interface SceneDoc {
  scene: MNode | null;
  settings: MNode | null;
  assets: MNode[];
  objects: MNode[];
}

const ASSET_TAGS = new Set(ASSETS.map((a) => a.tag));

/** Finds the parts of a scene. Assets may sit directly in <scene> or inside <assets>. */
export function readScene(roots: MNode[]): SceneDoc {
  const scene = roots.find((r) => r.tag === 'scene') ?? null;
  const doc: SceneDoc = { scene, settings: null, assets: [], objects: [] };
  const visit = (list: MNode[]) => {
    for (const n of list) {
      if (n.tag === 'object') doc.objects.push(n);
      else if (n.tag === 'settings') doc.settings ??= n;
      else if (n.tag === 'assets') visit(n.children);
      else if (ASSET_TAGS.has(n.tag)) doc.assets.push(n);
    }
  };
  visit(scene ? scene.children : roots);
  return doc;
}

export type PrefabLookup = (name: string) => MNode | null;
export type IdOf = (n: MNode) => string;

const attrMap = (n: MNode | null) => new Map((n?.attrs ?? []).map((a) => [a.name, a.hasValue ? a.value : 'true']));

/** Prefab element → its root <object>. */
export const prefabRoot = (p: MNode | null): MNode | null => p?.children.find((c) => c.tag === 'object') ?? null;

export function resolveObject(el: MNode, prefabs: PrefabLookup, idOf: IdOf, parent: RNode | null = null, depth = 0): RNode {
  const prefabName = getAttr(el, 'prefab') ?? null;
  const node: RNode = {
    id: idOf(el), attrs: attrMap(el), comps: [], children: [], parent, src: el, base: null,
    prefab: prefabName, instance: null,
  };
  if (prefabName) {
    const root = depth < 12 ? prefabRoot(prefabs(prefabName)) : null;
    if (root) {
      expand(node, root, el, prefabs, idOf, node, depth + 1);
      return node;
    }
    node.missing = true;
  }
  addOwn(node, el.children, prefabs, idOf, depth);
  return node;
}

function addOwn(node: RNode, children: MNode[], prefabs: PrefabLookup, idOf: IdOf, depth: number): void {
  for (const c of children) {
    if (isComponentTag(c.tag)) node.comps.push({ id: idOf(c), type: c.tag, attrs: attrMap(c), src: c, base: null });
    else if (c.tag === 'object') node.children.push(resolveObject(c, prefabs, idOf, node, depth));
  }
}

/** Fills `node` from prefab element `base`, with overrides taken from `over` (or none). */
function expand(node: RNode, base: MNode, over: MNode | null, prefabs: PrefabLookup, idOf: IdOf, instance: RNode, depth: number): void {
  node.base = base;
  node.instance = instance;
  // A prefab can itself be built on another prefab (a variant).
  const nested = getAttr(base, 'prefab');
  if (nested && depth < 12) {
    const inner = prefabRoot(prefabs(nested));
    if (inner) {
      const variant = mergeElements(inner, base);
      base = variant;
    }
  }
  const own = attrMap(over);
  const merged = attrMap(base);
  if (node === instance) {
    // Placement belongs to the instance. The prefab's own position doesn't carry over.
    merged.delete('position');
    merged.delete('id');
  }
  merged.delete('prefab');
  for (const [k, v] of own) merged.set(k, v);
  node.attrs = merged;

  const overComps = (over?.children ?? []).filter((c) => isComponentTag(c.tag));
  const overObjs = (over?.children ?? []).filter((c) => c.tag === 'object');
  const used = new Set<MNode>();
  const seenTypes = new Map<string, number>();
  const seenNames = new Map<string, number>();

  for (const c of base.children) {
    if (isComponentTag(c.tag)) {
      const nth = seenTypes.get(c.tag) ?? 0;
      seenTypes.set(c.tag, nth + 1);
      const o = overComps.filter((x) => x.tag === c.tag)[nth] ?? null;
      if (o) used.add(o);
      const attrs = attrMap(c);
      if (o) for (const [k, v] of attrMap(o)) attrs.set(k, v);
      if (attrs.get('removed') === 'true') continue;
      node.comps.push({ id: `${node.id}/${c.tag}${nth || ''}`, type: c.tag, attrs, src: o, base: c });
    } else if (c.tag === 'object') {
      const name = getAttr(c, 'name') ?? '';
      const nth = seenNames.get(name) ?? 0;
      seenNames.set(name, nth + 1);
      const o = overObjs.filter((x) => !getAttr(x, 'prefab') && (getAttr(x, 'name') ?? '') === name)[nth] ?? null;
      if (o) used.add(o);
      if (o && getAttr(o, 'removed') === 'true') continue;
      const child: RNode = { id: `${node.id}/${name}${nth ? '#' + nth : ''}`, attrs: new Map(), comps: [], children: [], parent: node, src: o, base: c, prefab: null, instance };
      expand(child, c, o, prefabs, idOf, instance, depth + 1);
      node.children.push(child);
    }
  }
  // Anything left over was added on top of the prefab.
  for (const c of over?.children ?? []) {
    if (used.has(c)) continue;
    if (isComponentTag(c.tag)) node.comps.push({ id: idOf(c), type: c.tag, attrs: attrMap(c), src: c, base: null });
    else if (c.tag === 'object') node.children.push(resolveObject(c, prefabs, idOf, node, depth));
  }
}

/** Layers a variant's element over the prefab element it is based on. */
function mergeElements(base: MNode, over: MNode): MNode {
  const attrs = [...base.attrs];
  for (const a of over.attrs) {
    if (a.name === 'prefab') continue;
    const i = attrs.findIndex((x) => x.name === a.name);
    if (i >= 0) attrs[i] = a; else attrs.push(a);
  }
  const out: MNode = { ...base, attrs, children: [] };
  const used = new Set<MNode>();
  const counts = new Map<string, number>();
  const key = (n: MNode) => (n.tag === 'object' ? 'object:' + (getAttr(n, 'name') ?? '') : n.tag);
  for (const c of base.children) {
    const k = key(c), nth = counts.get(k) ?? 0;
    counts.set(k, nth + 1);
    const o = over.children.filter((x) => key(x) === k)[nth];
    if (o) { used.add(o); out.children.push(mergeElements(c, o)); } else out.children.push(c);
  }
  for (const c of over.children) if (!used.has(c)) out.children.push(c);
  return out;
}

export function walkNodes(nodes: RNode[], fn: (n: RNode) => void): void {
  for (const n of nodes) { fn(n); walkNodes(n.children, fn); }
}

/** "Player/Hat" from the top of the tree. */
export function nodePath(n: RNode): string {
  const parts: string[] = [];
  for (let x: RNode | null = n; x; x = x.parent) parts.unshift(x.attrs.get('name') ?? 'GameObject');
  return parts.join('/');
}

/** Resolves an object reference: "#id", "Name" or "Parent/Child". */
export function findNode(roots: RNode[], ref: string): RNode | null {
  if (!ref) return null;
  let found: RNode | null = null;
  if (ref.startsWith('#')) {
    walkNodes(roots, (n) => { if (!found && n.attrs.get('id') === ref.slice(1)) found = n; });
    return found;
  }
  const parts = ref.split('/').filter(Boolean);
  const nameOf = (n: RNode) => n.attrs.get('name') ?? 'GameObject';
  walkNodes(roots, (n) => {
    if (found || nameOf(n) !== parts[0]) return;
    let cur: RNode | undefined = n;
    for (let i = 1; i < parts.length && cur; i++) cur = cur.children.find((c) => nameOf(c) === parts[i]);
    if (cur) found = cur;
  });
  return found;
}
