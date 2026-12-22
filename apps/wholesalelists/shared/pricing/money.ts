// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// Money in integer paise (1 rupee = 100 paise). Zero dependencies and no floating point on any
// path that produces a price: this file is compiled into both the storefront display path and
// the discount Function (04 §3, the parity spine), so it must stay plain TypeScript.

export type Paise = number;

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyError";
  }
}

const PRICE = /^(\d+)(?:\.(\d{1,2}))?$/;
const PERCENT = /^(\d{1,3})(?:\.(\d{1,2}))?$/;

/** "780" | "780.5" | "780.00" → 78000. Anything that is not a plain non-negative price throws. */
export function toPaise(s: string): Paise {
  const m = PRICE.exec(s);
  if (!m) throw new MoneyError(`not a price: "${s}"`);
  const paise = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(paise)) throw new MoneyError(`price out of range: "${s}"`);
  return paise;
}

export function formatPaise(p: Paise): string {
  const rupees = Math.floor(p / 100);
  const paise = p % 100;
  return `${rupees}.${String(paise).padStart(2, "0")}`;
}

/** "12.5" → 1250 basis points. 0–100%, at most two decimals. */
export function toBasisPoints(s: string): number {
  const m = PERCENT.exec(s);
  if (!m) throw new MoneyError(`not a percentage: "${s}"`);
  const bp = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  if (bp > 10000) throw new MoneyError(`percentage above 100: "${s}"`);
  return bp;
}

/**
 * base − bp% to the paisa (D-028), a sub-paisa remainder rounded half-up (WL-D-007).
 * Integer arithmetic: base × (10000 − bp) stays well inside 2^53 for any real price.
 */
export function percentOff(base: Paise, bp: number): Paise {
  const scaled = base * (10000 - bp);
  const whole = Math.floor(scaled / 10000);
  const remainder = scaled - whole * 10000;
  return remainder * 2 >= 10000 ? whole + 1 : whole;
}
