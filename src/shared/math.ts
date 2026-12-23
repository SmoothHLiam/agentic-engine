const FN: Record<string, (...a: number[]) => number> = { sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan, abs: Math.abs, floor: Math.floor, ceil: Math.ceil, round: Math.round, min: Math.min, max: Math.max };

/** Evaluates arithmetic typed into a number field, like Unity does: `2*3`, `10/4`, `sqrt(2)`, `+=5`. */
export function evalMath(input: string, current = 0): number | null {
  let s = input.trim().toLowerCase().replace(/,/g, '.');
  const rel = /^([+\-*/])=(.+)$/.exec(s);
  if (rel) s = `(${current})${rel[1]}(${rel[2]})`;
  const t = s.match(/\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|[a-z]+|[-+*/%^()]/g);
  if (!t || t.join('') !== s.replace(/\s+/g, '')) return null;
  let i = 0, ok = true;
  const primary = (): number => {
    const x = t[i++];
    if (x === '-') return -power();
    if (x === '+') return power();
    if (x === '(') { const v = sum(); if (t[i++] !== ')') ok = false; return v; }
    if (x === 'pi') return Math.PI;
    if (x && FN[x]) { if (t[i++] !== '(') { ok = false; return 0; } const v = sum(); if (t[i++] !== ')') ok = false; return FN[x](v); }
    const n = Number(x);
    if (x === undefined || Number.isNaN(n)) { ok = false; return 0; }
    return n;
  };
  const power = (): number => { const a = primary(); if (t[i] === '^') { i++; return a ** power(); } return a; };
  const product = (): number => { let a = power(); while (t[i] === '*' || t[i] === '/' || t[i] === '%') { const op = t[i++], b = power(); a = op === '*' ? a * b : op === '/' ? a / b : a % b; } return a; };
  const sum = (): number => { let a = product(); while (t[i] === '+' || t[i] === '-') a = t[i++] === '+' ? a + product() : a - product(); return a; };
  const v = sum();
  return ok && i === t.length && Number.isFinite(v) ? v : null;
}
