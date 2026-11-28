import type { Snippet } from "svelte";
import type { HTMLButtonAttributes } from "svelte/elements";
import type { IconName } from "../icons.ts";
type Variant = "primary" | "secondary" | "ghost" | "danger" | "danger-ghost";
type $$ComponentProps = HTMLButtonAttributes & {
    variant?: Variant;
    size?: "sm" | "md" | "lg";
    icon?: IconName;
    iconRight?: IconName;
    loading?: boolean;
    full?: boolean;
    href?: string;
    children?: Snippet;
};
declare const Button: import("svelte").Component<$$ComponentProps, {}, "">;
type Button = ReturnType<typeof Button>;
export default Button;
