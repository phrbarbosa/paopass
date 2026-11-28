import type { Snippet } from "svelte";
type $$ComponentProps = {
    tone?: "neutral" | "accent" | "ok" | "warn" | "danger";
    children: Snippet;
};
declare const Badge: import("svelte").Component<$$ComponentProps, {}, "">;
type Badge = ReturnType<typeof Badge>;
export default Badge;
