type $$ComponentProps = {
    label: string;
    checked?: boolean | undefined;
    hint?: string;
    disabled?: boolean;
    onchange?: (v: boolean) => void;
    id?: string;
};
declare const Switch: import("svelte").Component<$$ComponentProps, {}, "checked">;
type Switch = ReturnType<typeof Switch>;
export default Switch;
