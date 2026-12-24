import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { ed, type LogEntry } from '../../core/editor.ts';
import { Icon } from '../icons.tsx';
import { openMenu } from '../overlay.tsx';
import { useEd, hold } from '../hooks.ts';
import { dock } from '../dock.tsx';
import { build } from '../../core/page.ts';
import { lineOffset } from '../../../shared/markup.ts';

const H = 34;
export function openLog(l: LogEntry): void { if (!l.at) return; const t = ed.project.text(l.at.path), o = lineOffset(t, l.at.line, l.at.col); dock.show('code'); ed.emit('reveal', { path: l.at.path, from: o, focus: true }); }
export const counts = () => { const c = { log: 0, warn: 0, error: 0 }; for (const l of ed.logs) c[l.level]++; return c; };

/** Everything in the list, and what it ran on. */
async function copyAll(list: { l: LogEntry; n: number }[]): Promise<void> {
  const seen = new Map<string, number>();
  for (const { l, n } of list) { const t = `[${l.level}] ${l.text}${l.at ? ` (${l.at.path}:${l.at.line})` : ''}${l.stack ? '\n' + l.stack : ''}`; seen.set(t, (seen.get(t) ?? 0) + Math.max(1, n)); }
  try { await navigator.clipboard.writeText([`Agentic Engine${build && `, build ${build.slice(3)}`}, ${navigator.userAgent}`, ...[...seen].map(([t, n]) => (n > 1 ? `${n} times: ` : '') + t)].join('\n\n')); ed.notify('Copied the messages'); } catch { ed.notify('The browser didn\'t allow copying. Select the text below the list instead.', 'warn'); }
}

export function ConsoleWindow() {
  useEd('console', 'prefs', 'project');
  const p = ed.prefs, [q, setQ] = useState(''), [sel, setSel] = useState<number | null>(null), box = useRef<HTMLDivElement>(null), [scroll, setScroll] = useState({ y: 0, h: 200 }), pinned = useRef(true), c = counts();
  const list = useMemo(() => {
    const s = q.toLowerCase(), base = ed.logs.filter((l) => (l.level === 'log' ? p.showLog : l.level === 'warn' ? p.showWarn : p.showError) && (!s || l.text.toLowerCase().includes(s)));
    if (!p.collapse) return base.map((l) => ({ l, n: 0 }));
    const m = new Map<string, { l: LogEntry; n: number }>();
    for (const l of base) { const k = l.level + l.text + (l.at ? l.at.line : ''), e = m.get(k); if (e) e.n++; else m.set(k, { l, n: 1 }); }
    return [...m.values()];
  }, [ed.logs.length, ed.logs[ed.logs.length - 1]?.id, ed.logs[0]?.id, q, p.collapse, p.showLog, p.showWarn, p.showError]);
  useEffect(() => { const el = box.current!, o = new ResizeObserver(() => setScroll({ y: el.scrollTop, h: el.clientHeight })); o.observe(el); return () => o.disconnect(); }, []);
  useEffect(() => { const el = box.current!; if (pinned.current) el.scrollTop = el.scrollHeight; });
  const first = Math.max(0, Math.floor(scroll.y / H) - 3), cur = list.find((x) => x.l.id === sel)?.l ?? null;
  const count = (k: 'showLog' | 'showWarn' | 'showError', icon: string, n: number, label: string) => <button class={p[k] ? 'on' : ''} aria-pressed={p[k]} aria-label={`${n} ${label}`} title={`Show ${label}`} onClick={() => ed.pref(k, !p[k])}><Icon name={icon} size={13} />{n > 999 ? '999+' : n}</button>;
  const key = (e: KeyboardEvent) => { const i = list.findIndex((x) => x.l.id === sel), d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (d && list.length) { e.preventDefault(); e.stopPropagation(); const n = Math.max(0, Math.min(list.length - 1, i + d)); setSel(list[n].l.id); const el = box.current!; pinned.current = false; if (n * H < el.scrollTop) el.scrollTop = n * H; else if ((n + 1) * H > el.scrollTop + el.clientHeight) el.scrollTop = (n + 1) * H - el.clientHeight; } else if (e.key === 'Enter' && cur) openLog(cur); };
  return <>
    <div class="tbar"><button onClick={() => ed.clearConsole()}>Clear</button><button aria-label="Clear options" onClick={(e) => openMenu([{ label: 'Clear on Play', checked: p.clearOnPlay, run: () => ed.pref('clearOnPlay', !p.clearOnPlay) }], e.currentTarget)}><Icon name="down" size={10} /></button>
      <button class={p.collapse ? 'on' : ''} aria-pressed={p.collapse} onClick={() => ed.pref('collapse', !p.collapse)}>Collapse</button><button class={p.errorPause ? 'on' : ''} aria-pressed={p.errorPause} title="Pause the game when an error happens" onClick={() => ed.pref('errorPause', !p.errorPause)}>Error Pause</button>
      <button disabled={!list.length} title="Copy every message, ready to paste to Claude" onClick={() => void copyAll(list)}>Copy All</button>
      <span class="sp" /><label class="search" style={{ maxWidth: 260 }}><Icon name="search" size={12} /><input aria-label="Search the console" value={q} onInput={(e) => setQ(e.currentTarget.value)} onKeyDown={hold} /></label>{count('showLog', 'log', c.log, 'messages')}{count('showWarn', 'warn', c.warn, 'warnings')}{count('showError', 'error', c.error, 'errors')}</div>
    <div class="logs" ref={box} tabIndex={0} role="log" aria-label="Messages" onKeyDown={key} onScroll={(e) => { const el = e.currentTarget; pinned.current = el.scrollTop + el.clientHeight > el.scrollHeight - 8; setScroll({ y: el.scrollTop, h: el.clientHeight }); }}>
      <div style={{ height: list.length * H }} />
      {list.slice(first, first + Math.ceil(scroll.h / H) + 6).map(({ l, n }, k) => <div key={l.id} class={`lg ${(first + k) % 2 ? 'alt' : ''} ${sel === l.id ? 'sel' : ''}`} style={{ top: (first + k) * H, height: H }} onPointerDown={() => { setSel(l.id); }} onDblClick={() => openLog(l)}><Icon name={l.level} /><div class="tx"><div>{l.time ? `[${new Date(l.time).toLocaleTimeString([], { hour12: false })}] ` : ''}{l.text.split('\n')[0]}</div><div>{l.at ? `${l.at.path}:${l.at.line}` : l.source === 'editor' ? 'Editor' : l.stack.split('\n')[0] ?? ''}</div></div>{n > 1 && <span class="n">{n}</span>}</div>)}
    </div>
    <div class="lgd">{cur && <>{cur.text}{'\n'}{cur.at && <><a href="#" onClick={(e) => { e.preventDefault(); openLog(cur); }}>{cur.at.path}:{cur.at.line}</a>{'\n'}</>}{cur.fix && ed.logs.includes(cur) && <button class="btn" style={{ margin: '5px 0' }} onClick={() => cur.fix!.run()}>{cur.fix.label}</button>}{cur.stack && <span class="dim">{'\n' + cur.stack}</span>}</>}</div>
  </>;
}
