// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { describe, expect, it } from "vitest";
import { CsvError, parseCsv, toCsv } from "../app/import/csv";

describe("parseCsv (RFC 4180)", () => {
  it("splits rows and fields; LF, CRLF and a trailing newline all work", () => {
    expect(parseCsv("a,b\n1,2\n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
    expect(parseCsv("a,b\r\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("handles quoted fields with commas, quotes and newlines", () => {
    expect(parseCsv('sku,name\nX1,"Sheet, King ""Ivory"""\nX2,"two\nlines"')).toEqual([
      ["sku", "name"],
      ["X1", 'Sheet, King "Ivory"'],
      ["X2", "two\nlines"],
    ]);
  });

  it("strips a UTF-8 BOM (Excel's CSV export) and skips blank lines", () => {
    expect(parseCsv("﻿Item Code,Rate\n\nA,1\n\n")).toEqual([
      ["Item Code", "Rate"],
      ["A", "1"],
    ]);
  });

  it("keeps empty cells", () => {
    expect(parseCsv("a,b,c\n1,,3")).toEqual([
      ["a", "b", "c"],
      ["1", "", "3"],
    ]);
  });

  it("refuses an unterminated quote, naming the line", () => {
    expect(() => parseCsv('a\n"open\nstill')).toThrow(CsvError);
    expect(() => parseCsv('a\n"open\nstill')).toThrow(/line 2/);
  });
});

describe("toCsv", () => {
  it("quotes only what needs it and round-trips", () => {
    const rows = [
      ["row", "reason"],
      ["3", 'price "abc" is not a number'],
      ["4", "a,b"],
    ];
    const text = toCsv(rows);
    expect(text).toBe('row,reason\n3,"price ""abc"" is not a number"\n4,"a,b"\n');
    expect(parseCsv(text)).toEqual(rows);
  });
});
