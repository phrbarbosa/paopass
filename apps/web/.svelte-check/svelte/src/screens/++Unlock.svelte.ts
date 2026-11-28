///<reference types="svelte" />
;
import { app, enterVault } from "../lib/app.svelte.ts";
import { t } from "../lib/i18n.ts";
function $$render() {

  
  

  let password = $state("");
  let busy = $state(false);
  let error = $state("");

  async function unlock(ev: Event) {
    ev.preventDefault();
    if (!app.locked) return;
    busy = true;
    error = "";
    try {
      const s = await app.locked.unlock(password);
      password = "";
      enterVault(s);
    } catch {
      error = t("Wrong master password");
    } finally {
      busy = false;
    }
  }

  async function other() {
    if (!confirm(t("Use another account") + "?")) return;
    await app.locked?.forget();
    app.locked = null;
    app.phase = "welcome";
  }
;
async () => {

 { svelteHTML.createElement("div", { "class":`center-screen`,});
   { svelteHTML.createElement("div", { "class":`auth`,});
     { svelteHTML.createElement("div", { "class":`logo`,});  { svelteHTML.createElement("img", {  "src":`/icon.svg`,"alt":"",});}  }
     { svelteHTML.createElement("form", {   "class":`card stack`,"onsubmit":unlock,});
       { svelteHTML.createElement("h2", {});t("Locked"); }
       { svelteHTML.createElement("p", { "class":`muted small`,});app.locked?.email; }
        { svelteHTML.createElement("input", {      "type":`email`,"autocomplete":`username`,"value":app.locked?.email,"hidden":true,"readonly":true,});}
       { svelteHTML.createElement("label", { "class":`field`,});
         { svelteHTML.createElement("span", {});t("Master password"); }
        
         { svelteHTML.createElement("input", {      "type":`password`,"autocomplete":`current-password`,"autofocus":true,"required":true,"bind:value":password,});/*Ωignore_startΩ*/() => password = __sveltets_2_any(null);/*Ωignore_endΩ*/}
       }
      if(error){ { svelteHTML.createElement("p", {   "class":`error`,"role":`alert`,});error; }}
       { svelteHTML.createElement("button", {   "class":`primary`,"disabled":busy,});busy ? t("Working…") : t("Unlock"); }
       { svelteHTML.createElement("button", {     "type":`button`,"class":`ghost small`,"onclick":other,});t("Use another account"); }
     }
   }
 }
};
return { props: {} as Record<string, never>, exports: {}, bindings: __sveltets_$$bindings(''), slots: {}, events: {} }}
const Unlock__SvelteComponent_ = __sveltets_2_fn_component($$render());
/*Ωignore_startΩ*/type Unlock__SvelteComponent_ = ReturnType<typeof Unlock__SvelteComponent_>;
/*Ωignore_endΩ*/export default Unlock__SvelteComponent_;