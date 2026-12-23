import * as THREE from 'three';

const NAMES: Record<string, string> = {
  ' ': 'space', arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right', enter: 'return', esc: 'escape',
  shiftleft: 'left shift', shiftright: 'right shift', controlleft: 'left ctrl', controlright: 'right ctrl', altleft: 'left alt', altright: 'right alt',
};

/** Keyboard, mouse, touch and gamepad. Key names work as Unity's ("space", "left shift") or the browser's ("KeyW", "ArrowUp"). */
export class InputSystem {
  private down = new Set<string>();
  private pressed = new Set<string>();
  private released = new Set<string>();
  private smooth: Record<string, number> = {};
  private canvas: HTMLElement | null = null;
  private lastPos: { x: number; y: number } | null = null;
  /** Mouse position in pixels from the bottom left. */
  mousePosition = new THREE.Vector2();
  /** Mouse movement this frame, in pixels. Works while the pointer is locked. */
  mouseDelta = new THREE.Vector2();
  /** Scroll this frame: positive is up. */
  scrollDelta = 0;
  touches: { id: number; position: THREE.Vector2; delta: THREE.Vector2; phase: 'began' | 'moved' | 'stationary' | 'ended' }[] = [];
  private queued = { dx: 0, dy: 0, wheel: 0 };
  private virtual: Record<string, number> = {};
  enabled = true;

  attach(canvas: HTMLElement): void {
    this.canvas = canvas;
    const on = (t: EventTarget, e: string, f: (ev: any) => void, o?: any) => t.addEventListener(e, f, o);
    on(window, 'keydown', (e: KeyboardEvent) => {
      if (this.typing(e)) return;
      if (!e.repeat) for (const n of this.namesOf(e)) { if (!this.down.has(n)) this.pressed.add(n); this.down.add(n); }
      // Keep the page still while playing.
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) && !e.ctrlKey && !e.metaKey) e.preventDefault();
    });
    on(window, 'keyup', (e: KeyboardEvent) => { for (const n of this.namesOf(e)) { this.down.delete(n); this.released.add(n); } });
    on(window, 'blur', () => { for (const n of this.down) this.released.add(n); this.down.clear(); });
    on(canvas, 'pointerdown', (e: PointerEvent) => { this.press('mouse' + e.button); this.place(e); if (e.pointerType === 'touch') { this.touch(e, 'began'); e.preventDefault(); } (canvas as any).focus?.({ preventScroll: true }); });
    on(window, 'pointerup', (e: PointerEvent) => { this.lift('mouse' + e.button); if (e.pointerType === 'touch') this.touch(e, 'ended'); });
    on(window, 'pointercancel', (e: PointerEvent) => { this.lift('mouse' + Math.max(0, e.button)); if (e.pointerType === 'touch') this.touch(e, 'ended'); });
    on(window, 'pointermove', (e: PointerEvent) => {
      this.queued.dx += e.movementX ?? 0; this.queued.dy += e.movementY ?? 0;
      this.place(e);
      if (e.pointerType === 'touch') this.touch(e, 'moved');
    });
    on(canvas, 'wheel', (e: WheelEvent) => { this.queued.wheel -= Math.sign(e.deltaY) * Math.min(3, Math.abs(e.deltaY) / 100 || 1); e.preventDefault(); }, { passive: false });
    on(canvas, 'contextmenu', (e: Event) => e.preventDefault());
    canvas.style.touchAction = 'none';
  }
  private typing(e: Event): boolean { const t = e.target as HTMLElement; return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable); }
  private namesOf(e: KeyboardEvent): string[] {
    const code = e.code.toLowerCase(), key = e.key.toLowerCase(), out = new Set([code, key]);
    if (code.startsWith('key')) out.add(code.slice(3));
    if (code.startsWith('digit')) out.add(code.slice(5));
    for (const n of [...out]) if (NAMES[n]) out.add(NAMES[n]);
    if (code.startsWith('shift')) out.add('shift');
    if (code.startsWith('control')) out.add('ctrl');
    return [...out];
  }
  private press(n: string) { if (!this.down.has(n)) this.pressed.add(n); this.down.add(n); }
  private lift(n: string) { if (this.down.delete(n)) this.released.add(n); }
  private place(e: PointerEvent): void { const r = this.canvas!.getBoundingClientRect(); this.mousePosition.set(e.clientX - r.left, r.height - (e.clientY - r.top)); this.lastPos = { x: e.clientX, y: e.clientY }; }
  private touch(e: PointerEvent, phase: any): void {
    const r = this.canvas!.getBoundingClientRect(), p = new THREE.Vector2(e.clientX - r.left, r.height - (e.clientY - r.top)), t = this.touches.find((x) => x.id === e.pointerId);
    if (t) { t.delta.add(p.clone().sub(t.position)); t.position.copy(p); t.phase = phase; } else if (phase === 'began') this.touches.push({ id: e.pointerId, position: p, delta: new THREE.Vector2(), phase });
  }

  /** Lets on-screen buttons act as keys and axes: `Input.setVirtual('Horizontal', -1)`. */
  setVirtual(name: string, value: number | boolean): void {
    const n = name.toLowerCase(), v = Number(value);
    if (v && !this.virtual[n]) this.press('v:' + n);
    if (!v && this.virtual[n]) this.lift('v:' + n);
    this.virtual[n] = v;
  }

  begin(dt: number): void {
    this.mouseDelta.set(this.queued.dx, -this.queued.dy);
    this.scrollDelta = this.queued.wheel;
    this.queued.dx = this.queued.dy = this.queued.wheel = 0;
    for (const a of ['horizontal', 'vertical']) {
      const want = this.getAxisRaw(a), cur = this.smooth[a] ?? 0, step = dt * 5;
      this.smooth[a] = want && Math.sign(want) !== Math.sign(cur) && cur ? 0 : Math.abs(want - cur) <= step ? want : cur + Math.sign(want - cur) * step;
    }
  }
  end(): void {
    this.pressed.clear(); this.released.clear();
    this.touches = this.touches.filter((t) => t.phase !== 'ended');
    for (const t of this.touches) { t.delta.set(0, 0); t.phase = 'stationary'; }
  }

  private norm(k: string) { const n = k.toLowerCase(); return NAMES[n] ?? n; }
  /** Held down right now. */
  getKey(k: string): boolean { return this.down.has(this.norm(k)); }
  /** Went down this frame. */
  getKeyDown(k: string): boolean { return this.pressed.has(this.norm(k)); }
  /** Came up this frame. */
  getKeyUp(k: string): boolean { return this.released.has(this.norm(k)); }
  get anyKey(): boolean { return this.down.size > 0; }
  get anyKeyDown(): boolean { return this.pressed.size > 0; }
  /** 0 left, 1 right, 2 middle, as in Unity. */
  getMouseButton(b: number): boolean { return this.down.has('mouse' + this.btn(b)); }
  getMouseButtonDown(b: number): boolean { return this.pressed.has('mouse' + this.btn(b)); }
  getMouseButtonUp(b: number): boolean { return this.released.has('mouse' + this.btn(b)); }
  private btn(b: number) { return b === 1 ? 2 : b === 2 ? 1 : b; }

  private pads() { return typeof navigator !== 'undefined' && navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) as Gamepad[] : []; }

  getAxisRaw(name: string): number {
    const n = name.toLowerCase();
    let v = this.virtual[n] ?? 0;
    const pad = this.pads()[0], dead = (x = 0) => (Math.abs(x) < 0.18 ? 0 : x);
    if (n === 'horizontal') { if (this.down.has('d') || this.down.has('right')) v += 1; if (this.down.has('a') || this.down.has('left')) v -= 1; v += dead(pad?.axes[0]); } else if (n === 'vertical') { if (this.down.has('w') || this.down.has('up')) v += 1; if (this.down.has('s') || this.down.has('down')) v -= 1; v -= dead(pad?.axes[1]); } else if (n === 'mouse x') return this.mouseDelta.x * 0.05 + dead(pad?.axes[2]);
    else if (n === 'mouse y') return this.mouseDelta.y * 0.05 - dead(pad?.axes[3]);
    else if (n === 'mouse scrollwheel') return this.scrollDelta * 0.1;
    return Math.max(-1, Math.min(1, v));
  }
  /** 'Horizontal' and 'Vertical' (WASD, arrows, gamepad), 'Mouse X', 'Mouse Y', 'Mouse ScrollWheel'. */
  getAxis(name: string): number { const n = name.toLowerCase(); return n === 'horizontal' || n === 'vertical' ? this.smooth[n] ?? 0 : this.getAxisRaw(n); }

  private buttons(name: string): string[] {
    const n = name.toLowerCase();
    const map: Record<string, string[]> = { jump: ['space', 'pad0'], fire1: ['mouse0', 'pad7'], fire2: ['mouse2', 'pad6'], fire3: ['left shift', 'pad2'], submit: ['return', 'pad0'], cancel: ['escape', 'pad1'] };
    return [...(map[n] ?? [n]), 'v:' + n];
  }
  private padWas: boolean[] = [];
  /** 'Jump', 'Fire1', 'Fire2', 'Fire3', 'Submit', 'Cancel'. */
  getButton(name: string): boolean { return this.buttons(name).some((k) => this.down.has(k)); }
  getButtonDown(name: string): boolean { return this.buttons(name).some((k) => this.pressed.has(k)); }
  getButtonUp(name: string): boolean { return this.buttons(name).some((k) => this.released.has(k)); }
  pollGamepad(): void { const b = this.pads()[0]?.buttons ?? []; for (let i = 0; i < Math.max(b.length, this.padWas.length); i++) { const on = !!b[i]?.pressed; if (on && !this.padWas[i]) this.press('pad' + i); if (!on && this.padWas[i]) this.lift('pad' + i); this.padWas[i] = on; } }

  /** Hides the pointer and reads raw movement, for first-person cameras. Call it from a click. */
  lockCursor(): void { try { const p: any = this.canvas?.requestPointerLock?.(); p?.catch?.(() => {}); } catch { /* not allowed here */ } }
  unlockCursor(): void { document.exitPointerLock?.(); }
  get cursorLocked(): boolean { return document.pointerLockElement === this.canvas; }
}
