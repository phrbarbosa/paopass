import { describe, expect, it } from "vitest";
import { olderThan } from "../lib/instance.ts";

describe("olderThan (server minClient)", () => {
  it("compares dotted versions numerically", () => {
    expect(olderThan("0.2.0", "0.3.0")).toBe(true);
    expect(olderThan("0.9.0", "0.10.0")).toBe(true);
    expect(olderThan("1.0", "1.0.1")).toBe(true);
    expect(olderThan("0.2.0", "0.2.0")).toBe(false);
    expect(olderThan("0.10.0", "0.9.9")).toBe(false);
  });
  it("reads signed Firefox builds (a fourth part) by their first three parts", () => {
    expect(olderThan("0.2.0.7", "0.3.0")).toBe(true);
    expect(olderThan("0.3.0.7", "0.3.0")).toBe(false);
    expect(olderThan("0.3.1.0", "0.3.0")).toBe(false);
    expect(olderThan("0.2.0.7.1", "0.3.0")).toBe(false);
  });
  it("never warns on input it can't read", () => {
    for (const min of [undefined, null, 3, "", "latest", "1.0.0-beta", "1.2.3.4"]) expect(olderThan("0.2.0", min)).toBe(false);
  });
});
