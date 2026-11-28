///<reference types="svelte" />
;
import { ITEM_TYPES, parseTotp, type CustomField, type ItemPayload, type ItemType } from "@paopass/core";
import { untrack } from "svelte";
import Generator from "./Generator.svelte";
import { t } from "../lib/i18n.ts";
import { TYPE_ICON, TYPE_LABEL, blank } from "../lib/types.ts";

;type $$ComponentProps =  {
    initial: ItemPayload;
    isNew: boolean;
    vaults: { id: string; name: string; writable: boolean }[];
    vaultId: string;
    onsave: (p: ItemPayload) => Promise<void>;
    oncancel: () => void;
  };function $$render() {

  
  
  
  
  

  let { initial, isNew, vaults, vaultId = $bindable(), onsave, oncancel }:/*Ωignore_startΩ*/$$ComponentProps/*Ωignore_endΩ*/ = $props()/*Ωignore_startΩ*/;vaultId;/*Ωignore_endΩ*/;

  // Work on a deep copy so Cancel really cancels.
  let p = $state<any>(untrack(() => structuredClone($state.snapshot(initial))));
  let showGen = $state(false);
  let busy = $state(false);
  let error = $state("");
  const totpError = $derived.by(() => {
    if (p.type !== "login" || !p.totp) return "";
    try {
      parseTotp(p.totp);
      return "";
    } catch (e) {
      return String((e as Error).message);
    }
  });

  function changeType(type: ItemType) {
    const b = blank(type) as any;
    p = { ...b, title: p.title, note: p.note, fields: p.fields, favorite: p.favorite, folder: p.folder };
  }

  function addField() {
    p.fields = [...(p.fields ?? []), { name: "", kind: "text", value: "" } satisfies CustomField];
  }

  async function save(ev: Event) {
    ev.preventDefault();
    if (totpError) return;
    busy = true;
    error = "";
    try {
      const out = $state.snapshot(p) as any;
      if (out.urls) out.urls = out.urls.filter((u: { url: string }) => u.url.trim());
      if (out.fields) out.fields = out.fields.filter((f: CustomField) => f.name.trim() || f.value.trim());
      for (const k of Object.keys(out)) if (out[k] === "" || (Array.isArray(out[k]) && out[k].length === 0)) delete out[k];
      if (out.type === "login" && initial.type === "login" && out.password !== initial.password) out.passwordUpdatedAt = Date.now();
      out.title ||= "Untitled";
      await onsave(out as ItemPayload);
    } catch (e) {
      error = String((e as Error).message ?? e);
    } finally {
      busy = false;
    }
  }

  const text = (label: string, key: string, o: { type?: string; mono?: boolean; auto?: string } = {}) => ({ label, key, ...o });
  const FIELDS: Record<ItemType, ReturnType<typeof text>[]> = {
    login: [text("Username", "username", { auto: "off" }), text("E-mail", "email", { type: "email" })],
    note: [],
    card: [
      text("Cardholder", "cardholder"),
      text("Card number", "number", { mono: true }),
      text("Expiry month", "expMonth"),
      text("Expiry year", "expYear"),
      text("Security code", "cvv", { type: "password" }),
      text("PIN", "pin", { type: "password" }),
      text("Brand", "brand"),
    ],
    identity: [
      text("Full name", "fullName"),
      text("First name", "firstName"),
      text("Last name", "lastName"),
      text("E-mail", "email", { type: "email" }),
      text("Phone", "phone", { type: "tel" }),
      text("Birthdate", "birthdate", { type: "date" }),
      text("Company", "company"),
      text("Job title", "jobTitle"),
      text("Address", "address1"),
      text("City", "city"),
      text("State", "state"),
      text("Postal code", "postalCode"),
      text("Country", "country"),
    ],
    sshKey: [text("Public key", "publicKey", { mono: true }), text("Fingerprint", "fingerprint", { mono: true })],
    wifi: [text("Network name (SSID)", "ssid"), text("Password", "password", { type: "password" }), text("Security", "security")],
    alias: [text("Alias address", "address", { type: "email", mono: true })],
    custom: [],
  };
;
async () => {

 { svelteHTML.createElement("form", {   "class":`stack`,"onsubmit":save,});
   { svelteHTML.createElement("div", { "class":`row wrap`,});
    if(isNew){
       { svelteHTML.createElement("select", {       "aria-label":t("Type"),"value":p.type,"onchange":(e) => changeType((e.currentTarget as HTMLSelectElement).value as ItemType),"style":`width:auto`,});
           for(let ty of __sveltets_2_ensureArray(ITEM_TYPES.filter((x) => x !== "alias"))){ty; { svelteHTML.createElement("option", { "value":ty,});TYPE_ICON[ty]; t(TYPE_LABEL[ty]); }}
       }
    }
    if(vaults.length > 1){
       { svelteHTML.createElement("select", {       "aria-label":t("Vaults"),"bind:value":vaultId,"disabled":!isNew,"style":`width:auto`,});/*Ωignore_startΩ*/() => vaultId = __sveltets_2_any(null);/*Ωignore_endΩ*/
           for(let v of __sveltets_2_ensureArray(vaults.filter((v) => v.writable))){v.id; { svelteHTML.createElement("option", { "value":v.id,});v.name; }}
       }
    }
     { svelteHTML.createElement("span", { "class":`spacer`,}); }
     { svelteHTML.createElement("label", { "class":`check`,}); { svelteHTML.createElement("input", {    "type":`checkbox`,"bind:checked":p.favorite,});/*Ωignore_startΩ*/() => p.favorite = __sveltets_2_any(null);/*Ωignore_endΩ*/}  t("Favorite"); }
   }

   { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Title"); } { svelteHTML.createElement("input", {  "required":true,"bind:value":p.title,});/*Ωignore_startΩ*/() => p.title = __sveltets_2_any(null);/*Ωignore_endΩ*/} }

     for(let f of __sveltets_2_ensureArray(FIELDS[p.type as ItemType])){f.key;
     { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t(f.label); } { svelteHTML.createElement("input", {         "type":f.type ?? "text","autocomplete":`off`,"spellcheck":`false`,"bind:value":p[f.key],});f.mono;/*Ωignore_startΩ*/() => p[f.key] = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
  }

  if(p.type === "login"){
     { svelteHTML.createElement("label", { "class":`field`,});
       { svelteHTML.createElement("span", {});t("Password"); }
       { svelteHTML.createElement("div", { "class":`row`,});
         { svelteHTML.createElement("input", {          "type":`text`,"class":`mono`,"autocomplete":`off`,"spellcheck":`false`,"bind:value":p.password,});/*Ωignore_startΩ*/() => p.password = __sveltets_2_any(null);/*Ωignore_endΩ*/}
         { svelteHTML.createElement("button", {   "type":`button`,"onclick":() => (showGen = !showGen),});t("Generate"); }
       }
     }
    if(showGen){
       { svelteHTML.createElement("div", { "class":`card`,}); { const $$_rotareneG2C = __sveltets_2_ensureComponent(Generator); new $$_rotareneG2C({ target: __sveltets_2_any(), props: {  "onuse":(pw) => { p.password = pw; showGen = false; },}});} }
    }
     { svelteHTML.createElement("fieldset", {   "class":`stack`,"style":`border:none;padding:0;margin:0`,});
       { svelteHTML.createElement("legend", {   "class":`small muted`,"style":`margin-bottom:.3rem`,});t("Websites"); }
          for(let u of __sveltets_2_ensureArray(p.urls ?? [])){let i = 1;i;
         { svelteHTML.createElement("div", { "class":`row`,});
           { svelteHTML.createElement("input", {        "type":`url`,"inputmode":`url`,"placeholder":`https://`,"bind:value":u.url,});/*Ωignore_startΩ*/() => u.url = __sveltets_2_any(null);/*Ωignore_endΩ*/}
           { svelteHTML.createElement("button", {       "type":`button`,"class":`ghost`,"onclick":() => (p.urls = p.urls.filter((_: unknown, j: number) => j !== i)),"aria-label":t("Delete"),});  }
         }
      }
       { svelteHTML.createElement("button", {       "type":`button`,"class":`ghost small`,"style":`align-self:flex-start`,"onclick":() => (p.urls = [...(p.urls ?? []), { url: "" }]),}); t("Add website"); }
     }
     { svelteHTML.createElement("label", { "class":`field`,});
       { svelteHTML.createElement("span", {});t("One-time code (TOTP)"); }
       { svelteHTML.createElement("input", {          "class":`mono`,"placeholder":t("TOTP secret or otpauth:// URI"),"autocomplete":`off`,"spellcheck":`false`,"bind:value":p.totp,});/*Ωignore_startΩ*/() => p.totp = __sveltets_2_any(null);/*Ωignore_endΩ*/}
      if(totpError){ { svelteHTML.createElement("span", { "class":`error`,});totpError; }}
     }
  }

  if(p.type === "sshKey"){
     { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Private key"); } { svelteHTML.createElement("textarea", {     "class":`mono`,"spellcheck":`false`,"bind:value":p.privateKey,});/*Ωignore_startΩ*/() => p.privateKey = __sveltets_2_any(null);/*Ωignore_endΩ*/ } }
  }

   { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Notes"); } { svelteHTML.createElement("textarea", { "bind:value":p.note,});/*Ωignore_startΩ*/() => p.note = __sveltets_2_any(null);/*Ωignore_endΩ*/ } }
   { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Folder"); } { svelteHTML.createElement("input", {  "bind:value":p.folder,});/*Ωignore_startΩ*/() => p.folder = __sveltets_2_any(null);/*Ωignore_endΩ*/} }

   { svelteHTML.createElement("fieldset", {   "class":`stack`,"style":`border:none;padding:0;margin:0`,});
     { svelteHTML.createElement("legend", {   "class":`small muted`,"style":`margin-bottom:.3rem`,});t("Custom fields"); }
        for(let f of __sveltets_2_ensureArray(p.fields ?? [])){let i = 1;i;
       { svelteHTML.createElement("div", { "class":`row wrap`,});
         { svelteHTML.createElement("input", {      "style":`flex:1 1 8rem`,"placeholder":t("Field name"),"bind:value":f.name,});/*Ωignore_startΩ*/() => f.name = __sveltets_2_any(null);/*Ωignore_endΩ*/}
         { svelteHTML.createElement("select", {   "style":`width:auto`,"bind:value":f.kind,});/*Ωignore_startΩ*/() => f.kind = __sveltets_2_any(null);/*Ωignore_endΩ*/
           { svelteHTML.createElement("option", { "value":`text`,});  } { svelteHTML.createElement("option", { "value":`hidden`,});  } { svelteHTML.createElement("option", { "value":`totp`,});  }
           { svelteHTML.createElement("option", { "value":`url`,});  } { svelteHTML.createElement("option", { "value":`email`,});  } { svelteHTML.createElement("option", { "value":`phone`,});  } { svelteHTML.createElement("option", { "value":`date`,});  }
         }
         { svelteHTML.createElement("input", {       "style":`flex:2 1 10rem`,"placeholder":t("Value"),"bind:value":f.value,});f.kind === "hidden" || f.kind === "totp";/*Ωignore_startΩ*/() => f.value = __sveltets_2_any(null);/*Ωignore_endΩ*/}
         { svelteHTML.createElement("button", {       "type":`button`,"class":`ghost`,"onclick":() => (p.fields = p.fields.filter((_: unknown, j: number) => j !== i)),"aria-label":t("Delete"),});  }
       }
    }
     { svelteHTML.createElement("button", {       "type":`button`,"class":`ghost small`,"style":`align-self:flex-start`,"onclick":addField,}); t("Add field"); }
   }

  if(error){ { svelteHTML.createElement("p", {   "class":`error`,"role":`alert`,});error; }}
   { svelteHTML.createElement("div", { "class":`row`,});
     { svelteHTML.createElement("span", { "class":`spacer`,}); }
     { svelteHTML.createElement("button", {   "type":`button`,"onclick":oncancel,});t("Cancel"); }
     { svelteHTML.createElement("button", {   "class":`primary`,"disabled":busy,});busy ? t("Working…") : t("Save"); }
   }
 }
};
return { props: {} as any as $$ComponentProps, exports: {}, bindings: __sveltets_$$bindings('vaultId'), slots: {}, events: {} }}
const ItemEdit__SvelteComponent_ = __sveltets_2_fn_component($$render());
/*Ωignore_startΩ*/type ItemEdit__SvelteComponent_ = ReturnType<typeof ItemEdit__SvelteComponent_>;
/*Ωignore_endΩ*/export default ItemEdit__SvelteComponent_;