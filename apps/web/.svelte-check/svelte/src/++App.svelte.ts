///<reference types="svelte" />
;
import { app, boot } from "./lib/app.svelte.ts";
import { t } from "./lib/i18n.ts";
import Welcome from "./screens/Welcome.svelte";
import Unlock from "./screens/Unlock.svelte";
import EmergencyKit from "./screens/EmergencyKit.svelte";
import Vault from "./screens/Vault.svelte";
import SendView from "./screens/SendView.svelte";
function $$render() {

  
  
  
  
  
  
  

  const isSend = location.pathname === "/send";
  if (!isSend) boot();
;
async () => {

if(isSend){
   { const $$_weiVdneS0C = __sveltets_2_ensureComponent(SendView); new $$_weiVdneS0C({ target: __sveltets_2_any(), props: {}});}
} else if (app.phase === "loading"){
   { svelteHTML.createElement("div", { "class":`center-screen muted`,});t("Working…"); }
} else if (app.phase === "welcome"){
   { const $$_emocleW0C = __sveltets_2_ensureComponent(Welcome); new $$_emocleW0C({ target: __sveltets_2_any(), props: {}});}
} else if (app.phase === "locked"){
   { const $$_kcolnU0C = __sveltets_2_ensureComponent(Unlock); new $$_kcolnU0C({ target: __sveltets_2_any(), props: {}});}
} else if (app.phase === "kit"){
   { const $$_tiKycnegremE0C = __sveltets_2_ensureComponent(EmergencyKit); new $$_tiKycnegremE0C({ target: __sveltets_2_any(), props: {}});}
}else{
   { const $$_tluaV0C = __sveltets_2_ensureComponent(Vault); new $$_tluaV0C({ target: __sveltets_2_any(), props: {}});}
}

if(app.toast){
   { svelteHTML.createElement("div", {   "class":`toast`,"role":`status`,});app.toast; }
}
};
return { props: {} as Record<string, never>, exports: {}, bindings: "", slots: {}, events: {} }}
const App__SvelteComponent_ = __sveltets_2_isomorphic_component(__sveltets_2_with_any_event($$render()));
/*Ωignore_startΩ*/type App__SvelteComponent_ = InstanceType<typeof App__SvelteComponent_>;
/*Ωignore_endΩ*/export default App__SvelteComponent_;