///<reference types="svelte" />
;
import { generatePassword, type ItemPayload } from "@paopass/core";
import type { ItemSummary, PendingSave, Status } from "../../lib/messages.ts";
import { copy, rpc } from "../../lib/rpc.ts";
function $$render() {

  
  
  

  const ICON: Record<string, string> = { login: "🔑", note: "📝", card: "💳", identity: "🪪", sshKey: "🖥️", wifi: "📶", alias: "✉️", custom: "📦" };

  let status = $state<Status | null>(null);
  let error = $state("");
  let busy = $state(false);
  let tab = $state<chrome.tabs.Tab | null>(null);
  let items = $state<ItemSummary[]>([]);
  let q = $state("");
  let selected = $state<{ id: string; p: ItemPayload } | null>(null);
  let code = $state<{ code: string; remaining: number } | null>(null);
  let pendingSave = $state<PendingSave | null>(null);
  let flash = $state("");
  // forms
  let server = $state("");
  let email = $state("");
  let password = $state("");
  let secretKey = $state("");
  let tfaCode = $state("");
  const needsCode = $derived(/two-factor/.test(error));

  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    busy = true;
    error = "";
    try {
      return await fn();
    } catch (e) {
      error = String((e as Error).message ?? e);
    } finally {
      busy = false;
    }
  }

  async function refresh() {
    status = await rpc<Status>({ t: "status" });
    if (status.state === "unlocked") {
      tab = (await chrome.tabs.query({ active: true, currentWindow: true }))[0] ?? null;
      await load();
      if (tab?.id) pendingSave = await rpc<PendingSave | null>({ t: "pendingSave", tabId: tab.id });
    }
  }
  refresh().catch((e) => (error = String(e)));

  async function load() {
    items = await rpc<ItemSummary[]>({ t: "list", tabUrl: tab?.url, q: q || undefined });
  }

  async function open(id: string) {
    const p = await rpc<ItemPayload>({ t: "item", id });
    selected = { id, p };
    code = p.type === "login" && p.totp ? await rpc({ t: "totp", id }) : null;
  }

  async function fill(id: string) {
    if (!tab?.id) return;
    const ok = await run(() => rpc({ t: "fill", id, tabId: tab!.id! }));
    if (ok) window.close();
  }

  async function c(v: string | undefined) {
    if (!v) return;
    await copy(v);
    flash = "Copied — clears in 30 s";
    setTimeout(() => (flash = ""), 2000);
  }

  let timer: ReturnType<typeof setInterval> | undefined;
  $effect(() => {
    clearInterval(timer);
    if (selected && code) timer = setInterval(async () => (code = await rpc({ t: "totp", id: selected!.id })), 1000);
    return () => clearInterval(timer);
  });

  const matching = $derived(items.filter((i) => i.matches));
  const others = $derived(items.filter((i) => !i.matches));
;
async () => {

if(!status){
   { svelteHTML.createElement("div", { "class":`pad muted`,});  }
} else if (status.state === "setup"){
   { svelteHTML.createElement("form", {   "class":`pad stack`,"onsubmit":(e) => { e.preventDefault(); void run(async () => { status = await rpc({ t: "setServer", url: server }); }); },});
     { svelteHTML.createElement("h3", { "style":`margin:0`,});  }
     { svelteHTML.createElement("label", { "class":`small muted`,});  { svelteHTML.createElement("input", {    "placeholder":`https://pass.example.com`,"required":true,"bind:value":server,});/*Ωignore_startΩ*/() => server = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
    if(error){ { svelteHTML.createElement("p", { "class":`error`,});error; }}
     { svelteHTML.createElement("button", {   "class":`primary`,"disabled":busy,});  }
   }
} else if (status.state === "login"){
   { svelteHTML.createElement("form", {   "class":`pad stack`,"onsubmit":(e) => { e.preventDefault(); void run(async () => { status = await rpc({ t: "login", email, password, secretKey, code: tfaCode || undefined }); password = ""; tfaCode = ""; await refresh(); }); },});
     { svelteHTML.createElement("h3", { "style":`margin:0`,});  }
     { svelteHTML.createElement("span", { "class":`small muted`,});status.baseUrl; }
     { svelteHTML.createElement("input", {        "type":`email`,"placeholder":`E-mail`,"autocomplete":`username`,"required":true,"bind:value":email,});/*Ωignore_startΩ*/() => email = __sveltets_2_any(null);/*Ωignore_endΩ*/}
     { svelteHTML.createElement("input", {        "type":`password`,"placeholder":`Master password`,"autocomplete":`current-password`,"required":true,"bind:value":password,});/*Ωignore_startΩ*/() => password = __sveltets_2_any(null);/*Ωignore_endΩ*/}
     { svelteHTML.createElement("input", {        "class":`mono`,"placeholder":`Secret Key (PP1-…)`,"autocomplete":`off`,"required":true,"bind:value":secretKey,});/*Ωignore_startΩ*/() => secretKey = __sveltets_2_any(null);/*Ωignore_endΩ*/}
    if(needsCode || tfaCode){
       { svelteHTML.createElement("input", {          "class":`mono`,"placeholder":`Two-factor code`,"inputmode":`numeric`,"autocomplete":`one-time-code`,"bind:value":tfaCode,});/*Ωignore_startΩ*/() => tfaCode = __sveltets_2_any(null);/*Ωignore_endΩ*/}
    }
    if(error){ { svelteHTML.createElement("p", { "class":`error`,});error; }}
     { svelteHTML.createElement("button", {   "class":`primary`,"disabled":busy,});busy ? "Working…" : "Log in"; }
     { svelteHTML.createElement("button", {     "type":`button`,"class":`ghost small`,"onclick":async () => { await chrome.storage.local.remove("server"); await refresh(); },});  }
   }
} else if (status.state === "locked"){
   { svelteHTML.createElement("form", {   "class":`pad stack`,"onsubmit":(e) => { e.preventDefault(); void run(async () => { await rpc({ t: "unlock", password }); password = ""; await refresh(); }); },});
     { svelteHTML.createElement("h3", { "style":`margin:0`,});  }
     { svelteHTML.createElement("span", { "class":`small muted`,});status.email; }
    
     { svelteHTML.createElement("input", {        "type":`password`,"placeholder":`Master password`,"autocomplete":`current-password`,"autofocus":true,"required":true,"bind:value":password,});/*Ωignore_startΩ*/() => password = __sveltets_2_any(null);/*Ωignore_endΩ*/}
    if(error){ { svelteHTML.createElement("p", { "class":`error`,});error; }}
     { svelteHTML.createElement("button", {   "class":`primary`,"disabled":busy,});busy ? "Working…" : "Unlock"; }
   }
}else{
   { svelteHTML.createElement("div", {   "class":`stack`,"style":`gap:0`,});
     { svelteHTML.createElement("header", {   "class":`row pad`,"style":`padding-bottom:.5rem`,});
      if(selected){
         { svelteHTML.createElement("button", {   "class":`ghost`,"onclick":() => (selected = null),});  }
         { svelteHTML.createElement("strong", { "style":`overflow:hidden;text-overflow:ellipsis;white-space:nowrap`,});selected.p.title; }
      }else{
         { svelteHTML.createElement("input", {        "type":`search`,"placeholder":`Search`,"bind:value":q,"oninput":() => load(),});/*Ωignore_startΩ*/() => q = __sveltets_2_any(null);/*Ωignore_endΩ*/}
      }
       { svelteHTML.createElement("span", { "class":`spacer`,}); }
       { svelteHTML.createElement("button", {     "class":`ghost`,"title":`Open web vault`,"onclick":() => status && "baseUrl" in status && chrome.tabs.create({ url: status.baseUrl }),});  }
       { svelteHTML.createElement("button", {     "class":`ghost`,"title":`Lock`,"onclick":async () => { await rpc({ t: "lock" }); await refresh(); },});  }
     }

    if(pendingSave && !selected){
       { svelteHTML.createElement("div", {   "class":`pad stack`,"style":`background:var(--accent-soft);padding:.6rem .9rem`,});
         { svelteHTML.createElement("span", { "class":`small`,});pendingSave.existingId ? "Update the saved password for" : "Save login for";  { svelteHTML.createElement("b", {});new URL(pendingSave.url).hostname; }pendingSave.username ? ` (${pendingSave.username})` : "";  }
         { svelteHTML.createElement("div", { "class":`row`,});
           { svelteHTML.createElement("button", {   "class":`primary`,"onclick":() => run(async () => { await rpc({ t: "savePending", tabId: tab!.id! }); pendingSave = null; await load(); }),});pendingSave.existingId ? "Update" : "Save"; }
           { svelteHTML.createElement("button", { "onclick":async () => { await rpc({ t: "dismissPending", tabId: tab!.id! }); pendingSave = null; },});  }
         }
       }
    }

    if(error){ { svelteHTML.createElement("p", {   "class":`error pad`,"style":`padding-top:0`,});error; }}
    if(flash){ { svelteHTML.createElement("p", {   "class":`small pad`,"style":`padding-top:0`,});flash; }}

    if(selected){
      const p = selected.p as any;
       { svelteHTML.createElement("div", { "class":`pad stack`,});
        if(p.type === "login"){
          if(p.username || p.email){ { svelteHTML.createElement("div", { "class":`row`,}); { svelteHTML.createElement("span", {   "class":`muted small`,"style":`width:5rem`,});  } { svelteHTML.createElement("span", { "class":`spacer`,});p.username ?? p.email; } { svelteHTML.createElement("button", { "onclick":() => c(p.username ?? p.email),});  } }}
          if(p.password){ { svelteHTML.createElement("div", { "class":`row`,}); { svelteHTML.createElement("span", {   "class":`muted small`,"style":`width:5rem`,});  } { svelteHTML.createElement("span", { "class":`spacer mono`,});  } { svelteHTML.createElement("button", { "onclick":() => c(p.password),});  } }}
          if(code){ { svelteHTML.createElement("div", { "class":`row`,}); { svelteHTML.createElement("span", {   "class":`muted small`,"style":`width:5rem`,});  } { svelteHTML.createElement("span", {   "class":`spacer mono`,"style":`font-size:1.1rem`,});code.code;  { svelteHTML.createElement("span", { "class":`muted small`,});code.remaining;  } } { svelteHTML.createElement("button", { "onclick":() => c(code!.code),});  } }}
           { svelteHTML.createElement("button", {   "class":`primary`,"onclick":() => fill(selected!.id),});    }
        } else if (p.type === "card"){
           { svelteHTML.createElement("div", { "class":`row`,}); { svelteHTML.createElement("span", {   "class":`muted small`,"style":`width:5rem`,});  } { svelteHTML.createElement("span", { "class":`spacer mono`,}); p.number?.slice(-4); } { svelteHTML.createElement("button", { "onclick":() => c(p.number),});  } }
          if(p.cvv){ { svelteHTML.createElement("div", { "class":`row`,}); { svelteHTML.createElement("span", {   "class":`muted small`,"style":`width:5rem`,});  } { svelteHTML.createElement("span", { "class":`spacer mono`,});  } { svelteHTML.createElement("button", { "onclick":() => c(p.cvv),});  } }}
        } else if (p.type === "alias"){
           { svelteHTML.createElement("div", { "class":`row`,}); { svelteHTML.createElement("span", { "class":`spacer mono`,});p.address; } { svelteHTML.createElement("button", { "onclick":() => c(p.address),});  } }
        }else{
           { svelteHTML.createElement("p", { "class":`small muted`,});        }
        }
        if(p.note){ { svelteHTML.createElement("p", {   "class":`small`,"style":`white-space:pre-wrap;margin:0`,});p.note; }}
       }
    }else{
       { svelteHTML.createElement("div", { "style":`overflow-y:auto;max-height:470px`,});
        if(matching.length){
           { svelteHTML.createElement("div", {   "class":`small muted`,"style":`padding:.2rem .9rem`,});  }
             for(let it of __sveltets_2_ensureArray(matching)){it.id;
             { svelteHTML.createElement("div", {   "class":`row`,"style":`padding:.35rem .9rem`,});
               { svelteHTML.createElement("button", {     "class":`ghost row spacer`,"style":`text-align:left;min-width:0`,"onclick":() => open(it.id),});
                 { svelteHTML.createElement("span", {});ICON[it.type]; } { svelteHTML.createElement("span", { "style":`min-width:0`,}); { svelteHTML.createElement("div", { "style":`overflow:hidden;text-overflow:ellipsis;white-space:nowrap`,});it.title; } { svelteHTML.createElement("div", { "class":`small muted`,});it.subtitle; } }
               }
               { svelteHTML.createElement("button", {   "class":`primary`,"onclick":() => fill(it.id),});  }
             }
          }
        }
         { svelteHTML.createElement("div", {   "class":`small muted`,"style":`padding:.4rem .9rem .2rem`,});q ? "Results" : "All items"; }
           for(let it of __sveltets_2_ensureArray((others.slice(0, 200)))){it.id;
           { svelteHTML.createElement("button", {     "class":`ghost row`,"style":`width:100%;text-align:left;padding:.4rem .9rem`,"onclick":() => open(it.id),});
             { svelteHTML.createElement("span", {});ICON[it.type]; } { svelteHTML.createElement("span", { "style":`min-width:0`,}); { svelteHTML.createElement("div", { "style":`overflow:hidden;text-overflow:ellipsis;white-space:nowrap`,});it.title;it.favorite ? " ★" : ""; } { svelteHTML.createElement("div", { "class":`small muted`,});it.subtitle; } }
           }
        }
       }
       { svelteHTML.createElement("footer", {   "class":`row pad`,"style":`border-top:1px solid var(--line)`,});
         { svelteHTML.createElement("button", { "onclick":() => c(generatePassword({ length: 20, symbols: true })),});   }
         { svelteHTML.createElement("button", {   "title":`Create an e-mail alias for this site and copy it`,"onclick":() => run(async () => c(await rpc<string>({ t: "createAlias", tabUrl: tab?.url }))),});  }
         { svelteHTML.createElement("span", { "class":`spacer`,}); }
       }
    }
   }
}
};
return { props: {} as Record<string, never>, exports: {}, bindings: __sveltets_$$bindings(''), slots: {}, events: {} }}
const App__SvelteComponent_ = __sveltets_2_fn_component($$render());
/*Ωignore_startΩ*/type App__SvelteComponent_ = ReturnType<typeof App__SvelteComponent_>;
/*Ωignore_endΩ*/export default App__SvelteComponent_;