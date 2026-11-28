import { mount } from "svelte";
import "@paopass/ui/base.css";
import "virtual:themes.css";
import "./app.css";
import App from "./App.svelte";

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

mount(App, { target: document.getElementById("app")! });
