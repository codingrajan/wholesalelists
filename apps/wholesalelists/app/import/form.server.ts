// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
// Shared by the two import routes: read the CSV (a fresh upload, or the text carried from the
// preview), and the mapping chips from the form.
import { CsvError, parseCsv } from "./csv";
import { type Mapping, TARGETS } from "./plan";

export const MAX_BYTES = 2 * 1024 * 1024;

export async function readCsv(
  form: FormData,
): Promise<{ ok: true; text: string; rows: string[][] } | { ok: false; error: string }> {
  const file = form.get("file");
  let text = String(form.get("csvText") ?? "");
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_BYTES)
      return { ok: false, error: "That file is over 2 MB. Split it and import in parts." };
    text = await file.text();
  }
  if (!text.trim()) return { ok: false, error: "Choose a CSV file to import." };
  try {
    const rows = parseCsv(text);
    if (rows.length < 2) return { ok: false, error: "The file has a header but no rows." };
    return { ok: true, text, rows };
  } catch (e) {
    if (e instanceof CsvError)
      return { ok: false, error: `The file could not be read: ${e.message}` };
    throw e;
  }
}

/** Mapping chips posted as `map-<target>` = column index, or "" for none. */
export function mappingFrom(form: FormData): Mapping | null {
  if (!form.has("map-sku")) return null;
  const m: Mapping = {};
  for (const t of TARGETS) {
    const raw = String(form.get(`map-${t}`) ?? "");
    if (raw !== "") m[t] = Number(raw);
  }
  return m;
}
