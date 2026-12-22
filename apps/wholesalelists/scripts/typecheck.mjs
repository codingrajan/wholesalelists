// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// react-router typegen + tsc, then removes the generated .react-router/ types. Biome 1.x reads
// only the root .gitignore, so a leftover .react-router/ would fail the next root lint (ring).
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";

const run = (cmd, args) => spawnSync(cmd, args, { stdio: "inherit", shell: false }).status ?? 1;

let status = run("pnpm", ["exec", "react-router", "typegen"]);
if (status === 0) status = run("pnpm", ["exec", "tsc", "--noEmit"]);
rmSync(".react-router", { recursive: true, force: true });
process.exit(status);
