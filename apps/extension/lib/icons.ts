/**
 * Inline SVG icons: path data from Lucide (https://lucide.dev, ISC License,
 * Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT);
 * all other copyright (c) for Lucide are held by Lucide Contributors 2022).
 * Each icon is a list of SVG child elements on a 24×24 grid, stroke-based.
 */
export type IconNode = readonly ["path" | "circle" | "rect", Readonly<Record<string, string>>];

const p = (d: string): IconNode => ["path", { d }];
const c = (cx: number, cy: number, r: number): IconNode => ["circle", { cx: String(cx), cy: String(cy), r: String(r) }];
const r = (x: number, y: number, width: number, height: number, rx = 2): IconNode => [
  "rect",
  { x: String(x), y: String(y), width: String(width), height: String(height), rx: String(rx) },
];

export const ICONS = {
  key: [
    p(
      "M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z",
    ),
    c(16.5, 7.5, 0.5),
  ],
  x: [p("M18 6 6 18"), p("m6 6 12 12")],
  check: [p("M20 6 9 17l-5-5")],
  back: [p("m12 19-7-7 7-7"), p("M19 12H5")],
  search: [c(11, 11, 8), p("m21 21-4.3-4.3")],
  lock: [r(3, 11, 18, 11), p("M7 11V7a5 5 0 0 1 10 0v4")],
  logout: [p("M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"), p("m16 17 5-5-5-5"), p("M21 12H9")],
  external: [p("M15 3h6v6"), p("M10 14 21 3"), p("M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6")],
  copy: [r(8, 8, 14, 14), p("M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2")],
  eye: [p("M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"), c(12, 12, 3)],
  eyeOff: [
    p("M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"),
    p("M14.084 14.158a3 3 0 0 1-4.242-4.242"),
    p("M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"),
    p("m2 2 20 20"),
  ],
  plus: [p("M5 12h14"), p("M12 5v14")],
  pencil: [
    p("M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"),
    p("m15 5 4 4"),
  ],
  settings: [
    p(
      "M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z",
    ),
    c(12, 12, 3),
  ],
  refresh: [
    p("M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"),
    p("M21 3v5h-5"),
    p("M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"),
    p("M8 16H3v5"),
  ],
  wand: [
    p("M15 4V2"),
    p("M15 16v-2"),
    p("M8 9h2"),
    p("M20 9h2"),
    p("M17.8 11.8 19 13"),
    p("M15 9h.01"),
    p("M17.8 6.2 19 5"),
    p("m3 21 9-9"),
    p("M12.2 6.2 11 5"),
  ],
  mail: [r(2, 4, 20, 16), p("m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7")],
  card: [r(2, 5, 20, 14), p("M2 10h20")],
  user: [p("M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"), c(12, 7, 4)],
  note: [p("M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"), p("M14 2v4a2 2 0 0 0 2 2h4"), p("M16 13H8"), p("M16 17H8")],
  wifi: [p("M12 20h.01"), p("M2 8.82a15 15 0 0 1 20 0"), p("M5 12.859a10 10 0 0 1 14 0"), p("M8.5 16.429a5 5 0 0 1 7 0")],
  terminal: [p("m4 17 6-6-6-6"), p("M12 19h8")],
  box: [
    p("M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"),
    p("m3.3 7 8.7 5 8.7-5"),
    p("M12 22V12"),
  ],
  star: [
    p(
      "M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z",
    ),
  ],
  clock: [c(12, 12, 10), p("M12 6v6l4 2")],
  alert: [
    p(
      "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
    ),
    p("M12 8v4"),
    p("M12 16h.01"),
  ],
  server: [r(2, 2, 20, 8), r(2, 14, 20, 8), p("M6 6h.01"), p("M6 18h.01")],
} as const satisfies Record<string, readonly IconNode[]>;

export type IconName = keyof typeof ICONS;

export const TYPE_ICON: Record<string, IconName> = {
  login: "key",
  note: "note",
  card: "card",
  identity: "user",
  sshKey: "terminal",
  wifi: "wifi",
  alias: "mail",
  custom: "box",
};

const SVG_NS = "http://www.w3.org/2000/svg";

/** Build an icon as DOM nodes (content script: no markup strings anywhere). */
export function svgIcon(name: IconName, size = 16): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  for (const [k, v] of Object.entries({
    width: String(size),
    height: String(size),
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    focusable: "false",
  }))
    svg.setAttribute(k, v);
  for (const [tag, attrs] of ICONS[name]) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.appendChild(el);
  }
  return svg;
}
