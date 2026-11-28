///<reference types="svelte" />
;
import { parseTotp, totp } from "@paopass/core";
import { onDestroy } from "svelte";
import { copySecret } from "../lib/clipboard.ts";
import { toast } from "../lib/app.svelte.ts";
import { t } from "../lib/i18n.ts";

;type $$ComponentProps =  { uri: string };function $$render() {

  
  
  
  
  

  let { uri }:/*Ωignore_startΩ*/$$ComponentProps/*Ωignore_endΩ*/ = $props();
  let code = $state("");
  let remaining = $state(0);
  let period = $state(30);
  let error = $state("");

  async function tick() {
    try {
      const p = parseTotp(uri);
      period = p.period;
      const r = await totp(p);
      code = r.code;
      remaining = r.remaining;
      error = "";
    } catch (e) {
      error = String((e as Error).message);
    }
  }
  tick();
  const h = setInterval(tick, 1000);
  onDestroy(() => clearInterval(h));
  const pretty = $derived(code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code.length === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : code);
;
async () => {

if(error){
   { svelteHTML.createElement("span", { "class":`error small`,});error; }
}else{
   { svelteHTML.createElement("span", {   "class":`val mono`,"style":`font-size:1.15rem;letter-spacing:.06em`,});pretty; }
   { svelteHTML.createElement("svg", {       "width":`18`,"height":`18`,"viewBox":`0 0 36 36`,"aria-label":`${remaining}s`,});
     { svelteHTML.createElement("circle", {            "cx":`18`,"cy":`18`,"r":`15`,"fill":`none`,"stroke":`var(--line)`,"stroke-width":`4`,});}
     { svelteHTML.createElement("circle", {                  "cx":`18`,"cy":`18`,"r":`15`,"fill":`none`,"stroke":remaining <= 5 ? "var(--danger)" : "var(--accent)","stroke-width":`4`,"stroke-dasharray":`94.2`,"stroke-dashoffset":94.2 * (1 - remaining / period),"transform":`rotate(-90 18 18)`,});}
   }
   { svelteHTML.createElement("button", {   "class":`icon ghost small`,"onclick":async () => { await copySecret(code); toast(t("Copied — clipboard clears in 30 s")); },});t("Copy"); }
}
};
return { props: {} as any as $$ComponentProps, exports: {}, bindings: __sveltets_$$bindings(''), slots: {}, events: {} }}
const TotpCode__SvelteComponent_ = __sveltets_2_fn_component($$render());
/*Ωignore_startΩ*/type TotpCode__SvelteComponent_ = ReturnType<typeof TotpCode__SvelteComponent_>;
/*Ωignore_endΩ*/export default TotpCode__SvelteComponent_;