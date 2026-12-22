// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// S0 scaffold of the discount Function (D-012 primary enforcement path). It applies nothing
// yet: the company, the price-list snapshot and resolve() arrive in S1/S3/S5. Types are written
// out here rather than imported from `generated/api` because typegen needs the Shopify CLI;
// S1 switches to the generated types once the CLI is on the build host.

export type CartInput = {
  cart: {
    lines: {
      id: string;
      quantity: number;
      cost: { amountPerQuantity: { amount: string } };
    }[];
  };
  discount: { discountClasses: string[] };
};

export type CartLinesDiscountsGenerateRunResult = {
  operations: unknown[];
};

export function cartLinesDiscountsGenerateRun(
  _input: CartInput,
): CartLinesDiscountsGenerateRunResult {
  return { operations: [] };
}
