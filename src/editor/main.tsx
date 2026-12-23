import './ui/px.ts';
import { render } from 'preact';
import './editor.css';
import { App } from './ui/app.tsx';
import { dock } from './ui/dock.tsx';
import { ed } from './core/editor.ts';
import { LiveBackend } from './core/live.ts';
import { runtime } from './core/session.ts';
import { toast } from './ui/overlay.tsx';
import { SAMPLES, autosave, loadSampleList, openLink, openLocal, openSample, openUrl, restoreSession } from './core/io.ts';
import { openHtml } from './core/io.ts';
import { TEMPLATES } from './core/templates.ts';

ed.notify = toast;
ed.makeLive = (e) => new LiveBackend(e);
runtime.onMessage = (m) => { if (ed.backend instanceof LiveBackend) ed.backend.receive(m); };
dock.load();

let timer = 0;
ed.on('files', () => { clearTimeout(timer); timer = window.setTimeout(() => void autosave(), 1500); });
addEventListener('visibilitychange', () => { if (document.hidden) void autosave(); });

async function start(): Promise<void> {
  const q = new URLSearchParams(location.search);
  await Promise.all([loadSampleList(), document.fonts.load('12px Inter'), document.fonts.load('600 12px Inter')]);
  const root = document.getElementById('app')!;
  root.textContent = '';
  render(<App />, root);
  if (location.hash.startsWith('#p=') && (await openLink(location.hash))) { history.replaceState(null, '', location.pathname); return; }
  if (q.has('local') && (await openLocal())) return;
  const src = q.get('src'), sample = q.get('sample');
  if (src && (await openUrl(src))) return;
  if (sample && (await openSample(sample.endsWith('.html') ? sample : sample + '.html'))) return;
  if (!src && !sample && (await restoreSession())) return;
  if (!SAMPLES.length || !(await openSample(SAMPLES[0].file))) openHtml('index.html', TEMPLATES[0].html());
}
void start();
