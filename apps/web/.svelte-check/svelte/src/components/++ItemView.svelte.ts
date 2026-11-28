///<reference types="svelte" />
;
import type { DecryptedItem } from "@paopass/core";
import CopyField from "./CopyField.svelte";
import TotpCode from "./TotpCode.svelte";
import { fmtDate, t } from "../lib/i18n.ts";
import { TYPE_ICON, TYPE_LABEL, safeHref } from "../lib/types.ts";
import { app, toast } from "../lib/app.svelte.ts";
;

  type Row = { label: string; value?: string; secret?: boolean; mono?: boolean; href?: string };;
;type $$ComponentProps =  {
    item: DecryptedItem;
    onedit: () => void;
    ontrash: () => void;
    onrestore: () => void;
    ondelete: () => void;
    readonly?: boolean;
  };function $$render() {

  
  
  
  
  
  

  let uploading = $state(false);
  async function attach(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const f = input.files?.[0];
    if (!f) return;
    uploading = true;
    try {
      await app.session!.addAttachment(item.id, { name: f.name, mime: f.type, bytes: new Uint8Array(await f.arrayBuffer()) });
    } catch (err) {
      toast(String((err as Error).message ?? err));
    } finally {
      uploading = false;
      input.value = "";
    }
  }
  async function download(aid: string) {
    try {
      const f = await app.session!.getAttachment(item.id, aid);
      // Always download, never render inline in this origin (an HTML/SVG file could run script).
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([f.bytes as Uint8Array<ArrayBuffer>], { type: "application/octet-stream" }));
      a.download = f.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch (err) {
      toast(String((err as Error).message ?? err));
    }
  }
  const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);

  let { item, onedit, ontrash, onrestore, ondelete, readonly = false }:/*Ωignore_startΩ*/$$ComponentProps/*Ωignore_endΩ*/ = $props();
  const p = $derived(item.payload);

  const rows = $derived.by((): Row[] => {
    const r: Row[] = [];
    const add = (label: string, value: string | undefined, o: Partial<Row> = {}) => value && r.push({ label: t(label), value, ...o });
    switch (p.type) {
      case "login":
        add("Username", p.username);
        add("E-mail", p.email);
        add("Password", p.password, { secret: true });
        for (const u of p.urls ?? []) add("Website", u.url, { href: safeHref(u.url) });
        add("Alias", p.alias);
        break;
      case "card":
        add("Cardholder", p.cardholder);
        add("Card number", p.number, { secret: true, mono: true });
        add("Expiry month", p.expMonth && p.expYear ? `${p.expMonth}/${p.expYear}` : p.expMonth);
        add("Security code", p.cvv, { secret: true });
        add("PIN", p.pin, { secret: true });
        add("Brand", p.brand);
        break;
      case "identity":
        add("Full name", p.fullName ?? ([p.firstName, p.middleName, p.lastName].filter(Boolean).join(" ") || undefined));
        add("E-mail", p.email);
        add("Phone", p.phone);
        add("Birthdate", p.birthdate);
        add("Company", p.company);
        add("Job title", p.jobTitle);
        add("Address", [p.address1, p.address2].filter(Boolean).join(", ") || undefined);
        add("City", p.city);
        add("State", p.state);
        add("Postal code", p.postalCode);
        add("Country", p.country);
        break;
      case "sshKey":
        add("Public key", p.publicKey, { mono: true });
        add("Private key", p.privateKey, { secret: true });
        add("Fingerprint", p.fingerprint, { mono: true });
        break;
      case "wifi":
        add("Network name (SSID)", p.ssid);
        add("Password", p.password, { secret: true });
        add("Security", p.security);
        break;
      case "alias":
        add("Alias address", p.address, { mono: true });
        break;
    }
    return r;
  });
;
async () => {

 { svelteHTML.createElement("article", { "class":`stack`,});
   { svelteHTML.createElement("header", { "class":`row`,});
     { svelteHTML.createElement("span", { "style":`font-size:1.6rem`,});TYPE_ICON[p.type]; }
     { svelteHTML.createElement("div", { "style":`min-width:0`,});
       { svelteHTML.createElement("h2", { "style":`margin:0;overflow-wrap:anywhere`,});p.title || "—"; if(p.favorite){ { svelteHTML.createElement("span", { "title":t("Favorite"),});  }} }
       { svelteHTML.createElement("span", { "class":`muted small`,});t(TYPE_LABEL[p.type]);p.folder ? ` · ${p.folder}` : ""; }
     }
     { svelteHTML.createElement("span", { "class":`spacer`,}); }
    if(!readonly){
      if(item.trashed){
         { svelteHTML.createElement("button", { "onclick":onrestore,});t("Restore"); }
         { svelteHTML.createElement("button", {   "class":`danger`,"onclick":ondelete,});t("Delete forever"); }
      }else{
         { svelteHTML.createElement("button", {   "class":`primary`,"onclick":onedit,});t("Edit"); }
         { svelteHTML.createElement("button", {     "class":`danger`,"onclick":ontrash,"aria-label":t("Move to trash"),});  }
      }
    }
   }

   { svelteHTML.createElement("dl", { "class":`kv card`,});
       for(let r of __sveltets_2_ensureArray(rows)){r.label + r.value;
       { svelteHTML.createElement("dt", {});r.label; }
       { svelteHTML.createElement("dd", {}); { const $$_dleiFypoC3C = __sveltets_2_ensureComponent(CopyField); new $$_dleiFypoC3C({ target: __sveltets_2_any(), props: {        "value":r.value!,"secret":r.secret,"mono":r.mono,"href":r.href,}});} }
    }
    if(p.type === "login" && p.totp){
       { svelteHTML.createElement("dt", {});t("One-time code (TOTP)"); }
       { svelteHTML.createElement("dd", {}); { const $$_edoCptoT3C = __sveltets_2_ensureComponent(TotpCode); new $$_edoCptoT3C({ target: __sveltets_2_any(), props: {  "uri":p.totp,}});} }
    }
        for(let f of __sveltets_2_ensureArray(p.fields ?? [])){let i = 1;i;
       { svelteHTML.createElement("dt", {});f.name; }
       { svelteHTML.createElement("dd", {});
        if(f.kind === "totp"){ { const $$_edoCptoT3C = __sveltets_2_ensureComponent(TotpCode); new $$_edoCptoT3C({ target: __sveltets_2_any(), props: {  "uri":f.value,}});}}else{ { const $$_dleiFypoC3C = __sveltets_2_ensureComponent(CopyField); new $$_dleiFypoC3C({ target: __sveltets_2_any(), props: {      "value":f.value,"secret":f.kind === "hidden","href":f.kind === "url" ? safeHref(f.value) : "",}});}}
       }
    }
    if(rows.length === 0 && !(p.fields ?? []).length && !(p.type === "login" && p.totp)){
       { svelteHTML.createElement("dt", { "class":`muted`,});  } { svelteHTML.createElement("dd", {}); }
    }
   }

  if(p.type === "login" && p.passkeys?.length){
     { svelteHTML.createElement("section", { "class":`card stack`,});
       { svelteHTML.createElement("h3", {});t("Passkeys"); }
         for(let pk of __sveltets_2_ensureArray(p.passkeys)){pk.credentialId;
         { svelteHTML.createElement("div", { "class":`row wrap small`,});
           { svelteHTML.createElement("span", { "class":`mono`,});pk.rpId; } { svelteHTML.createElement("span", { "class":`muted`,});pk.userName; }
          if(!pk.privateKey){ { svelteHTML.createElement("span", { "class":`badge warn`,});t("passkey.reference"); }}
         }
      }
     }
  }

  if((p.attachments ?? []).length || (!readonly && !item.trashed)){
     { svelteHTML.createElement("section", { "class":`card stack`,});
       { svelteHTML.createElement("div", { "class":`row`,}); { svelteHTML.createElement("h3", { "style":`margin:0`,});t("Attachments"); } { svelteHTML.createElement("span", { "class":`spacer`,}); }
        if(!readonly && !item.trashed){
           { svelteHTML.createElement("label", {  "class":`btn small`,});uploading;uploading ? t("Working…") : `+ ${t("Attach file")}`; { svelteHTML.createElement("input", {      "type":`file`,"hidden":true,"disabled":uploading,"onchange":attach,});} }
        }
       }
         for(let a of __sveltets_2_ensureArray(p.attachments ?? [])){a.id;
         { svelteHTML.createElement("div", { "class":`row small`,});
           { svelteHTML.createElement("span", {});  } { svelteHTML.createElement("span", {   "class":`spacer`,"style":`overflow-wrap:anywhere`,});a.name; } { svelteHTML.createElement("span", { "class":`muted`,});fmtSize(a.size); }
           { svelteHTML.createElement("button", {   "class":`small`,"onclick":() => download(a.id),});t("Download"); }
          if(!readonly){ { svelteHTML.createElement("button", {   "class":`small danger`,"onclick":() => confirm(`${t("Delete")} ${a.name}?`) && app.session!.removeAttachment(item.id, a.id).catch((e) => toast(String(e.message ?? e))),});  }}
         }
      }
     }
  }

  if(p.note){
     { svelteHTML.createElement("section", { "class":`card`,});
       { svelteHTML.createElement("h3", {});t("Notes"); }
       { svelteHTML.createElement("p", { "style":`white-space:pre-wrap;overflow-wrap:anywhere;margin:0`,});p.note; }
     }
  }

   { svelteHTML.createElement("p", { "class":`muted small`,});t("Created"); fmtDate(p.createdAt);  t("Updated"); fmtDate(p.updatedAt);p.importedFrom ? ` · ${p.importedFrom}` : ""; }
 }
};
return { props: {} as any as $$ComponentProps, exports: {}, bindings: __sveltets_$$bindings(''), slots: {}, events: {} }}
const ItemView__SvelteComponent_ = __sveltets_2_fn_component($$render());
/*Ωignore_startΩ*/type ItemView__SvelteComponent_ = ReturnType<typeof ItemView__SvelteComponent_>;
/*Ωignore_endΩ*/export default ItemView__SvelteComponent_;