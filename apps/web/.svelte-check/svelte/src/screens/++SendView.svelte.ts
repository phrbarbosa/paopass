///<reference types="svelte" />
;
import { fromB64u, openSend, sendAuth, type SendPayload } from "@paopass/core";
import CopyField from "../components/CopyField.svelte";
import { t } from "../lib/i18n.ts";
function $$render() {

  
  
  

  const [id = "", key = ""] = location.hash.slice(1).split(".");
  let phase = $state<"loading" | "ready" | "gone" | "shown" | "bad">(id && key ? "loading" : "bad");
  let salt = $state<string | null>(null);
  let password = $state("");
  let error = $state("");
  let busy = $state(false);
  let payload = $state<SendPayload | null>(null);
  let remaining = $state(0);

  const post = (path: string, body: unknown) =>
    fetch(`/api/v1/public/sends/${encodeURIComponent(id)}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  if (id && key) {
    post("/info", {}).then(async (r) => {
      if (!r.ok) return (phase = "gone");
      salt = (await r.json()).passwordSalt;
      phase = "ready";
    });
  }

  async function reveal(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = "";
    try {
      const auth = await sendAuth(fromB64u(key), password || undefined, salt ? fromB64u(salt) : undefined);
      const r = await post("/open", { auth });
      if (r.status === 401) return (error = t("Wrong password"));
      if (!r.ok) return (phase = "gone");
      const body = await r.json();
      payload = await openSend(id, key, body.ciphertext, password || undefined, salt ?? undefined);
      remaining = body.remainingViews;
      phase = "shown";
      history.replaceState(null, "", "/send");
    } catch {
      error = t("This link is damaged or the password is wrong.");
    } finally {
      busy = false;
    }
  }
;
async () => {

 { svelteHTML.createElement("div", { "class":`center-screen`,});
   { svelteHTML.createElement("div", {   "class":`auth`,"style":`max-width:560px`,});
     { svelteHTML.createElement("div", { "class":`logo`,});  { svelteHTML.createElement("img", {  "src":`/icon.svg`,"alt":"",});}   }
     { svelteHTML.createElement("div", { "class":`card stack`,});
      if(phase === "loading"){
         { svelteHTML.createElement("p", { "class":`muted`,});t("Working…"); }
      } else if (phase === "bad"){
         { svelteHTML.createElement("p", {});t("This link is incomplete."); }
      } else if (phase === "gone"){
         { svelteHTML.createElement("h2", {});t("This link has expired or was already used."); }
      } else if (phase === "ready"){
         { svelteHTML.createElement("form", {   "class":`stack`,"onsubmit":reveal,});
           { svelteHTML.createElement("p", {});t("send.reveal"); }
          if(salt){ { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Password"); } { svelteHTML.createElement("input", {    "type":`password`,"required":true,"bind:value":password,});/*Ωignore_startΩ*/() => password = __sveltets_2_any(null);/*Ωignore_endΩ*/} }}
          if(error){ { svelteHTML.createElement("p", { "class":`error`,});error; }}
           { svelteHTML.createElement("button", {   "class":`primary`,"disabled":busy,});busy ? t("Working…") : t("Reveal"); }
         }
      } else if (payload){
        if(payload.title){ { svelteHTML.createElement("h2", {});payload.title; }}
          { svelteHTML.createElement("pre", {   "style":`white-space:pre-wrap;overflow-wrap:anywhere;margin:0`,"class":`secret-key`,});payload.text; }
         { svelteHTML.createElement("div", { "class":`row`,}); { const $$_dleiFypoC4C = __sveltets_2_ensureComponent(CopyField); new $$_dleiFypoC4C({ target: __sveltets_2_any(), props: {  "value":payload.text,}});} }
         { svelteHTML.createElement("p", { "class":`muted small`,});remaining > 0 ? t("{n} views left", { n: remaining }) : t("This was the last view."); }
      }
     }
   }
 }
};
return { props: {} as Record<string, never>, exports: {}, bindings: __sveltets_$$bindings(''), slots: {}, events: {} }}
const SendView__SvelteComponent_ = __sveltets_2_fn_component($$render());
/*Ωignore_startΩ*/type SendView__SvelteComponent_ = ReturnType<typeof SendView__SvelteComponent_>;
/*Ωignore_endΩ*/export default SendView__SvelteComponent_;