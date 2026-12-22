// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// The Function's price arithmetic is the app's own resolve() — one source, two consumers
// (04 §3). Re-exported here so the Function bundle compiles the shared module from day one;
// S5 wires it to the published snapshot.
export { resolve, checkLine, checkCart } from "../../../shared/pricing/resolve";
export { percentOff, toPaise, formatPaise } from "../../../shared/pricing/money";
