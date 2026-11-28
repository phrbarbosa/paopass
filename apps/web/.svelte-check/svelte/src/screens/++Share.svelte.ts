///<reference types="svelte" />
;
import type { DirectoryUser, ManifestMember } from "@paopass/core";
import { app, toast } from "../lib/app.svelte.ts";
import { t } from "../lib/i18n.ts";

;type $$ComponentProps =  { vaultId: string };function $$render() {

  
  
  

  let { vaultId }:/*Ωignore_startΩ*/$$ComponentProps/*Ωignore_endΩ*/ = $props();
  const s = $derived(app.session!);
  const vault = $derived.by(() => {
    void app.rev;
    return s.vaults().find((v) => v.id === vaultId);
  });
  const isOwner = $derived(vault?.ownerId === s.userId);

  let members = $state<(ManifestMember & { email: string })[]>([]);
  let people = $state<DirectoryUser[]>([]);
  let pick = $state("");
  let role = $state<"write" | "read">("write");
  let compared = $state(false);
  let busy = $state(false);

  async function load() {
    members = await s.members(vaultId);
    people = (await s.directory(true)).filter((u) => !members.some((m) => m.userId === u.id));
    pick = people[0]?.id ?? "";
    compared = false;
  }
  $effect(() => {
    void vaultId;
    void app.rev;
    load().catch((e) => toast(String(e.message ?? e)));
  });
  const chosen = $derived(people.find((p) => p.id === pick));

  async function act(fn: () => Promise<void>) {
    busy = true;
    try {
      await fn();
      await load();
    } catch (e) {
      toast(String((e as Error).message ?? e));
    } finally {
      busy = false;
    }
  }
;
async () => {

 { svelteHTML.createElement("h1", {});t("Share");  vault?.name; }
if(vault?.kind === "personal"){
   { svelteHTML.createElement("div", { "class":`card`,}); { svelteHTML.createElement("p", { "style":`margin:0`,});t("share.personal"); } }
}else{
   { svelteHTML.createElement("p", { "class":`muted`,});t("share.explain"); }
   { svelteHTML.createElement("div", { "class":`card`,});
     { svelteHTML.createElement("table", { "class":`table`,});
       { svelteHTML.createElement("tbody", {});
           for(let m of __sveltets_2_ensureArray(members)){m.userId;
           { svelteHTML.createElement("tr", {});
             { svelteHTML.createElement("td", {});m.email;  { svelteHTML.createElement("span", { "class":`badge`,});t(m.role); } { svelteHTML.createElement("br", {});} { svelteHTML.createElement("span", { "class":`mono small muted`,});m.fingerprint; } }
             { svelteHTML.createElement("td", { "style":`text-align:right;white-space:nowrap`,});
              if(isOwner && m.role !== "owner"){
                 { svelteHTML.createElement("select", {       "style":`width:auto`,"value":m.role,"disabled":busy,"onchange":(e) => act(() => s.setMemberRole(vaultId, m.userId, (e.currentTarget as HTMLSelectElement).value as "write" | "read")),});
                   { svelteHTML.createElement("option", { "value":`write`,});t("write"); } { svelteHTML.createElement("option", { "value":`read`,});t("read"); }
                 }
                 { svelteHTML.createElement("button", {     "class":`danger small`,"disabled":busy,"onclick":() => confirm(t("share.removeWarn", { email: m.email })) && act(() => s.removeMember(vaultId, m.userId)),});t("Remove"); }
              }
             }
           }
        }
       }
     }
   }

  if(isOwner){
     { svelteHTML.createElement("div", {   "class":`card stack`,"style":`margin-top:1rem`,});
       { svelteHTML.createElement("h2", {});t("Add someone"); }
      if(people.length === 0){
         { svelteHTML.createElement("p", {   "class":`muted small`,"style":`margin:0`,});t("share.nobody"); }
      }else{
         { svelteHTML.createElement("div", { "class":`row wrap`,});
           { svelteHTML.createElement("select", {     "bind:value":pick,"style":`flex:1 1 14rem;width:auto`,"onchange":() => (compared = false),});/*Ωignore_startΩ*/() => pick = __sveltets_2_any(null);/*Ωignore_endΩ*/
               for(let p of __sveltets_2_ensureArray(people)){p.id; { svelteHTML.createElement("option", { "value":p.id,});p.email; }}
           }
           { svelteHTML.createElement("select", {   "bind:value":role,"style":`width:auto`,});/*Ωignore_startΩ*/() => role = __sveltets_2_any(null);/*Ωignore_endΩ*/ { svelteHTML.createElement("option", { "value":`write`,});t("write"); } { svelteHTML.createElement("option", { "value":`read`,});t("read"); } }
         }
        if(chosen){
           { svelteHTML.createElement("p", { "class":`small`,});t("share.compare", { email: chosen.email }); }
           { svelteHTML.createElement("div", { "class":`secret-key`,});chosen.fingerprint; }
           { svelteHTML.createElement("label", { "class":`check`,}); { svelteHTML.createElement("input", {    "type":`checkbox`,"bind:checked":compared,});/*Ωignore_startΩ*/() => compared = __sveltets_2_any(null);/*Ωignore_endΩ*/} t("share.compared"); }
           { svelteHTML.createElement("button", {     "class":`primary`,"disabled":busy || !compared,"onclick":() => act(() => s.shareVault(vaultId, chosen.id, role, chosen.fingerprint)),});t("Share"); }
        }
      }
     }
  }
}
};
return { props: {} as any as $$ComponentProps, exports: {}, bindings: __sveltets_$$bindings(''), slots: {}, events: {} }}
const Share__SvelteComponent_ = __sveltets_2_fn_component($$render());
/*Ωignore_startΩ*/type Share__SvelteComponent_ = ReturnType<typeof Share__SvelteComponent_>;
/*Ωignore_endΩ*/export default Share__SvelteComponent_;