// Added to exported three.js pages that carry edits the source code couldn't hold. It waits for the
// first frame, finds each edited object, and applies the saved values before anything is drawn.
import { applyValue, assignKeys, cloneFor, keyOf, onThree, type EditDoc } from './keys.ts';

const el = document.getElementById('ae-edits');
if (el) {
  let doc: EditDoc = {};
  try { doc = JSON.parse(el.textContent || '{}'); } catch (e) { console.warn('Saved edits could not be read:', e); }
  const todo = new Map(Object.entries(doc.objects ?? {})), adds = [...(doc.added ?? [])], found = new Map<string, any>(), until = performance.now() + 30000;
  const run = (scene: any, camera: any) => {
    if ((!todo.size && !adds.length) || performance.now() > until) return;
    for (const o of assignKeys(scene, camera)) found.set(keyOf(o)!, o);
    for (const [k, v] of [...todo]) { const o = found.get(k); if (!o) continue; todo.delete(k); for (const p in v) { if (p === 'name') o.name = v[p]; else try { applyValue(o, p, v[p]); } catch (e) { console.warn(`Saved edit ${k} ${p}:`, e); } } }
    for (const a of [...adds]) { const o = found.get(a.of); if (!o) continue; adds.splice(adds.indexOf(a), 1); const c = cloneFor(a, o); found.set(a.id, c); }
  };
  onThree({ renderer: (r) => { const f = r.render; r.render = function (s: any, c: any) { if (s?.isScene) run(s, c); return f.apply(this, arguments); }; } });
}
