///<reference types="svelte" />
;
import type { AliasInfo } from "@paopass/core";
import CopyField from "../components/CopyField.svelte";
import { app, toast } from "../lib/app.svelte.ts";
import { fmtDate, t } from "../lib/i18n.ts";
function $$render() {

  
  
  
  

  const s = $derived(app.session!);
  let domain = $state<string | null>(null);
  let list = $state<AliasInfo[]>([]);
  let prefix = $state("");
  let note = $state("");
  let busy = $state(false);
  let loaded = $state(false);

  async function load() {
    try {
      const r = await s.aliases();
      domain = r.domain;
      list = r.aliases;
    } catch (e) {
      toast(String((e as Error).message ?? e));
    } finally {
      loaded = true;
    }
  }
  load();

  async function create(mode: "random" | "custom") {
    busy = true;
    try {
      const r = await s.createAlias({ mode, prefix: mode === "custom" ? prefix : undefined, note: note || undefined });
      await navigator.clipboard.writeText(r.address).catch(() => {});
      toast(`${r.address} — ${t("Copied — clipboard clears in 30 s")}`);
      prefix = note = "";
      await load();
    } catch (e) {
      toast(String((e as Error).message ?? e));
    } finally {
      busy = false;
    }
  }

  async function toggle(a: AliasInfo) {
    await s.setAliasEnabled(a.address, !a.enabled);
    await load();
  }

  async function remove(a: AliasInfo) {
    if (!confirm(`${t("Delete")} ${a.address}?\n${t("alias.deleteWarn")}`)) return;
    await s.deleteAlias(a.address);
    await load();
  }
;
async () => {

 { svelteHTML.createElement("h1", {});t("E-mail aliases"); }
 { svelteHTML.createElement("p", { "class":`muted`,});t("aliases.explain"); }

if(loaded && !domain){
   { svelteHTML.createElement("div", { "class":`card`,}); { svelteHTML.createElement("p", { "style":`margin:0`,});t("aliases.disabled"); } }
} else if (domain){
   { svelteHTML.createElement("div", { "class":`card stack`,});
     { svelteHTML.createElement("div", { "class":`row wrap`,});
       { svelteHTML.createElement("button", {     "class":`primary`,"disabled":busy,"onclick":() => create("random"),}); t("Random alias"); }
       { svelteHTML.createElement("span", { "class":`muted small`,});t("or"); }
       { svelteHTML.createElement("input", {        "style":`flex:1 1 10rem;width:auto`,"placeholder":t("prefix, e.g. netflix"),"bind:value":prefix,"maxlength":32,});/*Ωignore_startΩ*/() => prefix = __sveltets_2_any(null);/*Ωignore_endΩ*/}
       { svelteHTML.createElement("span", { "class":`mono small muted`,}); domain; }
       { svelteHTML.createElement("button", {   "disabled":busy || !prefix.trim(),"onclick":() => create("custom"),});t("Create"); }
     }
     { svelteHTML.createElement("input", {    "placeholder":t("Where will you use it? (encrypted note)"),"bind:value":note,});/*Ωignore_startΩ*/() => note = __sveltets_2_any(null);/*Ωignore_endΩ*/}
   }

   { svelteHTML.createElement("div", {   "class":`card`,"style":`margin-top:1rem`,});
     { svelteHTML.createElement("table", { "class":`table`,});
       { svelteHTML.createElement("tbody", {});
           for(let a of __sveltets_2_ensureArray(list)){a.address;
           { svelteHTML.createElement("tr", { });!a.enabled;
             { svelteHTML.createElement("td", {}); { svelteHTML.createElement("div", { "class":`row`,});  { const $$_dleiFypoC6C = __sveltets_2_ensureComponent(CopyField); new $$_dleiFypoC6C({ target: __sveltets_2_any(), props: {  "value":a.address,"mono":true,}});} } { svelteHTML.createElement("span", { "class":`small muted`,}); a.destination; } }
             { svelteHTML.createElement("td", { "class":`small muted`,});a.forwarded; t("forwarded");  a.blocked; t("blocked"); { svelteHTML.createElement("br", {});}fmtDate(a.lastForwardedAt); }
             { svelteHTML.createElement("td", { "style":`text-align:right;white-space:nowrap`,});
               { svelteHTML.createElement("button", {   "class":`small`,"onclick":() => toggle(a),});a.enabled ? t("Disable") : t("Enable"); }
               { svelteHTML.createElement("button", {   "class":`small danger`,"onclick":() => remove(a),});t("Delete"); }
             }
           }
        }
           { svelteHTML.createElement("tr", {}); { svelteHTML.createElement("td", { "class":`muted`,});t("No aliases yet"); } }
        
       }
     }
   }
}
};
return { props: {} as Record<string, never>, exports: {}, bindings: __sveltets_$$bindings(''), slots: {}, events: {} }}
const Aliases__SvelteComponent_ = __sveltets_2_fn_component($$render());
/*Ωignore_startΩ*/type Aliases__SvelteComponent_ = ReturnType<typeof Aliases__SvelteComponent_>;
/*Ωignore_endΩ*/export default Aliases__SvelteComponent_;