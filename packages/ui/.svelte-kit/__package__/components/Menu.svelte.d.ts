import type { IconName } from "../icons.ts";
import type { MenuItem } from "../menu.ts";
type $$ComponentProps = {
    items: MenuItem[];
    label?: string;
    icon?: IconName;
};
declare const Menu: import("svelte").Component<$$ComponentProps, {}, "">;
type Menu = ReturnType<typeof Menu>;
export default Menu;
