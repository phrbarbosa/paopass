///<reference types="svelte" />
;
import { generatePassphrase, generatePassword, passphraseEntropy, passwordEntropy } from "@paopass/core";
import CopyField from "./CopyField.svelte";
import { t } from "../lib/i18n.ts";

;type $$ComponentProps =  { onuse?: (pw: string) => void };function $$render() {

  
  
  

  let { onuse }:/*Ωignore_startΩ*/$$ComponentProps/*Ωignore_endΩ*/ = $props();

  let mode = $state<"password" | "passphrase">("password");
  let length = $state(20);
  let lower = $state(true);
  let upper = $state(true);
  let digits = $state(true);
  let symbols = $state(true);
  let avoidAmbiguous = $state(false);
  let words = $state(5);
  let separator = $state("-");
  let capitalize = $state(true);
  let includeNumber = $state(true);
  let nonce = $state(0);

  const value = $derived.by(() => {
    void nonce;
    try {
      return mode === "password"
        ? generatePassword({ length, lower, upper, digits, symbols, avoidAmbiguous })
        : generatePassphrase({ words, separator, capitalize, includeNumber });
    } catch {
      return "";
    }
  });
  const bits = $derived(
    Math.round(mode === "password" ? passwordEntropy({ length, lower, upper, digits, symbols }) : passphraseEntropy({ words, includeNumber })),
  );
;
async () => {

 { svelteHTML.createElement("div", { "class":`stack`,});
   { svelteHTML.createElement("div", { "class":`tabs`,});
     { svelteHTML.createElement("button", {   "onclick":() => (mode = "password"),});mode === "password";t("Random password"); }
     { svelteHTML.createElement("button", {   "onclick":() => (mode = "passphrase"),});mode === "passphrase";t("Passphrase"); }
   }
   { svelteHTML.createElement("div", {   "class":`secret-key`,"style":`text-align:left`,});value; }
   { svelteHTML.createElement("div", { "class":`row wrap`,});
      { const $$_dleiFypoC2C = __sveltets_2_ensureComponent(CopyField); new $$_dleiFypoC2C({ target: __sveltets_2_any(), props: { value,"mono":true,}});}
     { svelteHTML.createElement("span", { "class":`spacer`,}); }
     { svelteHTML.createElement("span", {  "class":`badge`,});bits < 70;bits; t("bits of entropy"); }
     { svelteHTML.createElement("button", { "onclick":() => nonce++,});t("Generate"); }
    if(onuse){ { svelteHTML.createElement("button", {   "class":`primary`,"onclick":() => onuse(value),});t("Use this password"); }}
   }
  if(mode === "password"){
     { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Length"); length; } { svelteHTML.createElement("input", {        "type":`range`,"min":`8`,"max":`64`,"bind:value":length,});/*Ωignore_startΩ*/() => length = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
     { svelteHTML.createElement("div", { "class":`row wrap`,});
       { svelteHTML.createElement("label", { "class":`check`,}); { svelteHTML.createElement("input", {    "type":`checkbox`,"bind:checked":lower,});/*Ωignore_startΩ*/() => lower = __sveltets_2_any(null);/*Ωignore_endΩ*/} t("Lowercase"); }
       { svelteHTML.createElement("label", { "class":`check`,}); { svelteHTML.createElement("input", {    "type":`checkbox`,"bind:checked":upper,});/*Ωignore_startΩ*/() => upper = __sveltets_2_any(null);/*Ωignore_endΩ*/} t("Uppercase"); }
       { svelteHTML.createElement("label", { "class":`check`,}); { svelteHTML.createElement("input", {    "type":`checkbox`,"bind:checked":digits,});/*Ωignore_startΩ*/() => digits = __sveltets_2_any(null);/*Ωignore_endΩ*/} t("Digits"); }
       { svelteHTML.createElement("label", { "class":`check`,}); { svelteHTML.createElement("input", {    "type":`checkbox`,"bind:checked":symbols,});/*Ωignore_startΩ*/() => symbols = __sveltets_2_any(null);/*Ωignore_endΩ*/} t("Symbols"); }
       { svelteHTML.createElement("label", { "class":`check`,}); { svelteHTML.createElement("input", {    "type":`checkbox`,"bind:checked":avoidAmbiguous,});/*Ωignore_startΩ*/() => avoidAmbiguous = __sveltets_2_any(null);/*Ωignore_endΩ*/} t("Avoid ambiguous characters"); }
     }
  }else{
     { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Words"); words; } { svelteHTML.createElement("input", {        "type":`range`,"min":`3`,"max":`12`,"bind:value":words,});/*Ωignore_startΩ*/() => words = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
     { svelteHTML.createElement("div", { "class":`row wrap`,});
       { svelteHTML.createElement("label", {   "class":`field`,"style":`width:6rem`,}); { svelteHTML.createElement("span", {});t("Separator"); } { svelteHTML.createElement("input", {    "maxlength":3,"bind:value":separator,});/*Ωignore_startΩ*/() => separator = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
       { svelteHTML.createElement("label", { "class":`check`,}); { svelteHTML.createElement("input", {    "type":`checkbox`,"bind:checked":capitalize,});/*Ωignore_startΩ*/() => capitalize = __sveltets_2_any(null);/*Ωignore_endΩ*/} t("Capitalize"); }
       { svelteHTML.createElement("label", { "class":`check`,}); { svelteHTML.createElement("input", {    "type":`checkbox`,"bind:checked":includeNumber,});/*Ωignore_startΩ*/() => includeNumber = __sveltets_2_any(null);/*Ωignore_endΩ*/} t("Include a number"); }
     }
  }
 }
};
return { props: {} as any as $$ComponentProps, exports: {}, bindings: __sveltets_$$bindings(''), slots: {}, events: {} }}
const Generator__SvelteComponent_ = __sveltets_2_fn_component($$render());
/*Ωignore_startΩ*/type Generator__SvelteComponent_ = ReturnType<typeof Generator__SvelteComponent_>;
/*Ωignore_endΩ*/export default Generator__SvelteComponent_;