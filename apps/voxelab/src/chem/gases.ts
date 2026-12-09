import { molarMass } from "./formula";

/** Gases tracked in each air cell, as moles. N₂ stands for N₂ plus argon. */
export const GASES = ["O2", "N2", "CO2", "CO", "H2O", "SO2", "H2"] as const;
export type Gas = (typeof GASES)[number];
export const G = { O2: 0, N2: 1, CO2: 2, CO: 3, H2O: 4, SO2: 5, H2: 6 } as const;
export const NG = GASES.length;
export const GAS_MOLAR = GASES.map((g) => molarMass(g));
export const GAS_LABEL = ["O₂", "N₂", "CO₂", "CO", "H₂O", "SO₂", "H₂"];

/** Mole fractions of dry-ish surface air, with about 1% water vapour and 420 ppm CO₂. */
export const AMBIENT_FRACTION = [0.2074, 0.7822, 0.00042, 0.0000001, 0.01, 0, 0.0000005];

export const R = 8.314; // J/(mol·K)
export const P_ATM = 101325;

/** Moles in 1 m³ of gas at 1 atm (ideal gas law). */
export const molesPerM3 = (T: number) => P_ATM / (R * T);

export function ambientGas(T: number): Float64Array {
  const n = molesPerM3(T);
  return Float64Array.from(AMBIENT_FRACTION, (f) => f * n);
}

/** Heat capacity of 1 m³ of air in J/K, about 1.2 kJ/K at room temperature. */
export const airHeatCapacity = (T: number) => (molesPerM3(T) * 29.1);
