import { mount } from "svelte";
import App from "./App.svelte";
import { initUi } from "../../lib/theme.ts";
import "../../lib/tokens.css";
import "../../lib/ui/base.css";
import "./popup.css";

void initUi().then(() => mount(App, { target: document.getElementById("app")! }));
