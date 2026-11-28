///<reference types="svelte" />
;
import { copySecret } from "../lib/clipboard.ts";
import { toast } from "../lib/app.svelte.ts";
import { t } from "../lib/i18n.ts";

;type $$ComponentProps =  { value: string; secret?: boolean; mono?: boolean; href?: string };function $$render() {

  
  
  

  let { value, secret = false, mono = false, href = "" }:/*Ωignore_startΩ*/$$ComponentProps/*Ωignore_endΩ*/ = $props();
  let shown = $state(false);
;
async () => {

 { svelteHTML.createElement("span", {  "class":`val`,});mono || (secret && shown);
  if(secret && !shown){ } else if (href){ { svelteHTML.createElement("a", {    href,"target":`_blank`,"rel":`noopener noreferrer`,});value; }}else{value;}
 }
if(secret){
   { svelteHTML.createElement("button", {     "class":`icon ghost small`,"onclick":() => (shown = !shown),"aria-label":shown ? t("Hide") : t("Show"),});shown ? t("Hide") : t("Show"); }
}
 { svelteHTML.createElement("button", {    "class":`icon ghost small`,"onclick":async () => {
    await copySecret(value);
    toast(t("Copied — clipboard clears in 30 s"));
  },});t("Copy"); }
};
return { props: {} as any as $$ComponentProps, exports: {}, bindings: __sveltets_$$bindings(''), slots: {}, events: {} }}
const CopyField__SvelteComponent_ = __sveltets_2_fn_component($$render());
/*Ωignore_startΩ*/type CopyField__SvelteComponent_ = ReturnType<typeof CopyField__SvelteComponent_>;
/*Ωignore_endΩ*/export default CopyField__SvelteComponent_;