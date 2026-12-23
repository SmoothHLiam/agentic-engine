// Added to three.js pages that carry edits the source code couldn't hold. It waits for the first
// frame, finds each edited object, and applies the saved values before anything is drawn.
import { applyValue, assignKeys, cloneFor, keyOf, onThree, setDocKey, startOf, type EditDoc } from './keys.ts';

const el = document.getElementById('ae-edits');
if (el) {
  let doc: EditDoc = {};
  try { doc = JSON.parse(el.textContent || '{}'); } catch (e) { console.warn('Saved edits could not be read:', e); }
  const todo = new Map(Object.entries(doc.objects ?? {})), adds = [...(doc.added ?? [])], all: any[] = [], found = new Map<string, any>(), used = new Set<any>(), until = performance.now() + 30000;
  const near = (o: any, at?: number[]) => { const p = startOf(o) ?? [0, 0, 0]; return !at || Math.abs(p[0] - at[0]) + Math.abs(p[1] - at[1]) + Math.abs(p[2] - at[2]) < 0.01; };
  const apply = (o: any, v: Record<string, any>, k: string, scene: any) => { for (const p in v) { if (p === 'at') continue; if (p === 'name') o.name = v[p]; else try { applyValue(o, p, v[p], true, scene); } catch (e) { console.warn(`Saved edit ${k} ${p}:`, e); } } };
  const run = (renderer: any, scene: any, camera: any) => {
    if ((!todo.size && !adds.length) || performance.now() > until) return;
    const take = (list: any[]) => { for (const o of list) { all.push(o); found.set(keyOf(o)!, o); } };
    take(assignKeys(scene, camera));
    if (todo.has('renderer')) { apply(renderer, todo.get('renderer')!, 'renderer', scene); todo.delete('renderer'); }
    // The object at the same place in the scene that starts where it used to. Failing that, one of the
    // same kind that starts there: the code may have gained or lost objects since the edit was made.
    const settle = () => { for (const [k, v] of [...todo]) { const at = v.at, same = found.get(k), type = k.split(':')[1]; const o = same && near(same, at) ? same : (at && all.find((x) => x.type === type && !used.has(x) && keyOf(x) !== k && !todo.has(keyOf(x)!) && near(x, at))) || same; if (!o) continue; todo.delete(k); used.add(o); if (keyOf(o) !== k) setDocKey(o, k); apply(o, v, k, scene); } };
    settle();
    for (const a of [...adds]) { const o = found.get(a.of); if (!o) continue; adds.splice(adds.indexOf(a), 1); const c = cloneFor(a, o); all.push(c); found.set(a.id, c); }
    take(assignKeys(scene, camera));
    settle();
  };
  onThree({ renderer: (r) => { const f = r.render; r.render = function (s: any, c: any) { if (s?.isScene) run(r, s, c); return f.apply(this, arguments); }; } });
}
