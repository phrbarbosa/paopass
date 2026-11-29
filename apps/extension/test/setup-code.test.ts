import { describe, expect, it } from "vitest";
import { formatSecretKey, formatSetupCode, randomBytes } from "@paopass/core";
import { readSetupCode } from "../lib/setup-code.ts";

const secretKey = formatSecretKey(randomBytes(16));
const code = formatSetupCode({ origin: "https://pass.example.com", email: "ana@example.com", secretKey });

describe("readSetupCode", () => {
  it("reads a pasted setup code: server, e-mail and Secret Key", () => {
    expect(readSetupCode(code)).toEqual({ code: { origin: "https://pass.example.com", email: "ana@example.com", secretKey } });
    expect(readSetupCode(`  ${code}\n`)).toMatchObject({ code: { origin: "https://pass.example.com" } });
    expect(readSetupCode(code, "https://pass.example.com/api/v1")).toMatchObject({ code: { email: "ana@example.com" } });
  });
  it("is not a setup code: addresses and Secret Keys pass through", () => {
    expect(readSetupCode("https://pass.example.com")).toBeNull();
    expect(readSetupCode(secretKey)).toBeNull();
  });
  it("refuses a mistyped code and a code for another server", () => {
    expect(readSetupCode(code.slice(0, -3) + "AAA")).toEqual({ error: "setupCode.invalid" });
    expect(readSetupCode(code, "https://other.example.org")).toEqual({ error: "setupCode.otherServer", host: "pass.example.com" });
  });
});
