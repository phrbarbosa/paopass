///<reference types="svelte" />
;
import { ApiError, type DecryptedItem, type ItemPayload } from "@paopass/core";
import ItemView from "../components/ItemView.svelte";
import ItemEdit from "../components/ItemEdit.svelte";
import Generator from "../components/Generator.svelte";
import Import from "./Import.svelte";
import Health from "./Health.svelte";
import Settings from "./Settings.svelte";
import Aliases from "./Aliases.svelte";
import Share from "./Share.svelte";
import Send from "./Send.svelte";
import { app, lockNow, toast } from "../lib/app.svelte.ts";
import { t } from "../lib/i18n.ts";
import { TYPE_ICON, blank, subtitle } from "../lib/types.ts";
function $$render() {

  
  
  
  
  
  
  
  
  
  
  
  
  

  type View = "items" | "generator" | "import" | "health" | "aliases" | "settings" | "share" | "send";
  type Filter = { kind: "all" } | { kind: "favorites" } | { kind: "trash" } | { kind: "vault"; id: string };

  let view = $state<View>("items");
  let filter = $state<Filter>({ kind: "all" });
  let query = $state("");
  let selectedId = $state<string | null>(null);
  let editing = $state<null | { isNew: boolean; payload: ItemPayload; vaultId: string }>(null);
  let navOpen = $state(false);
  let shareVaultId = $state("");

  const s = $derived(app.session!);
  const vaults = $derived.by(() => {
    void app.rev;
    return s?.vaults() ?? [];
  });
  const list = $derived.by((): DecryptedItem[] => {
    void app.rev;
    if (!s) return [];
    const f = filter;
    const base = s.search(query, { trashed: f.kind === "trash", vaultId: f.kind === "vault" ? f.id : undefined });
    return f.kind === "favorites" ? base.filter((i) => i.payload.favorite) : base;
  });
  const selected = $derived.by(() => {
    void app.rev;
    return selectedId ? (s?.item(selectedId) ?? null) : null;
  });
  const writableVaults = $derived(vaults.map((v) => ({ id: v.id, name: v.name, writable: v.role !== "read" })));
  const roleOf = (vaultId: string) => vaults.find((v) => v.id === vaultId)?.role;

  function go(v: View, f?: Filter) {
    view = v;
    if (f) filter = f;
    editing = null;
    navOpen = false;
    if (v !== "items") selectedId = null;
  }

  function newItem() {
    // Never fall back to an arbitrary vault: if the personal vault is unavailable, ask.
    const target = filter.kind === "vault" ? filter.id : s.personalVaultId;
    if (!target) {
      toast(t("Choose a vault in the sidebar first."));
      return;
    }
    editing = { isNew: true, payload: blank("login"), vaultId: target };
    selectedId = null;
    view = "items";
  }

  async function save(p: ItemPayload) {
    if (!editing) return;
    try {
      if (editing.isNew) {
        selectedId = await s.createItem(editing.vaultId, p);
      } else if (selected && editing.vaultId !== selected.vaultId) {
        selectedId = await s.moveItem(selectedId!, editing.vaultId, p);
      } else {
        await s.updateItem(selectedId!, p);
      }
      editing = null;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        editing = null;
        toast(t("This item changed on another device. Your view was refreshed; please review and save again."));
        return;
      }
      throw e;
    }
  }

  async function act(fn: () => Promise<void>) {
    try {
      await fn();
    } catch (e) {
      toast(String((e as Error).message ?? e));
    }
  }

  function newVault() {
    const name = prompt(t("Vault name"));
    if (name?.trim()) void act(async () => {
      const id = await s.createVault(name.trim());
      go("items", { kind: "vault", id });
    });
  }

  function onKey(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      go("items");
      document.getElementById("search")?.focus();
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "l") {
      e.preventDefault();
      void lockNow();
    }
  }
;
async () => {

 { svelteHTML.createElement("svelte:window", {  "onkeydown":onKey,});}

 { svelteHTML.createElement("div", {   "class":`shell`,});!!(selected || editing);navOpen;
  if(app.offline){ { svelteHTML.createElement("div", { "class":`banner offline`,});t("Offline — showing cached data"); }}
  if(s.warnings.length){ { svelteHTML.createElement("div", {   "class":`banner warn`,"title":t("integrity.explain"),}); t("Integrity warning"); t("integrity.explain"); }}

   { svelteHTML.createElement("nav", {   "class":`side`,"aria-label":`PaoPass`,});
     { svelteHTML.createElement("div", { "class":`logo small`,});  { svelteHTML.createElement("img", {  "src":`/icon.svg`,"alt":"",});}  }
     { svelteHTML.createElement("button", {   "class":`primary`,"onclick":newItem,}); t("New item"); }
     { svelteHTML.createElement("div", { "class":`group`,});
       { svelteHTML.createElement("button", {   "onclick":() => go("items", { kind: "all" }),});view === "items" && filter.kind === "all";t("All items"); }
       { svelteHTML.createElement("button", {   "onclick":() => go("items", { kind: "favorites" }),});view === "items" && filter.kind === "favorites"; t("Favorites"); }
     }
     { svelteHTML.createElement("div", { "class":`group`,});
       { svelteHTML.createElement("div", { "class":`label`,});t("Vaults"); }
         for(let v of __sveltets_2_ensureArray(vaults)){v.id;
         { svelteHTML.createElement("div", { "class":`vault-row`,});
           { svelteHTML.createElement("button", {   "onclick":() => go("items", { kind: "vault", id: v.id }),});view === "items" && filter.kind === "vault" && filter.id === v.id;
             { svelteHTML.createElement("span", { "class":`grow`,});v.name;v.memberCount > 1 ? " 👥" : ""; } { svelteHTML.createElement("span", { "class":`count`,});v.itemCount; }
           }
          if(v.kind === "shared"){
             { svelteHTML.createElement("button", {       "class":`share-btn`,"title":t("Share"),"aria-label":`${t('Share')} ${v.name}`,"onclick":() => { shareVaultId = v.id; go("share"); },});  }
          }
         }
      }
       { svelteHTML.createElement("button", {   "class":`ghost small`,"onclick":newVault,}); t("New vault"); }
     }
     { svelteHTML.createElement("div", { "class":`group`,});
       { svelteHTML.createElement("div", { "class":`label`,});t("Tools"); }
       { svelteHTML.createElement("button", {   "onclick":() => go("generator"),});view === "generator";t("Generator"); }
       { svelteHTML.createElement("button", {   "onclick":() => go("aliases"),});view === "aliases";t("E-mail aliases"); }
       { svelteHTML.createElement("button", {   "onclick":() => go("send"),});view === "send";  }
       { svelteHTML.createElement("button", {   "onclick":() => go("health"),});view === "health";t("Password health"); }
       { svelteHTML.createElement("button", {   "onclick":() => go("import"),});view === "import";t("Import"); }
       { svelteHTML.createElement("button", {   "onclick":() => go("items", { kind: "trash" }),});view === "items" && filter.kind === "trash";t("Trash"); }
       { svelteHTML.createElement("button", {   "onclick":() => go("settings"),});view === "settings";t("Settings"); }
     }
     { svelteHTML.createElement("span", { "class":`spacer`,}); }
     { svelteHTML.createElement("button", { "onclick":() => lockNow(),}); t("Lock"); }
   }

  if(view === "items"){
     { svelteHTML.createElement("section", {   "class":`list`,"aria-label":t("All items"),});
       { svelteHTML.createElement("div", { "class":`list-head`,});
         { svelteHTML.createElement("button", {     "class":`ghost icon menu`,"onclick":() => (navOpen = !navOpen),"aria-label":`Menu`,});  }
         { svelteHTML.createElement("input", {          "id":`search`,"type":`search`,"placeholder":`${t('Search')} (Ctrl+K)`,"bind:value":query,"autocomplete":`off`,});/*Ωignore_startΩ*/() => query = __sveltets_2_any(null);/*Ωignore_endΩ*/}
       }
       { svelteHTML.createElement("ul", {});
           for(let it of __sveltets_2_ensureArray(list)){it.id;
           { svelteHTML.createElement("li", {});
             { svelteHTML.createElement("button", {   "onclick":() => { selectedId = it.id; editing = null; },});selectedId === it.id;
               { svelteHTML.createElement("span", { "class":`ico`,});TYPE_ICON[it.payload.type]; }
               { svelteHTML.createElement("span", { "class":`txt`,});
                 { svelteHTML.createElement("span", { "class":`title`,});it.payload.title;if(it.payload.favorite){ } }
                 { svelteHTML.createElement("span", { "class":`sub muted small`,});subtitle(it.payload); }
               }
             }
           }
        }
           { svelteHTML.createElement("li", { "class":`empty muted`,});query ? t("Nothing matches your search") : t("No items yet"); }
        
       }
     }
     { svelteHTML.createElement("section", { "class":`detail`,});
      if(editing){
         { svelteHTML.createElement("button", {   "class":`ghost back`,"onclick":() => (editing = null),}); t("Back"); }
         { const $$_tidEmetI2C = __sveltets_2_ensureComponent(ItemEdit); const $$_tidEmetI2 = new $$_tidEmetI2C({ target: __sveltets_2_any(), props: {             "initial":editing.payload,"isNew":editing.isNew,"vaults":writableVaults,vaultId:editing.vaultId,"onsave":save,"oncancel":() => (editing = null),}});/*Ωignore_startΩ*/() => editing.vaultId = __sveltets_2_any(null);/*Ωignore_endΩ*/$$_tidEmetI2.$$bindings = 'vaultId';}
      } else if (selected){
         { svelteHTML.createElement("button", {   "class":`ghost back`,"onclick":() => (selectedId = null),}); t("Back"); }
         { const $$_weiVmetI2C = __sveltets_2_ensureComponent(ItemView); new $$_weiVmetI2C({ target: __sveltets_2_any(), props: {             "item":selected,"readonly":roleOf(selected.vaultId) === "read","onedit":() => (editing = { isNew: false, payload: selected.payload, vaultId: selected.vaultId }),"ontrash":() => act(() => s.trashItem(selected.id)),"onrestore":() => act(() => s.restoreItem(selected.id)),"ondelete":() => { if (confirm(t("Delete forever") + "?")) void act(async () => { await s.deleteItem(selected.id); selectedId = null; }); },}});}
      }else{
         { svelteHTML.createElement("div", { "class":`placeholder muted`,});t("Select an item"); }
      }
     }
  }else{
     { svelteHTML.createElement("section", { "class":`page`,});
       { svelteHTML.createElement("button", {     "class":`ghost icon menu`,"onclick":() => (navOpen = !navOpen),"aria-label":`Menu`,});  }
      if(view === "generator"){
         { svelteHTML.createElement("h1", {});t("Generator"); }
         { svelteHTML.createElement("div", { "class":`card`,}); { const $$_rotareneG3C = __sveltets_2_ensureComponent(Generator); new $$_rotareneG3C({ target: __sveltets_2_any(), props: {}});} }
      } else if (view === "import"){
         { const $$_tropmI2C = __sveltets_2_ensureComponent(Import); new $$_tropmI2C({ target: __sveltets_2_any(), props: {  "ondone":() => go("items", { kind: "all" }),}});}
      } else if (view === "send"){
         { const $$_dneS2C = __sveltets_2_ensureComponent(Send); new $$_dneS2C({ target: __sveltets_2_any(), props: {}});}
      } else if (view === "share"){
         { const $$_erahS2C = __sveltets_2_ensureComponent(Share); new $$_erahS2C({ target: __sveltets_2_any(), props: {  "vaultId":shareVaultId,}});}
      } else if (view === "aliases"){
         { const $$_sesailA2C = __sveltets_2_ensureComponent(Aliases); new $$_sesailA2C({ target: __sveltets_2_any(), props: {}});}
      } else if (view === "health"){
         { const $$_htlaeH2C = __sveltets_2_ensureComponent(Health); new $$_htlaeH2C({ target: __sveltets_2_any(), props: {  "onopen":(id) => { go("items", { kind: "all" }); selectedId = id; },}});}
      }else{
         { const $$_sgnitteS2C = __sveltets_2_ensureComponent(Settings); new $$_sgnitteS2C({ target: __sveltets_2_any(), props: {}});}
      }
     }
  }
 }


};
return { props: {} as Record<string, never>, exports: {}, bindings: __sveltets_$$bindings(''), slots: {}, events: {} }}
const Vault__SvelteComponent_ = __sveltets_2_fn_component($$render());
/*Ωignore_startΩ*/type Vault__SvelteComponent_ = ReturnType<typeof Vault__SvelteComponent_>;
/*Ωignore_endΩ*/export default Vault__SvelteComponent_;