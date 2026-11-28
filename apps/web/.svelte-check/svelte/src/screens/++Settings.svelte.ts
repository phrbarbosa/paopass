///<reference types="svelte" />
;
import { encryptExport, publicKeyFingerprint } from "@paopass/core";
import { renderSVG } from "uqr";
import CopyField from "../components/CopyField.svelte";
import { app, toast } from "../lib/app.svelte.ts";
import { fmtDate, getLang, setLang, t } from "../lib/i18n.ts";
function $$render() {

  
  
  
  
  

  const s = $derived(app.session!);
  const isAdmin = $derived(s.role === "owner" || s.role === "admin");
  const fingerprint = $derived(publicKeyFingerprint(s.userId, s.publicKeys));

  type Device = { id: string; name: string; lastSeenAt: number; createdAt: number; revokedAt: number | null; current: boolean };
  type AuditEvent = { at: number; event: string; ip: string | null; country: string | null; ua: string };
  type Invite = { id: string; email: string; role: string; expiresAt: number; usedAt: number | null };
  type User = { id: string; email: string; role: string; disabledAt: number | null; lastSeenAt: number | null };

  let devices = $state<Device[]>([]);
  let events = $state<AuditEvent[]>([]);
  let invites = $state<Invite[]>([]);
  let users = $state<User[]>([]);
  let inviteEmail = $state("");
  let inviteRole = $state<"member" | "admin">("member");
  let inviteLink = $state("");
  let error = $state("");

  async function load() {
    try {
      devices = (await s.api.request<{ devices: Device[] }>("GET", "/account/devices")).devices;
      events = (await s.api.request<{ events: AuditEvent[] }>("GET", "/account/audit")).events;
      if (isAdmin) {
        invites = (await s.api.request<{ invites: Invite[] }>("GET", "/admin/invites")).invites;
        users = (await s.api.request<{ users: User[] }>("GET", "/admin/users")).users;
      }
    } catch (e) {
      error = String((e as Error).message ?? e);
    }
  }
  load();

  async function revoke(d: Device) {
    if (!confirm(`${t("Revoke")} "${d.name}"?`)) return;
    await s.api.request("DELETE", `/account/devices/${d.id}`);
    await load();
  }

  async function createInvite(e: SubmitEvent) {
    e.preventDefault();
    try {
      const r = await s.api.request<{ code: string; email: string }>("POST", "/admin/invites", { email: inviteEmail, role: inviteRole });
      inviteLink = `${location.origin}/#invite=${encodeURIComponent(r.code)}&email=${encodeURIComponent(r.email)}`;
      inviteEmail = "";
      await load();
    } catch (err) {
      toast(String((err as Error).message ?? err));
    }
  }

  async function setDisabled(u: User, disabled: boolean) {
    await s.api.request("PUT", `/admin/users/${u.id}`, { disabled });
    await load();
  }

  function setAutoLock(e: Event & { currentTarget: HTMLSelectElement }) {
    app.autoLockMin = Number(e.currentTarget.value);
    try {
      localStorage.setItem("paopass:autolock", String(app.autoLockMin));
    } catch {
      /* ignore */
    }
  }

  // ----- recovery kit -----
  let recEnabled = $state<boolean | null>(null);
  let recPw = $state("");
  let newRk = $state("");
  (async () => (recEnabled = (await s.recoveryStatus()).enabled))().catch(() => {});
  async function createRecovery(e: SubmitEvent) {
    e.preventDefault();
    try {
      newRk = await s.setupRecovery(recPw);
      recPw = "";
      recEnabled = true;
    } catch (err) {
      toast(String((err as Error).message ?? err));
    }
  }

  // ----- two-factor -----
  let tfa = $state<{ enabled: boolean; recoveryCodesLeft?: number } | null>(null);
  let enrol = $state<{ uri: string; secret: string; ticket: string } | null>(null);
  let tfaCode = $state("");
  let tfaPw = $state("");
  let recovery = $state<string[]>([]);
  async function loadTfa() {
    tfa = await s.twoFactorStatus();
  }
  loadTfa();
  async function confirmTfa(e: SubmitEvent) {
    e.preventDefault();
    try {
      recovery = (await s.confirmTotp(enrol!.ticket, tfaCode)).recoveryCodes;
      enrol = null;
      tfaCode = "";
      await loadTfa();
    } catch (err) {
      toast(String((err as Error).message ?? err));
    }
  }
  async function disableTfa(e: SubmitEvent) {
    e.preventDefault();
    try {
      await s.disableTwoFactor(tfaCode, tfaPw);
      tfaCode = tfaPw = "";
      await loadTfa();
    } catch (err) {
      toast(String((err as Error).message ?? err));
    }
  }
  function downloadCodes() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([`PaoPass recovery codes for ${s.email}\n\n${recovery.join("\n")}\n`], { type: "text/plain" }));
    a.download = "PaoPass-recovery-codes.txt";
    a.click();
  }

  let exportPw = $state("");
  let exporting = $state(false);
  async function doExport(encrypted: boolean) {
    if (!encrypted && !confirm(t("export.plainWarn"))) return;
    exporting = true;
    try {
      const data = s.exportData();
      const stamp = new Date().toISOString().slice(0, 10);
      const blob = encrypted
        ? new Blob([(await encryptExport(data, exportPw)) as Uint8Array<ArrayBuffer>], { type: "application/octet-stream" })
        : new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `paopass-export-${stamp}.${encrypted ? "ppx" : "json"}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      exportPw = "";
    } catch (e) {
      toast(String((e as Error).message ?? e));
    } finally {
      exporting = false;
    }
  }

  async function logout() {
    if (!confirm(t("Log out of this device") + "?")) return;
    await s.logout();
    app.session = null;
    app.locked = null;
    app.phase = "welcome";
  }
;
async () => {

 { svelteHTML.createElement("h1", {});t("Settings"); }
if(error){ { svelteHTML.createElement("p", { "class":`error`,});error; }}

 { svelteHTML.createElement("section", { "class":`card stack`,});
   { svelteHTML.createElement("h2", {});t("Account"); }
   { svelteHTML.createElement("dl", { "class":`kv`,});
     { svelteHTML.createElement("dt", {});t("E-mail"); } { svelteHTML.createElement("dd", {}); { svelteHTML.createElement("span", { "class":`val`,});s.email; }  { svelteHTML.createElement("span", { "class":`badge`,});t(s.role); } }
     { svelteHTML.createElement("dt", {});t("Secret Key"); } { svelteHTML.createElement("dd", {});  { const $$_dleiFypoC3C = __sveltets_2_ensureComponent(CopyField); new $$_dleiFypoC3C({ target: __sveltets_2_any(), props: {  "value":s.secretKey,"secret":true,"mono":true,}});} }
     { svelteHTML.createElement("dt", {});t("Your fingerprint"); } { svelteHTML.createElement("dd", {}); { svelteHTML.createElement("span", { "class":`val mono small`,});fingerprint; } }
   }
   { svelteHTML.createElement("p", { "class":`muted small`,});t("fingerprint.explain"); }
   { svelteHTML.createElement("div", { "class":`row wrap`,});
     { svelteHTML.createElement("label", { "class":`row small`,});t("Auto-lock after");
       { svelteHTML.createElement("select", {     "style":`width:auto`,"value":String(app.autoLockMin),"onchange":setAutoLock,});
           for(let m of __sveltets_2_ensureArray(([1, 5, 15, 30, 60, 240]))){m; { svelteHTML.createElement("option", { "value":String(m),});m; t("minutes"); }}
       }
     }
     { svelteHTML.createElement("label", { "class":`row small`,});t("Language");
       { svelteHTML.createElement("select", {     "style":`width:auto`,"value":getLang(),"onchange":(e) => setLang((e.currentTarget as HTMLSelectElement).value),});
         { svelteHTML.createElement("option", { "value":`en`,});  } { svelteHTML.createElement("option", { "value":`pt`,});  }
       }
     }
     { svelteHTML.createElement("span", { "class":`spacer`,}); }
     { svelteHTML.createElement("button", {   "class":`danger`,"onclick":logout,});t("Log out of this device"); }
   }
 }

 { svelteHTML.createElement("section", {   "class":`card stack`,"style":`margin-top:1rem`,});
   { svelteHTML.createElement("h2", {});t("Recovery Kit"); if(recEnabled){ { svelteHTML.createElement("span", { "class":`badge`,});t("Enabled"); }} }
   { svelteHTML.createElement("p", { "class":`muted small`,});t("recovery.explain"); }
  if(newRk){
     { svelteHTML.createElement("div", { "class":`secret-key`,});newRk; }
     { svelteHTML.createElement("div", { "class":`row`,});  { const $$_dleiFypoC2C = __sveltets_2_ensureComponent(CopyField); new $$_dleiFypoC2C({ target: __sveltets_2_any(), props: {  "value":newRk,"mono":true,}});} { svelteHTML.createElement("span", { "class":`spacer`,}); } { svelteHTML.createElement("button", {   "class":`primary`,"onclick":() => (newRk = ""),});t("Done"); } }
  }else{
     { svelteHTML.createElement("form", {   "class":`row wrap`,"onsubmit":createRecovery,});
       { svelteHTML.createElement("input", {          "type":`password`,"autocomplete":`current-password`,"placeholder":t("Master password"),"required":true,"bind:value":recPw,"style":`flex:1 1 14rem`,});/*Ωignore_startΩ*/() => recPw = __sveltets_2_any(null);/*Ωignore_endΩ*/}
       { svelteHTML.createElement("button", { "class":`primary`,});recEnabled ? t("Replace recovery key") : t("Create recovery key"); }
     }
  }
 }

 { svelteHTML.createElement("section", {   "class":`card stack`,"style":`margin-top:1rem`,});
   { svelteHTML.createElement("h2", {});t("Two-factor authentication"); if(tfa?.enabled){ { svelteHTML.createElement("span", { "class":`badge`,});t("Enabled"); }} }
   { svelteHTML.createElement("p", { "class":`muted small`,});t("2fa.explain"); }
  if(recovery.length){
     { svelteHTML.createElement("p", {});t("2fa.recovery"); }
     { svelteHTML.createElement("pre", {   "class":`secret-key`,"style":`text-align:left`,});recovery.join("\n"); }
     { svelteHTML.createElement("div", { "class":`row`,}); { svelteHTML.createElement("button", { "onclick":downloadCodes,});t("Download codes"); } { svelteHTML.createElement("button", {   "class":`primary`,"onclick":() => (recovery = []),});t("Done"); } }
  } else if (enrol){
     { svelteHTML.createElement("p", { "class":`small`,});t("2fa.scan"); }
     { svelteHTML.createElement("div", {   "class":`qr`,"style":`width:180px;background:#fff;padding:8px;border-radius:8px`,}); renderSVG(enrol.uri); }
     { svelteHTML.createElement("div", { "class":`row`,});  { const $$_dleiFypoC2C = __sveltets_2_ensureComponent(CopyField); new $$_dleiFypoC2C({ target: __sveltets_2_any(), props: {  "value":enrol.secret,"mono":true,}});} }
     { svelteHTML.createElement("form", {   "class":`row`,"onsubmit":confirmTfa,});
       { svelteHTML.createElement("input", {            "class":`mono`,"inputmode":`numeric`,"autocomplete":`one-time-code`,"placeholder":`123456`,"required":true,"bind:value":tfaCode,"style":`width:10rem`,});/*Ωignore_startΩ*/() => tfaCode = __sveltets_2_any(null);/*Ωignore_endΩ*/}
       { svelteHTML.createElement("button", { "class":`primary`,});t("Confirm"); }
       { svelteHTML.createElement("button", {     "type":`button`,"class":`ghost`,"onclick":() => (enrol = null),});t("Cancel"); }
     }
  } else if (tfa?.enabled){
     { svelteHTML.createElement("p", { "class":`small muted`,});tfa.recoveryCodesLeft; t("recovery codes left"); }
     { svelteHTML.createElement("form", {   "class":`row wrap`,"onsubmit":disableTfa,});
       { svelteHTML.createElement("input", {        "class":`mono`,"placeholder":t("Code to disable"),"required":true,"bind:value":tfaCode,"style":`width:12rem`,});/*Ωignore_startΩ*/() => tfaCode = __sveltets_2_any(null);/*Ωignore_endΩ*/}
       { svelteHTML.createElement("input", {          "type":`password`,"autocomplete":`current-password`,"placeholder":t("Master password"),"required":true,"bind:value":tfaPw,"style":`width:14rem`,});/*Ωignore_startΩ*/() => tfaPw = __sveltets_2_any(null);/*Ωignore_endΩ*/}
       { svelteHTML.createElement("button", { "class":`danger`,});t("Disable"); }
     }
  } else if (tfa){
     { svelteHTML.createElement("form", {   "class":`row wrap`,"onsubmit":async (e) => {
      e.preventDefault();
      try { enrol = await s.startTotp(tfaPw); tfaPw = ""; } catch (err) { toast(String((err as Error).message ?? err)); }
    },});
       { svelteHTML.createElement("input", {          "type":`password`,"autocomplete":`current-password`,"placeholder":t("Master password"),"required":true,"bind:value":tfaPw,"style":`flex:1 1 14rem`,});/*Ωignore_startΩ*/() => tfaPw = __sveltets_2_any(null);/*Ωignore_endΩ*/}
       { svelteHTML.createElement("button", { "class":`primary`,});t("Enable"); }
     }
  }
 }

 { svelteHTML.createElement("section", {   "class":`card stack`,"style":`margin-top:1rem`,});
   { svelteHTML.createElement("h2", {});t("Export"); }
   { svelteHTML.createElement("p", { "class":`muted small`,});t("export.explain"); }
   { svelteHTML.createElement("div", { "class":`row wrap`,});
     { svelteHTML.createElement("input", {          "type":`password`,"autocomplete":`new-password`,"placeholder":t("Export password (min. 8)"),"bind:value":exportPw,"style":`flex:1 1 14rem`,});/*Ωignore_startΩ*/() => exportPw = __sveltets_2_any(null);/*Ωignore_endΩ*/}
     { svelteHTML.createElement("button", {     "class":`primary`,"disabled":exporting || exportPw.length < 8,"onclick":() => doExport(true),});t("Download encrypted export"); }
     { svelteHTML.createElement("button", {     "class":`ghost small`,"disabled":exporting,"onclick":() => doExport(false),});t("Unencrypted JSON"); }
   }
 }

 { svelteHTML.createElement("section", {   "class":`card stack`,"style":`margin-top:1rem`,});
   { svelteHTML.createElement("h2", {});t("Devices"); }
   { svelteHTML.createElement("table", { "class":`table`,});
     { svelteHTML.createElement("tbody", {});
         for(let d of __sveltets_2_ensureArray(devices.filter((d) => !d.revokedAt))){d.id;
         { svelteHTML.createElement("tr", {});
           { svelteHTML.createElement("td", {});d.name; if(d.current){ { svelteHTML.createElement("span", { "class":`badge`,});t("This device"); }} }
           { svelteHTML.createElement("td", { "class":`small muted`,});t("Last seen"); fmtDate(d.lastSeenAt); }
           { svelteHTML.createElement("td", { "style":`text-align:right`,});if(!d.current){ { svelteHTML.createElement("button", {   "class":`danger small`,"onclick":() => revoke(d),});t("Revoke"); }} }
         }
      }
     }
   }
 }

if(isAdmin){
   { svelteHTML.createElement("section", {   "class":`card stack`,"style":`margin-top:1rem`,});
     { svelteHTML.createElement("h2", {});t("Family & invites"); }
     { svelteHTML.createElement("form", {   "class":`row wrap`,"onsubmit":createInvite,});
       { svelteHTML.createElement("input", {        "type":`email`,"required":true,"placeholder":t("E-mail"),"bind:value":inviteEmail,"style":`flex:1 1 14rem`,});/*Ωignore_startΩ*/() => inviteEmail = __sveltets_2_any(null);/*Ωignore_endΩ*/}
       { svelteHTML.createElement("select", {   "bind:value":inviteRole,"style":`width:auto`,});/*Ωignore_startΩ*/() => inviteRole = __sveltets_2_any(null);/*Ωignore_endΩ*/
         { svelteHTML.createElement("option", { "value":`member`,});t("member"); }
        if(s.role === "owner"){ { svelteHTML.createElement("option", { "value":`admin`,});t("admin"); }}
       }
       { svelteHTML.createElement("button", { "class":`primary`,});t("Create invite"); }
     }
    if(inviteLink){
       { svelteHTML.createElement("p", { "class":`small`,});t("invite.share"); }
       { svelteHTML.createElement("div", { "class":`row`,});  { const $$_dleiFypoC2C = __sveltets_2_ensureComponent(CopyField); new $$_dleiFypoC2C({ target: __sveltets_2_any(), props: {  "value":inviteLink,"mono":true,}});} }
    }
     { svelteHTML.createElement("h3", {});t("People"); }
     { svelteHTML.createElement("table", { "class":`table`,});
       { svelteHTML.createElement("tbody", {});
           for(let u of __sveltets_2_ensureArray(users)){u.id;
           { svelteHTML.createElement("tr", {});
             { svelteHTML.createElement("td", {});u.email;  { svelteHTML.createElement("span", { "class":`badge`,});t(u.role); } }
             { svelteHTML.createElement("td", { "class":`small muted`,});t("Last seen"); fmtDate(u.lastSeenAt); }
             { svelteHTML.createElement("td", { "style":`text-align:right`,});
              if(u.id !== s.userId && u.role !== "owner"){
                if(u.disabledAt){ { svelteHTML.createElement("button", {   "class":`small`,"onclick":() => setDisabled(u, false),});t("Enable"); }
                }else{ { svelteHTML.createElement("button", {   "class":`danger small`,"onclick":() => setDisabled(u, true),});t("Disable"); }}
              }
             }
           }
        }
           for(let i of __sveltets_2_ensureArray(invites.filter((i) => !i.usedAt && i.expiresAt > Date.now()))){i.id;
           { svelteHTML.createElement("tr", { "class":`muted`,}); { svelteHTML.createElement("td", {});i.email;  { svelteHTML.createElement("span", { "class":`badge`,});t(i.role); } } { svelteHTML.createElement("td", { "class":`small`,}); fmtDate(i.expiresAt); } { svelteHTML.createElement("td", {}); } }
        }
       }
     }
   }
}

 { svelteHTML.createElement("section", {   "class":`card stack`,"style":`margin-top:1rem`,});
   { svelteHTML.createElement("h2", {});t("Activity"); }
   { svelteHTML.createElement("table", { "class":`table small`,});
     { svelteHTML.createElement("tbody", {});
          for(let e of __sveltets_2_ensureArray((events.slice(0, 50)))){let i = 1;i;
         { svelteHTML.createElement("tr", {}); { svelteHTML.createElement("td", {});fmtDate(e.at); } { svelteHTML.createElement("td", { "class":`mono`,});e.event; } { svelteHTML.createElement("td", { "class":`muted`,});e.country ?? ""; e.ip ?? ""; } }
      }
     }
   }
 }
};
return { props: {} as Record<string, never>, exports: {}, bindings: __sveltets_$$bindings(''), slots: {}, events: {} }}
const Settings__SvelteComponent_ = __sveltets_2_fn_component($$render());
/*Ωignore_startΩ*/type Settings__SvelteComponent_ = ReturnType<typeof Settings__SvelteComponent_>;
/*Ωignore_endΩ*/export default Settings__SvelteComponent_;