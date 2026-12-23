import type * as THREE from 'three';
import type { ComponentDef } from '../../shared/schema.ts';
import type { PropDef } from '../../shared/values.ts';

/** One attribute-bearing block in the Inspector: a component, or the object's material. */
export interface GComp {
  id: string;
  type: string;
  label: string;
  icon: string;
  props: PropDef[];
  def: ComponentDef | null;
  enabled: boolean;
  hasEnabled: boolean;
  isScript: boolean;
  /** The script class is missing from the project. */
  missing?: boolean;
  /** Current value, already parsed. */
  get(prop: string): any;
  /** Written out in the file, rather than left at its default. */
  isSet(prop: string): boolean;
  /** Overrides a prefab. */
  isOverride(prop: string): boolean;
  error?(prop: string): string | undefined;
  /** A short fact shown above the fields. */
  note?: string;
}

export interface GNode {
  id: string;
  name: string;
  active: boolean;
  activeInHierarchy: boolean;
  isStatic: boolean;
  tag: string;
  layer: string;
  parent: GNode | null;
  children: GNode[];
  comps: GComp[];
  icon: string;
  /** Set for objects that come from a prefab (or, in three.js pages, from a function that makes many). */
  prefab: { name: string; isRoot: boolean; root: string; missing?: boolean; added?: boolean } | null;
  overrides(attr: string): boolean;
}

export interface TransformEdit { id: string; position?: number[]; rotation?: number[]; scale?: number[] }
export interface PropTarget { node: string; comp: string }

export interface Caps { create: boolean; components: boolean; prefabs: boolean; reparent: boolean; assets: boolean; environment: boolean }

/** What the windows need from an open scene, whether it is engine markup or a plain three.js page. */
export interface Backend {
  readonly kind: 'native' | 'live';
  readonly caps: Caps;
  roots: GNode[];
  readonly byId: Map<string, GNode>;
  readonly scene: THREE.Scene;
  sceneName: string;
  /** Why the scene can't be edited right now, or null. */
  blocked: string | null;
  /** Why an edit has to wait a moment, or null. */
  readonly busy?: string | null;
  object3D(id: string): THREE.Object3D | null;
  /** Node that owns a three.js object under the mouse. */
  nodeOf(o: THREE.Object3D): string | null;
  /** [position, rotation in degrees, scale] as they are written in the file. */
  transformOf(id: string): { position: number[]; rotation: number[]; scale: number[] };
  setTransforms(list: TransformEdit[], o?: { merge?: string; label?: string }): void;
  setNode(ids: string[], attrs: Record<string, string | null>, label?: string): void;
  setProp(targets: PropTarget[], prop: string, value: any, o?: { merge?: string; label?: string }): void;
  /** Range in the main file that defines a node or component. */
  sourceOf(id: string): { from: number; to: number; path: string } | null;
  nodeAt(path: string, offset: number): { node: string; comp?: string } | null;
  remove(ids: string[]): void;
  duplicate(ids: string[]): string[];
}
