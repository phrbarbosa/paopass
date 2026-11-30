import { describe, expect, it } from "vitest";
import type { VaultInfo } from "@paopass/core";
import { groupSafetyNumber, othersSharedVaults } from "../lib/shared-vaults.ts";

const vault = (o: Partial<VaultInfo>): VaultInfo => ({
  id: "v",
  name: "V",
  kind: "shared",
  role: "write",
  itemCount: 0,
  ownerId: "other",
  memberCount: 2,
  verified: false,
  ...o,
});

describe("shared vaults in the popup", () => {
  it("lists only shared vaults someone else owns, unverified first, then by name", () => {
    const list = othersSharedVaults(
      [
        vault({ id: "p", kind: "personal", ownerId: "me", verified: true }),
        vault({ id: "mine", name: "Mine", ownerId: "me", verified: true }),
        vault({ id: "b", name: "Bills", verified: true }),
        vault({ id: "z", name: "Zoo" }),
        vault({ id: "a", name: "Aunt", role: "read" }),
      ],
      "me",
    );
    // The role says what verifying is for: saving there, or only trusting what is read.
    expect(list).toEqual([
      { id: "a", name: "Aunt", verified: false, role: "read" },
      { id: "z", name: "Zoo", verified: false, role: "write" },
      { id: "b", name: "Bills", verified: true, role: "write" },
    ]);
  });

  it("groups a safety number in blocks of five digits, like the web vault", () => {
    expect(groupSafetyNumber("1234567890123456789012345678901234567890")).toBe("12345 67890 12345 67890 12345 67890 12345 67890");
    expect(groupSafetyNumber("12345 67890")).toBe("12345 67890");
  });
});
