import { ed } from '../../core/editor.ts';
import { useEd } from '../hooks.ts';
import { LiveSettings, SettingsFields } from './inspector.tsx';

export function LightingWindow() {
  useEd('scene', 'project', 'play');
  const n = ed.native, b = ed.backend;
  if (!b) return <div class="empty">No scene open.</div>;
  const lights = [...b.byId.values()].filter((g) => g.comps.some((c) => c.type === 'Light'));
  return <div class="insp"><div class="cbody" style={{ paddingTop: 6 }}>{n ? <SettingsFields only={['Environment', 'Environment Lighting', 'Fog', 'Color', 'Shadows', 'Quality']} /> : <LiveSettings />}
    <div class="hdr">Lights in this scene</div>{lights.map((g) => <button key={g.id} class="pi" style={{ borderRadius: 3 }} onClick={() => ed.select(g.id)}><span class="clip">{g.name}</span><span class="ar dim">{g.comps.find((c) => c.type === 'Light')!.get('type')}</span></button>)}{!lights.length && <div class="dim">{n ? 'None. The sky still gives soft light.' : 'None.'}</div>}</div></div>;
}
