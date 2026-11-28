import type { Snippet } from "svelte";
import type { IconName } from "../icons.ts";
type $$ComponentProps = {
    icon: IconName;
    title: string;
    body?: string;
    children?: Snippet;
};
declare const EmptyState: import("svelte").Component<$$ComponentProps, {}, "">;
type EmptyState = ReturnType<typeof EmptyState>;
export default EmptyState;
