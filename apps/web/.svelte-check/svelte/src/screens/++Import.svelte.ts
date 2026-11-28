///<reference types="svelte" />
;
import { ImportError, importFile, type ImportResult } from "@paopass/core";
import { app, toast } from "../lib/app.svelte.ts";
import { t } from "../lib/i18n.ts";
import { decryptPgp } from "../lib/platform.ts";

;type $$ComponentProps =  { ondone: () => void };function $$render() {

  
  
  
  

  let { ondone }:/*Ωignore_startΩ*/$$ComponentProps/*Ωignore_endΩ*/ = $props();

  let bytes = $state<Uint8Array | null>(null);
  let fileName = $state("");
  let passphrase = $state("");
  let needsPass = $state(false);
  let result = $state<ImportResult | null>(null);
  let error = $state("");
  let busy = $state(false);
  let mode = $state<"separate" | "merge">("separate");
  let target = $state(app.session?.personalVaultId ?? "");
  let progress = $state(0);
  const total = $derived(result?.report.items ?? 0);
  const vaults = $derived.by(() => {
    void app.rev;
    return app.session?.vaults().filter((v) => v.role !== "read") ?? [];
  });

  async function pick(e: Event) {
    const f = (e.currentTarget as HTMLInputElement).files?.[0];
    if (!f) return;
    fileName = f.name;
    bytes = new Uint8Array(await f.arrayBuffer());
    passphrase = "";
    needsPass = false;
    await parse();
  }

  async function parse() {
    if (!bytes) return;
    error = "";
    result = null;
    busy = true;
    try {
      result = await importFile(bytes, "auto", { decryptPgp, passphrase: passphrase || undefined });
    } catch (e) {
      if (e instanceof ImportError && (e.code === "encrypted" || e.code === "bad_password")) {
        needsPass = true;
        error = e.code === "bad_password" ? e.message : "";
      } else error = String((e as Error).message ?? e);
    } finally {
      busy = false;
    }
  }

  async function run() {
    if (!result || !app.session) return;
    busy = true;
    try {
      const r = await app.session.importResult(result, { mode, targetVaultId: target, onProgress: (d) => (progress = d) });
      toast(t("Imported {n} items", { n: r.created }));
      bytes = null;
      result = null;
      ondone();
    } catch (e) {
      error = String((e as Error).message ?? e);
    } finally {
      busy = false;
    }
  }
;
async () => {

 { svelteHTML.createElement("h1", {});t("import.title"); }
 { svelteHTML.createElement("p", { "class":`muted`,});t("import.explain"); }

 { svelteHTML.createElement("div", { "class":`card stack`,});
   { svelteHTML.createElement("label", { "class":`field`,});
     { svelteHTML.createElement("span", {});t("Choose file"); }
     { svelteHTML.createElement("input", {      "type":`file`,"accept":`.zip,.json,.csv,.pgp,application/zip,application/json,text/csv`,"onchange":pick,});}
   }

  if(needsPass){
     { svelteHTML.createElement("form", {   "class":`stack`,"onsubmit":(e) => { e.preventDefault(); void parse(); },});
       { svelteHTML.createElement("p", { "class":`small`,});t("This export is encrypted. Enter the passphrase you chose when exporting."); }
       { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Export passphrase"); } { svelteHTML.createElement("input", {      "type":`password`,"autocomplete":`off`,"bind:value":passphrase,});/*Ωignore_startΩ*/() => passphrase = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
       { svelteHTML.createElement("button", {   "class":`primary`,"disabled":busy || !passphrase,});busy ? t("Working…") : t("Continue"); }
     }
  }

  if(error){ { svelteHTML.createElement("p", {   "class":`error`,"role":`alert`,});error; }}

  if(result){
     { svelteHTML.createElement("div", { "class":`stack`,});
       { svelteHTML.createElement("h2", {});fileName; }
       { svelteHTML.createElement("p", {});
         { svelteHTML.createElement("b", {});result.report.items; } t("items");   { svelteHTML.createElement("b", {});result.report.vaults; } t("vaults");
        if(result.report.trashed){ result.report.trashed; t("in trash");}
       }
       { svelteHTML.createElement("div", { "class":`row wrap`,});
           for(let [ty, n] of __sveltets_2_ensureArray(Object.entries(result.report.byType))){ty; { svelteHTML.createElement("span", { "class":`badge`,});ty; n; }}
       }
      if(result.report.warnings.length){
         { svelteHTML.createElement("div", {});
           { svelteHTML.createElement("h3", {});t("Warnings"); }
           { svelteHTML.createElement("ul", { "class":`small`,});   for(let w of __sveltets_2_ensureArray(result.report.warnings)){w; { svelteHTML.createElement("li", {});w; }} }
         }
      }
       { svelteHTML.createElement("label", { "class":`check`,}); { svelteHTML.createElement("input", {     "type":`radio`,"value":`separate`,});mode = __sveltets_2_any(null);} t("Keep the original vaults"); result.vaults.map((v) => v.name).join(", ");  }
       { svelteHTML.createElement("label", { "class":`check`,});
         { svelteHTML.createElement("input", {     "type":`radio`,"value":`merge`,});mode = __sveltets_2_any(null);} t("Put everything in");
         { svelteHTML.createElement("select", {     "bind:value":target,"style":`width:auto`,"disabled":mode !== "merge",});/*Ωignore_startΩ*/() => target = __sveltets_2_any(null);/*Ωignore_endΩ*/
             for(let v of __sveltets_2_ensureArray(vaults)){v.id; { svelteHTML.createElement("option", { "value":v.id,});v.name; }}
         }
       }
      if(busy && total){ { svelteHTML.createElement("progress", {     "max":total,"value":progress,"style":`width:100%`,}); }}
       { svelteHTML.createElement("button", {     "class":`primary`,"disabled":busy,"onclick":run,});busy ? t("Working…") : t("Import {n} items", { n: result.report.items }); }
     }
  }
 }
};
return { props: {} as any as $$ComponentProps, exports: {}, bindings: __sveltets_$$bindings(''), slots: {}, events: {} }}
const Import__SvelteComponent_ = __sveltets_2_fn_component($$render());
/*Ωignore_startΩ*/type Import__SvelteComponent_ = ReturnType<typeof Import__SvelteComponent_>;
/*Ωignore_endΩ*/export default Import__SvelteComponent_;