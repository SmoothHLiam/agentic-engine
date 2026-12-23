/** A small typed event emitter. */
export class Emitter<E extends Record<string, any>> {
  private map = new Map<keyof E, Set<(v: any) => void>>();
  on<K extends keyof E>(name: K, fn: (v: E[K]) => void): () => void {
    let s = this.map.get(name);
    if (!s) this.map.set(name, (s = new Set()));
    s.add(fn);
    return () => s!.delete(fn);
  }
  emit<K extends keyof E>(name: K, v?: E[K]): void { for (const f of [...(this.map.get(name) ?? [])]) f(v); }
}
