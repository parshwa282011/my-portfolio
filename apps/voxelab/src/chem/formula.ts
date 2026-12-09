import elements from "./data/elements.json";

/** Standard atomic weights (g/mol) of all 118 elements, from the periodic table data. */
export const ATOMIC_MASS: Record<string, number> = Object.fromEntries(
  (elements as { symbol: string; mass: number }[]).map((e) => [e.symbol, e.mass]),
);

/** Parses an ASCII formula such as "Cu2CO5H2" or "CaO2H2" into atom counts. Parentheses are supported: "Ca(OH)2". */
export function parseFormula(f: string): Map<string, number> {
  const out = new Map<string, number>();
  const stack: Map<string, number>[] = [out];
  let i = 0;
  const num = () => {
    let n = "";
    while (i < f.length && /[0-9]/.test(f[i])) n += f[i++];
    return n ? parseInt(n, 10) : 1;
  };
  while (i < f.length) {
    const ch = f[i];
    if (ch === "(") {
      stack.push(new Map());
      i++;
    } else if (ch === ")") {
      i++;
      const k = num();
      const inner = stack.pop()!;
      const top = stack[stack.length - 1];
      for (const [el, c] of inner) top.set(el, (top.get(el) ?? 0) + c * k);
    } else if (/[A-Z]/.test(ch)) {
      let el = ch;
      i++;
      while (i < f.length && /[a-z]/.test(f[i])) el += f[i++];
      if (!(el in ATOMIC_MASS)) throw new Error(`Unknown element ${el} in ${f}`);
      const k = num();
      const top = stack[stack.length - 1];
      top.set(el, (top.get(el) ?? 0) + k);
    } else throw new Error(`Bad formula ${f}`);
  }
  return out;
}

/** Molar mass in kg/mol. */
export function molarMass(f: string): number {
  let m = 0;
  for (const [el, n] of parseFormula(f)) m += ATOMIC_MASS[el] * n;
  return m / 1000;
}
