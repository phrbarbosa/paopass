import type { HTMLButtonAttributes } from "svelte/elements";
import type { IconName } from "../icons.ts";
type $$ComponentProps = HTMLButtonAttributes & {
    icon: IconName;
    label: string;
    size?: "sm" | "md";
    variant?: "ghost" | "secondary";
    pressed?: boolean;
};
declare const IconButton: import("svelte").Component<$$ComponentProps, {}, "">;
type IconButton = ReturnType<typeof IconButton>;
export default IconButton;
