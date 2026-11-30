import { describe, expect, it } from "vitest";
import { toBitwardenExport, type ExportSourceItem } from "../src/import/bitwarden-export.ts";
import { importBitwardenJson, importFile } from "../src/import/index.ts";
import type { CardItem, IdentityItem, ItemPayload, LoginItem, SshKeyItem } from "../src/items/model.ts";

const t = { createdAt: Date.UTC(2024, 0, 2), updatedAt: Date.UTC(2025, 5, 6) };
const login: LoginItem = {
  type: "login",
  title: "Forum",
  username: "forum-user",
  password: "correct-horse",
  urls: [{ url: "https://forum.example" }, { url: "https://m.forum.example", match: "host" }],
  totp: "otpauth://totp/Forum:u?secret=JBSWY3DPEHPK3PXP",
  note: "line 1\nline 2",
  favorite: true,
  fields: [
    { name: "Security question", kind: "text", value: "blue" },
    { name: "Recovery PIN", kind: "hidden", value: "1234" },
  ],
  folder: "Work",
  ...t,
};
const card: CardItem = {
  type: "card",
  title: "Visa",
  cardholder: "Test Holder",
  number: "4111111111111111",
  brand: "Visa",
  expMonth: "07",
  expYear: "2031",
  cvv: "123",
  pin: "9876",
  ...t,
};
const identity: IdentityItem = {
  type: "identity",
  title: "Me",
  firstName: "Test",
  middleName: "Q",
  lastName: "Person",
  email: "test@example.com",
  phone: "+55 11 5555-0000",
  company: "Example Ltda",
  address1: "Rua Exemplo, 1",
  address2: "apto 2",
  city: "São Paulo",
  state: "SP",
  postalCode: "01000-000",
  country: "BR",
  birthdate: "1990-01-01",
  fields: [{ name: "CPF", kind: "hidden", value: "000.000.000-00" }],
  ...t,
};
const ssh: SshKeyItem = {
  type: "sshKey",
  title: "Server key",
  privateKey: "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----",
  publicKey: "ssh-ed25519 AAAA test",
  fingerprint: "SHA256:abc",
  ...t,
};
const note: ItemPayload = { type: "note", title: "Notes", note: "secret note", ...t };
const wifi: ItemPayload = { type: "wifi", title: "Home Wi-Fi", ssid: "pao-de-queijo", password: "wifi-pass", security: "wpa2", ...t };
const customItem: ItemPayload = {
  type: "custom",
  title: "Locker",
  fields: [{ name: "Combination", kind: "hidden", value: "12-34-56" }],
  ...t,
};

const source: ExportSourceItem[] = [
  { vaultName: "Personal", trashed: false, payload: login },
  { vaultName: "Personal", trashed: false, payload: card },
  { vaultName: "Família", trashed: false, payload: identity },
  { vaultName: "Personal", trashed: false, payload: ssh },
  { vaultName: "Personal", trashed: false, payload: note },
  { vaultName: "Família", trashed: false, payload: wifi },
  { vaultName: "Personal", trashed: false, payload: customItem },
  { vaultName: "Personal", trashed: true, payload: { type: "note", title: "In trash", ...t } },
];

describe("Bitwarden-compatible export", () => {
  const { data, summary } = toBitwardenExport(source);
  const back = importBitwardenJson(JSON.stringify(data));
  const byTitle = (title: string) => back.vaults[0]!.items.find((i) => i.title === title)!;

  it("writes Bitwarden's unencrypted JSON shape", () => {
    expect(data.encrypted).toBe(false);
    expect(data.folders.map((f) => f.name).sort()).toEqual(["Família", "Personal", "Personal/Work"]);
    expect(data.items.map((i) => i.type)).toEqual([1, 3, 4, 5, 2, 2, 2]);
    const l = data.items[0]!;
    expect(l.login).toEqual({
      uris: [
        { match: null, uri: "https://forum.example" },
        { match: null, uri: "https://m.forum.example" },
      ],
      username: "forum-user",
      password: "correct-horse",
      totp: login.totp,
      fido2Credentials: [],
    });
    expect(l.fields).toContainEqual({ name: "Recovery PIN", value: "1234", type: 1, linkedId: null });
    expect(l.creationDate).toBe("2024-01-02T00:00:00.000Z");
    expect(summary).toEqual({ items: 7, trashed: 1, attachments: 0, passkeys: 0, unverified: 0 });
    // the content sniffing of our own importer recognises it as Bitwarden
    return importFile(new TextEncoder().encode(JSON.stringify(data))).then((r) => expect(r.report.source).toBe("bitwarden"));
  });

  it("our Bitwarden importer reads back every mapped field without loss", () => {
    expect(back.report.items).toBe(7);
    expect(byTitle("Forum")).toMatchObject({
      type: "login",
      username: login.username,
      password: login.password,
      totp: login.totp,
      urls: login.urls!.map((u) => ({ url: u.url })),
      note: login.note,
      favorite: true,
      folder: "Personal/Work",
      fields: login.fields,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    });
    expect(byTitle("Visa")).toMatchObject({
      type: "card",
      cardholder: card.cardholder,
      number: card.number,
      brand: card.brand,
      expMonth: card.expMonth,
      expYear: card.expYear,
      cvv: card.cvv,
      fields: [{ name: "PIN", kind: "hidden", value: "9876" }],
    });
    const { type: _t, title: _ti, fields: _f, birthdate: _b, createdAt: _c, updatedAt: _u, ...idFields } = identity;
    expect(byTitle("Me")).toMatchObject({
      type: "identity",
      ...idFields,
      folder: "Família",
      fields: [
        { name: "CPF", kind: "hidden", value: "000.000.000-00" },
        { name: "Birth date", kind: "text", value: "1990-01-01" },
      ],
    });
    expect(byTitle("Server key")).toMatchObject({
      type: "sshKey",
      privateKey: ssh.privateKey,
      publicKey: ssh.publicKey,
      fingerprint: ssh.fingerprint,
    });
    expect(byTitle("Notes")).toMatchObject({ type: "note", note: "secret note" });
    expect(byTitle("Home Wi-Fi")).toMatchObject({
      type: "note",
      fields: [
        { name: "Type", kind: "text", value: "Wi-Fi" },
        { name: "SSID", kind: "text", value: "pao-de-queijo" },
        { name: "Password", kind: "hidden", value: "wifi-pass" },
        { name: "Security", kind: "text", value: "wpa2" },
      ],
    });
    expect(byTitle("Locker")).toMatchObject({ type: "note", fields: customItem.fields });
    expect(back.vaults[0]!.items.find((i) => i.title === "In trash")).toBeUndefined();
  });

  it("counts what Bitwarden's format can't carry", () => {
    const att = { id: "0f8fad5b-d9cb-469f-a165-70867728950e", name: "f", size: 1, mime: "text/plain", key: "k", chunks: 0 };
    const pk = { credentialId: "c", rpId: "x.example", userHandle: "u", userName: "n", algorithm: -7 as const, signCount: 0, createdAt: 0 };
    const r = toBitwardenExport([{ vaultName: "V", trashed: false, payload: { ...login, attachments: [att], passkeys: [pk] } }]);
    expect(r.summary).toMatchObject({ attachments: 1, passkeys: 1 });
    expect(r.data.items[0]!.login!.fido2Credentials).toEqual([]);
  });

  it("leaves out unverified shared vaults unless asked, and counts them", () => {
    // Bitwarden's format has no way to mark them: a round trip would make planted items look like
    // the user's own (crypto-spec §6.2).
    const planted = { type: "login" as const, title: "Planted", password: "x", ...t };
    const mixed = [
      { vaultName: "Personal", trashed: false, payload: note },
      { vaultName: "Family", trashed: false, unverified: true, payload: planted },
      { vaultName: "Family", trashed: true, unverified: true, payload: planted },
    ];
    const r = toBitwardenExport(mixed);
    expect(r.data.items.map((i) => i.name)).toEqual([note.title]);
    expect(r.data.folders.map((f) => f.name)).toEqual(["Personal"]);
    expect(r.summary).toEqual({ items: 1, trashed: 0, attachments: 0, passkeys: 0, unverified: 2 });
    const all = toBitwardenExport(mixed, undefined, { includeUnverified: true });
    expect(all.data.items.map((i) => i.name)).toEqual([note.title, "Planted"]);
    expect(all.summary).toEqual({ items: 2, trashed: 1, attachments: 0, passkeys: 0, unverified: 0 });
  });
});
