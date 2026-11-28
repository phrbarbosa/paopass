///<reference types="svelte" />
;
import { findReused, pwnedCount, quickStrength } from "@paopass/core";
import { app } from "../lib/app.svelte.ts";
import { t } from "../lib/i18n.ts";
import { TYPE_ICON } from "../lib/types.ts";

;type $$ComponentProps =  { onopen: (id: string) => void };function $$render() {

  
  
  
  

  let { onopen }:/*Ωignore_startΩ*/$$ComponentProps/*Ωignore_endΩ*/ = $props();

  const items = $derived.by(() => {
    void app.rev;
    return (app.session?.items() ?? []).filter((i) => !i.trashed);
  });
  const withPw = $derived(items.filter((i) => (i.payload.type === "login" || i.payload.type === "wifi") && i.payload.password));
  const weak = $derived(withPw.filter((i) => quickStrength((i.payload as { password: string }).password) <= 1));
  const reused = $derived(findReused(items));
  const reusedCount = $derived(new Map(reused.flatMap((g) => g.map((id) => [id, g.length] as const))));

  let breached = $state(new Map<string, number>());
  let checking = $state(false);
  let checked = $state(0);
  let error = $state("");

  async function check() {
    checking = true;
    error = "";
    checked = 0;
    const out = new Map<string, number>();
    const cache = new Map<string, number>();
    try {
      for (const i of withPw) {
        const pw = (i.payload as { password: string }).password;
        if (!cache.has(pw)) cache.set(pw, await pwnedCount(pw));
        const n = cache.get(pw)!;
        if (n > 0) out.set(i.id, n);
        checked++;
      }
      breached = out;
    } catch (e) {
      error = String((e as Error).message ?? e);
    } finally {
      checking = false;
    }
  }

  const rows = $derived(
    withPw
      .map((i) => ({ i, weak: weak.includes(i), reused: reusedCount.get(i.id) ?? 0, breached: breached.get(i.id) ?? 0 }))
      .filter((r) => r.weak || r.reused || r.breached)
      .sort((a, b) => b.breached - a.breached || b.reused - a.reused),
  );
;
async () => {

 { svelteHTML.createElement("h1", {});t("Password health"); }
 { svelteHTML.createElement("div", { "class":`row wrap`,});
   { svelteHTML.createElement("span", { "class":`badge danger`,});t("Breached"); breached.size; }
   { svelteHTML.createElement("span", { "class":`badge warn`,});t("Reused"); reusedCount.size; }
   { svelteHTML.createElement("span", { "class":`badge warn`,});t("Weak"); weak.length; }
   { svelteHTML.createElement("span", { "class":`spacer`,}); }
   { svelteHTML.createElement("button", {     "class":`primary`,"disabled":checking,"onclick":check,});checking ? `${checked}/${withPw.length}` : t("Check breaches"); }
 }
 { svelteHTML.createElement("p", { "class":`muted small`,});t("health.explain"); }
if(error){ { svelteHTML.createElement("p", { "class":`error`,});error; }}

 { svelteHTML.createElement("div", { "class":`card`,});
  if(rows.length === 0){
     { svelteHTML.createElement("p", {   "class":`muted`,"style":`margin:0`,}); t("All good"); }
  }else{
     { svelteHTML.createElement("table", { "class":`table`,});
       { svelteHTML.createElement("tbody", {});
           for(let r of __sveltets_2_ensureArray(rows)){r.i.id;
           { svelteHTML.createElement("tr", {});
             { svelteHTML.createElement("td", {}); { svelteHTML.createElement("button", {   "class":`ghost`,"onclick":() => onopen(r.i.id),});TYPE_ICON[r.i.payload.type]; r.i.payload.title; } }
             { svelteHTML.createElement("td", { "class":`small`,});
              if(r.breached){ { svelteHTML.createElement("span", { "class":`badge danger`,});t("Breached"); } t("seen {n} times in breaches", { n: r.breached.toLocaleString() }); { svelteHTML.createElement("br", {});}}
              if(r.reused){ { svelteHTML.createElement("span", { "class":`badge warn`,});t("Reused"); } t("used in {n} items", { n: r.reused }); { svelteHTML.createElement("br", {});}}
              if(r.weak){ { svelteHTML.createElement("span", { "class":`badge warn`,});t("Weak"); }}
             }
           }
        }
       }
     }
  }
 }
};
return { props: {} as any as $$ComponentProps, exports: {}, bindings: __sveltets_$$bindings(''), slots: {}, events: {} }}
const Health__SvelteComponent_ = __sveltets_2_fn_component($$render());
/*Ωignore_startΩ*/type Health__SvelteComponent_ = ReturnType<typeof Health__SvelteComponent_>;
/*Ωignore_endΩ*/export default Health__SvelteComponent_;