///<reference types="svelte" />
;
import { ApiError, login, recoverAccount, register, SecretKeyFormatError } from "@paopass/core";
import { app, enterVault, plat } from "../lib/app.svelte.ts";
import { t } from "../lib/i18n.ts";
import { deviceName } from "../lib/platform.ts";
function $$render() {

  
  
  
  

  const q = new URLSearchParams(location.hash.slice(1) || location.search);
  let tab = $state<"login" | "create" | "recover">(q.get("invite") ? "create" : "login");
  let recoveryKey = $state("");
  let email = $state(q.get("email") ?? "");
  let password = $state("");
  let confirm = $state("");
  let secretKey = $state("");
  let invite = $state(q.get("invite") ?? "");
  let useBootstrap = $state(false);
  let bootstrap = $state("");
  let busy = $state(false);
  let error = $state("");
  // Two-factor step: login() awaits this promise when the server asks for a code.
  let needCode = $state(false);
  let code = $state("");
  let codeResolve: ((c: string) => void) | null = null;
  let codeReject: ((e: Error) => void) | null = null;
  function askCode(): Promise<string> {
    needCode = true;
    code = "";
    busy = false;
    return new Promise((res, rej) => {
      codeResolve = res;
      codeReject = rej;
    });
  }
  function submitCode(ev: Event) {
    ev.preventDefault();
    busy = true;
    error = "";
    codeResolve?.(code);
  }

  function message(e: unknown): string {
    if (e instanceof SecretKeyFormatError) return `${t("Secret Key")}: ${e.reason === "checksum" ? "typo?" : e.reason}`;
    if (e instanceof ApiError) return e.message;
    return String((e as Error)?.message ?? e);
  }

  async function doLogin(ev: Event) {
    ev.preventDefault();
    busy = true;
    error = "";
    try {
      const { session } = await login(plat, {
        email,
        password,
        secretKey,
        deviceName: deviceName(),
        twoFactorCode: async () => {
          if (needCode) error = t("Invalid code");
          return askCode();
        },
      });
      password = "";
      enterVault(session);
    } catch (e) {
      error = message(e);
    } finally {
      busy = false;
      needCode = false;
    }
  }

  async function doRecover(ev: Event) {
    ev.preventDefault();
    error = "";
    if (password.length < 12) return (error = t("Use at least 12 characters"));
    if (password !== confirm) return (error = t("Passwords do not match"));
    busy = true;
    try {
      const r = await recoverAccount(plat, { email, recoveryKey, newPassword: password, deviceName: deviceName() });
      password = confirm = recoveryKey = "";
      app.pendingSecretKey = r.secretKey;
      app.pendingRecoveryKey = r.recoveryKey;
      enterVault(r.session);
    } catch (e) {
      error = e instanceof ApiError && e.status === 401 ? t("Invalid e-mail or recovery key") : message(e);
    } finally {
      busy = false;
    }
  }

  async function doCreate(ev: Event) {
    ev.preventDefault();
    error = "";
    if (password.length < 12) return (error = t("Use at least 12 characters"));
    if (password !== confirm) return (error = t("Passwords do not match"));
    busy = true;
    try {
      const { session, secretKey: sk } = await register(plat, {
        email,
        password,
        deviceName: deviceName(),
        ...(useBootstrap ? { bootstrap } : { invite }),
      });
      password = confirm = "";
      history.replaceState(null, "", "/");
      app.pendingSecretKey = sk;
      enterVault(session);
    } catch (e) {
      error = message(e);
    } finally {
      busy = false;
    }
  }
;
async () => {

 { svelteHTML.createElement("div", { "class":`center-screen`,});
   { svelteHTML.createElement("div", { "class":`auth`,});
     { svelteHTML.createElement("div", { "class":`logo`,});  { svelteHTML.createElement("img", {  "src":`/icon.svg`,"alt":"",});}  }
     { svelteHTML.createElement("div", { "class":`card`,});
       { svelteHTML.createElement("div", {   "class":`tabs`,"role":`tablist`,});
         { svelteHTML.createElement("button", {      "role":`tab`,"aria-selected":tab === "login","onclick":() => (tab = "login"),});tab === "login";t("Log in"); }
         { svelteHTML.createElement("button", {      "role":`tab`,"aria-selected":tab === "create","onclick":() => (tab = "create"),});tab === "create";t("Create account"); }
       }

      if(tab === "login" && needCode){
         { svelteHTML.createElement("form", {   "class":`stack`,"onsubmit":submitCode,});
           { svelteHTML.createElement("h3", {});t("Two-factor code"); }
           { svelteHTML.createElement("p", { "class":`muted small`,});t("2fa.prompt"); }
          
           { svelteHTML.createElement("input", {          "class":`mono`,"inputmode":`numeric`,"autocomplete":`one-time-code`,"autofocus":true,"required":true,"aria-label":t("Two-factor code"),"bind:value":code,});/*Ωignore_startΩ*/() => code = __sveltets_2_any(null);/*Ωignore_endΩ*/}
          if(error){ { svelteHTML.createElement("p", {   "class":`error`,"role":`alert`,});error; }}
           { svelteHTML.createElement("button", {   "class":`primary`,"disabled":busy,});busy ? t("Working…") : t("Continue"); }
           { svelteHTML.createElement("button", {     "type":`button`,"class":`ghost small`,"onclick":() => codeReject?.(new Error(t("Cancel"))),});t("Cancel"); }
         }
      } else if (tab === "login"){
         { svelteHTML.createElement("form", {   "class":`stack`,"onsubmit":doLogin,});
           { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("E-mail"); } { svelteHTML.createElement("input", {      "type":`email`,"autocomplete":`username`,"required":true,"bind:value":email,});/*Ωignore_startΩ*/() => email = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
           { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Master password"); } { svelteHTML.createElement("input", {      "type":`password`,"autocomplete":`current-password`,"required":true,"bind:value":password,});/*Ωignore_startΩ*/() => password = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
           { svelteHTML.createElement("label", { "class":`field`,});
             { svelteHTML.createElement("span", {});t("Secret Key"); }
             { svelteHTML.createElement("input", {          "class":`mono`,"placeholder":`PP1-XXXXX-XXXXX-…`,"autocomplete":`off`,"spellcheck":`false`,"required":true,"bind:value":secretKey,});/*Ωignore_startΩ*/() => secretKey = __sveltets_2_any(null);/*Ωignore_endΩ*/}
           }
          if(error){ { svelteHTML.createElement("p", {   "class":`error`,"role":`alert`,});error; }}
           { svelteHTML.createElement("button", {   "class":`primary`,"disabled":busy,});busy ? t("Working…") : t("Log in"); }
           { svelteHTML.createElement("button", {     "type":`button`,"class":`ghost small`,"onclick":() => { tab = "recover"; error = ""; },});t("Forgot your master password?"); }
         }
      } else if (tab === "recover"){
         { svelteHTML.createElement("form", {   "class":`stack`,"onsubmit":doRecover,});
           { svelteHTML.createElement("h3", {});t("Recover your account"); }
           { svelteHTML.createElement("p", { "class":`muted small`,});t("recover.explain"); }
           { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("E-mail"); } { svelteHTML.createElement("input", {      "type":`email`,"autocomplete":`username`,"required":true,"bind:value":email,});/*Ωignore_startΩ*/() => email = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
           { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Recovery key"); } { svelteHTML.createElement("input", {          "class":`mono`,"placeholder":`PPR1-…`,"autocomplete":`off`,"spellcheck":`false`,"required":true,"bind:value":recoveryKey,});/*Ωignore_startΩ*/() => recoveryKey = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
           { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("New master password"); } { svelteHTML.createElement("input", {        "type":`password`,"autocomplete":`new-password`,"minlength":12,"required":true,"bind:value":password,});/*Ωignore_startΩ*/() => password = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
           { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Confirm master password"); } { svelteHTML.createElement("input", {      "type":`password`,"autocomplete":`new-password`,"required":true,"bind:value":confirm,});/*Ωignore_startΩ*/() => confirm = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
          if(error){ { svelteHTML.createElement("p", {   "class":`error`,"role":`alert`,});error; }}
           { svelteHTML.createElement("button", {   "class":`primary`,"disabled":busy,});busy ? t("Working…") : t("Recover"); }
           { svelteHTML.createElement("button", {     "type":`button`,"class":`ghost small`,"onclick":() => (tab = "login"),});t("Back"); }
         }
      }else{
         { svelteHTML.createElement("form", {   "class":`stack`,"onsubmit":doCreate,});
           { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("E-mail"); } { svelteHTML.createElement("input", {      "type":`email`,"autocomplete":`username`,"required":true,"bind:value":email,});/*Ωignore_startΩ*/() => email = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
          if(useBootstrap){
             { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Bootstrap token"); } { svelteHTML.createElement("input", {    "autocomplete":`off`,"required":true,"bind:value":bootstrap,});/*Ωignore_startΩ*/() => bootstrap = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
          }else{
             { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Invite code"); } { svelteHTML.createElement("input", {      "class":`mono`,"autocomplete":`off`,"required":true,"bind:value":invite,});/*Ωignore_startΩ*/() => invite = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
          }
           { svelteHTML.createElement("label", { "class":`check small muted`,});
             { svelteHTML.createElement("input", {    "type":`checkbox`,"bind:checked":useBootstrap,});/*Ωignore_startΩ*/() => useBootstrap = __sveltets_2_any(null);/*Ωignore_endΩ*/}
            t("First account on this server? Use the bootstrap token.");
           }
           { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Master password"); } { svelteHTML.createElement("input", {        "type":`password`,"autocomplete":`new-password`,"minlength":12,"required":true,"bind:value":password,});/*Ωignore_startΩ*/() => password = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
           { svelteHTML.createElement("label", { "class":`field`,}); { svelteHTML.createElement("span", {});t("Confirm master password"); } { svelteHTML.createElement("input", {      "type":`password`,"autocomplete":`new-password`,"required":true,"bind:value":confirm,});/*Ωignore_startΩ*/() => confirm = __sveltets_2_any(null);/*Ωignore_endΩ*/} }
          if(error){ { svelteHTML.createElement("p", {   "class":`error`,"role":`alert`,});error; }}
           { svelteHTML.createElement("button", {   "class":`primary`,"disabled":busy,});busy ? t("Working…") : t("Create account"); }
         }
      }
     }
   }
 }
};
return { props: {} as Record<string, never>, exports: {}, bindings: __sveltets_$$bindings(''), slots: {}, events: {} }}
const Welcome__SvelteComponent_ = __sveltets_2_fn_component($$render());
/*Ωignore_startΩ*/type Welcome__SvelteComponent_ = ReturnType<typeof Welcome__SvelteComponent_>;
/*Ωignore_endΩ*/export default Welcome__SvelteComponent_;