/** Standard atomic weights (g/mol) for the elements the game uses. */
export const ATOMIC_MASS: Record<string, number> = {
  H: 1.008, C: 12.011, N: 14.007, O: 15.999, Na: 22.99, Mg: 24.305, Al: 26.982, Si: 28.085, S: 32.06, Cl: 35.45,
  K: 39.098, Ca: 40.078, Fe: 55.845, Cu: 63.546, Sn: 118.71, Au: 196.97, Ar: 39.948,
};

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
