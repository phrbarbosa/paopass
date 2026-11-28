type $$ComponentProps = {
    label: string;
    checked?: boolean | undefined;
    hint?: string;
    disabled?: boolean;
    id?: string;
};
declare const Checkbox: import("svelte").Component<$$ComponentProps, {}, "checked">;
type Checkbox = ReturnType<typeof Checkbox>;
export default Checkbox;
