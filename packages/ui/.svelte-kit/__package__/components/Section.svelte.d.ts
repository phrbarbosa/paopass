import type { Snippet } from "svelte";
import type { IconName } from "../icons.ts";
type $$ComponentProps = {
    title?: string;
    description?: string;
    icon?: IconName;
    tone?: "default" | "danger";
    actions?: Snippet;
    children?: Snippet;
};
declare const Section: import("svelte").Component<$$ComponentProps, {}, "">;
type Section = ReturnType<typeof Section>;
export default Section;
