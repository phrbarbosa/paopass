import { mount } from "svelte";
import App from "./App.svelte";
import "./styles.css";

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

mount(App, { target: document.getElementById("app")! });
