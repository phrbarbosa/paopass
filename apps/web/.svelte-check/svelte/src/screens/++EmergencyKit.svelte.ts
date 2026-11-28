///<reference types="svelte" />
;
import { app } from "../lib/app.svelte.ts";
import { copySecret } from "../lib/clipboard.ts";
import { t } from "../lib/i18n.ts";
import { toast } from "../lib/app.svelte.ts";
function $$render() {

  
  
  
  

  let saved = $state(false);
  const sk = app.pendingSecretKey;
  const rk = app.pendingRecoveryKey;
  const email = app.session?.email ?? "";

  function esc(s: string) {
    return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  }

  function download() {
    const html = `<!doctype html><meta charset="utf-8"><title>PaoPass Emergency Kit</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:640px;margin:2rem auto;padding:0 1rem;color:#222}
.box{border:2px solid #b46f12;border-radius:10px;padding:1rem;margin:1rem 0}.k{font:20px ui-monospace,monospace;letter-spacing:.05em}
.line{border-bottom:1px solid #999;height:2rem}</style>
<h1>PaoPass Emergency Kit</h1>
<p>Keep this document somewhere safe (printed, or in a place only you can open). Together with your master password it is the <b>only</b> way to sign in on a new device. Nobody can recover it for you.</p>
<div class="box"><b>Server</b><br>${esc(location.origin)}</div>
<div class="box"><b>E-mail</b><br>${esc(email)}</div>
<div class="box"><b>Secret Key</b><br><span class="k">${esc(sk)}</span></div>
${rk ? `<div class="box"><b>Recovery key</b> (resets a forgotten master password; works once)<br><span class="k">${esc(rk)}</span></div>` : ""}
<div class="box"><b>Master password</b> (write it by hand only if you store this on paper)<div class="line"></div></div>
<p>Created ${new Date().toISOString().slice(0, 10)}</p>`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    a.download = "PaoPass-Emergency-Kit.html";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }

  function done() {
    app.pendingSecretKey = "";
    app.pendingRecoveryKey = "";
    app.phase = "vault";
  }
;
async () => {

 { svelteHTML.createElement("div", { "class":`center-screen`,});
   { svelteHTML.createElement("div", {   "class":`auth`,"style":`max-width: 520px`,});
     { svelteHTML.createElement("div", { "class":`logo`,});  { svelteHTML.createElement("img", {  "src":`/icon.svg`,"alt":"",});}  }
     { svelteHTML.createElement("div", { "class":`card stack`,});
       { svelteHTML.createElement("h2", {});t("Your Emergency Kit"); }
       { svelteHTML.createElement("p", {});t("kit.explain"); }
       { svelteHTML.createElement("div", { "class":`secret-key`,});sk; }
      if(rk){
         { svelteHTML.createElement("p", { "class":`small`,});t("New recovery key");  }
         { svelteHTML.createElement("div", { "class":`secret-key`,});rk; }
      }else{
         { svelteHTML.createElement("p", { "class":`small muted`,});t("kit.recoveryHint"); }
      }
       { svelteHTML.createElement("div", { "class":`row wrap`,});
         { svelteHTML.createElement("button", {   "class":`primary`,"onclick":download,});t("Download Emergency Kit"); }
         { svelteHTML.createElement("button", { "onclick":async () => { await copySecret(sk); toast(t("Copied — clipboard clears in 30 s")); },});t("Copy Secret Key"); }
       }
       { svelteHTML.createElement("label", { "class":`check`,}); { svelteHTML.createElement("input", {    "type":`checkbox`,"bind:checked":saved,});/*Ωignore_startΩ*/() => saved = __sveltets_2_any(null);/*Ωignore_endΩ*/} t("I saved my Secret Key somewhere safe"); }
       { svelteHTML.createElement("button", {     "class":`primary`,"disabled":!saved,"onclick":done,});t("Continue"); }
     }
   }
 }
};
return { props: {} as Record<string, never>, exports: {}, bindings: __sveltets_$$bindings(''), slots: {}, events: {} }}
const EmergencyKit__SvelteComponent_ = __sveltets_2_fn_component($$render());
/*Ωignore_startΩ*/type EmergencyKit__SvelteComponent_ = ReturnType<typeof EmergencyKit__SvelteComponent_>;
/*Ωignore_endΩ*/export default EmergencyKit__SvelteComponent_;