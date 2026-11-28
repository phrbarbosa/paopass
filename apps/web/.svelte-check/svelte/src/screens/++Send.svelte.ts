///<reference types="svelte" />
;
import CopyField from "../components/CopyField.svelte";
import { app, toast } from "../lib/app.svelte.ts";
import { fmtDate, t } from "../lib/i18n.ts";
function $$render() {

  
  
  

  const s = $derived(app.session!);
  let title = $state("");
  let text = $state("");
  let password = $state("");
  let hours = $state(24);
  let maxViews = $state(1);
  let busy = $state(false);
  let link = $state("");
  let list = $state<{ id: string; maxViews: number; views: number; expiresAt: number; hasPassword: number }[]>([]);

  async function load() {
    list = (await s.listSends()).sends;
  }
  load().catch(() => {});

  async function create(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    try {
      link = await s.createSend({ text, title: title || undefined, password: password || undefined, maxViews, expiresInHours: hours, origin: location.origin });
      text = title = password = "";
      await load();
    } catch (err) {
      toast(String((err as Error).message ?? err));
    } finally {
      busy = false;
    }
  }
;
async () => {

 { svelteHTML.createElement("h1", {});  }
 { svelteHTML.createElement("p", { "class":`muted`,});t("send.explain"); }
 { svelteHTML.createElement("form", {   "class":`card stack`,"onsubmit":create,});
   { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Title"); } { svelteHTML.createElement("input", {    "bind:value":title,"maxlength":100,});/*Ωignore_startΩ*/() => title = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
   { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Text"); } { svelteHTML.createElement("textarea", {   "required":true,"bind:value":text,"maxlength":20000,});/*Ωignore_startΩ*/() => text = __sveltets_2_any(null);/*Ωignore_endΩ*/ } }
   { svelteHTML.createElement("div", { "class":`row wrap`,});
     { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Expires in"); }
       { svelteHTML.createElement("select", { "bind:value":hours,});/*Ωignore_startΩ*/() => hours = __sveltets_2_any(null);/*Ωignore_endΩ*/ { svelteHTML.createElement("option", { "value":1,});  } { svelteHTML.createElement("option", { "value":24,});  } { svelteHTML.createElement("option", { "value":168,});  } { svelteHTML.createElement("option", { "value":720,});  } } }
     { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Max views"); }
       { svelteHTML.createElement("select", { "bind:value":maxViews,});/*Ωignore_startΩ*/() => maxViews = __sveltets_2_any(null);/*Ωignore_endΩ*/ { svelteHTML.createElement("option", { "value":1,});  } { svelteHTML.createElement("option", { "value":3,});  } { svelteHTML.createElement("option", { "value":10,});  } } }
     { svelteHTML.createElement("label", {   "class":`field`,"style":`flex:1 1 12rem`,}); { svelteHTML.createElement("span", {});t("Password (optional)"); } { svelteHTML.createElement("input", {      "type":`password`,"autocomplete":`new-password`,"bind:value":password,});/*Ωignore_startΩ*/() => password = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
   }
   { svelteHTML.createElement("button", {   "class":`primary`,"disabled":busy,});busy ? t("Working…") : t("Create link"); }
  if(link){
     { svelteHTML.createElement("div", { "class":`row`,});  { const $$_dleiFypoC2C = __sveltets_2_ensureComponent(CopyField); new $$_dleiFypoC2C({ target: __sveltets_2_any(), props: {  "value":link,"mono":true,}});} }
     { svelteHTML.createElement("p", { "class":`muted small`,});t("send.linkNote"); }
  }
 }

if(list.length){
   { svelteHTML.createElement("div", {   "class":`card`,"style":`margin-top:1rem`,});
     { svelteHTML.createElement("table", { "class":`table small`,});
       { svelteHTML.createElement("tbody", {});
           for(let x of __sveltets_2_ensureArray(list)){x.id;
           { svelteHTML.createElement("tr", {});
             { svelteHTML.createElement("td", { "class":`mono`,});x.id.slice(0, 8); if(x.hasPassword){ } }
             { svelteHTML.createElement("td", {});x.views; x.maxViews;  t("expires"); fmtDate(x.expiresAt); }
             { svelteHTML.createElement("td", { "style":`text-align:right`,}); { svelteHTML.createElement("button", {   "class":`danger small`,"onclick":async () => { await s.deleteSend(x.id); await load(); },});t("Delete"); } }
           }
        }
       }
     }
   }
}
};
return { props: {} as Record<string, never>, exports: {}, bindings: __sveltets_$$bindings(''), slots: {}, events: {} }}
const Send__SvelteComponent_ = __sveltets_2_fn_component($$render());
/*Ωignore_startΩ*/type Send__SvelteComponent_ = ReturnType<typeof Send__SvelteComponent_>;
/*Ωignore_endΩ*/export default Send__SvelteComponent_;