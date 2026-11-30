import { describe, expect, it } from "vitest";
import { en } from "./locales/en.ts";
import { pt } from "./locales/pt.ts";

// Owner confirmations of shared vaults are kept on this device only: what the screens say about them.
describe("shared-vault wording", () => {
  it("signing out warns that safety numbers are compared again", () => {
    expect(en["account.logoutWarn"]).toBe(
      "You'll need your master password and Secret Key to sign in here again. You'll also compare safety numbers again for vaults others share with you.",
    );
    expect(pt["account.logoutWarn"]).toBe(
      "Você vai precisar da senha mestra e da Secret Key para entrar aqui de novo. Também vai comparar de novo os números de segurança dos cofres que outras pessoas compartilham com você.",
    );
  });

  it("a read-only member verifies to trust what they read, not to save", () => {
    expect(en["vault.unverifiedRead"]).toBe(
      "Shared by {email} — not verified yet. Compare safety numbers with them to trust what you read here.",
    );
    expect(pt["vault.unverifiedRead"]).toBe(
      "Compartilhado por {email} — ainda não verificado. Compare os números de segurança com essa pessoa para confiar no que você lê aqui.",
    );
    expect(en["owner.verifiedRead"]).toBe("Verified.");
    expect(pt["owner.verifiedRead"]).toBe("Verificado.");
  });
});
