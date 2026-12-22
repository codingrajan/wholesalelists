// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Rajan Agarwal
import { describe, expect, it } from "vitest";
import { actorFrom } from "../app/session.server";

describe("actorFrom", () => {
  it("takes the staff member's name and email from the online session", () => {
    expect(
      actorFrom({
        onlineAccessInfo: {
          associated_user: {
            id: 7,
            first_name: "Meera",
            last_name: "Shah",
            email: "meera@a.example",
          },
        },
      }),
    ).toEqual({ name: "Meera Shah", email: "meera@a.example" });
  });

  it("falls back to the email, then the staff id, for the name", () => {
    expect(
      actorFrom({ onlineAccessInfo: { associated_user: { id: 7, email: "m@a.example" } } }).name,
    ).toBe("m@a.example");
    expect(actorFrom({ onlineAccessInfo: { associated_user: { id: 7 } } }).name).toBe("Staff 7");
  });

  it("refuses an offline session: no staff member, no audited change", () => {
    expect(() => actorFrom({})).toThrow();
  });
});
