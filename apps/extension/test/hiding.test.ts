import { describe, expect, it } from "vitest";
import {
  EFFECT_PROPS,
  MIN_OPACITY,
  colorAlpha,
  effectiveOpacity,
  effectsIdentity,
  filterHides,
  gap,
  mostlyVisible,
  clipRect,
  rect,
  sameColorAsBackground,
  textHidden,
  usable,
  type EffectStyle,
} from "../lib/geometry.ts";
import { displayUsername } from "../lib/instance.ts";
import { admitSubmit, pickFillFrame } from "../lib/policy.ts";
import { isContentRequest } from "../lib/messages.ts";

const text = (over: Partial<Parameters<typeof textHidden>[0]> = {}) => ({
  color: "rgb(20, 20, 20)",
  textFillColor: "rgb(20, 20, 20)",
  fontSize: "16px",
  textIndent: "0px",
  ...over,
});

describe("hidden-field techniques (fields that must never receive card or identity data)", () => {
  it("rejects tiny fields (a 4×4 or 8×8 px box) but accepts normal ones", () => {
    expect(usable(rect(0, 0, 4, 4))).toBe(false);
    expect(usable(rect(0, 0, 8, 30))).toBe(false);
    expect(usable(rect(0, 0, 10, 10))).toBe(true);
    expect(usable(rect(0, 0, 200, 36))).toBe(true);
  });

  it("requires an effective opacity of at least 0.5 across ancestors", () => {
    expect(MIN_OPACITY).toBe(0.5);
    expect(effectiveOpacity([{ opacity: "0.1", filter: "none" }])).toBeLessThan(MIN_OPACITY);
    // Two ancestors at 0.7 each: 0.49.
    expect(
      effectiveOpacity([
        { opacity: "1", filter: "none" },
        { opacity: "0.7", filter: "none" },
        { opacity: "0.7", filter: "none" },
      ]),
    ).toBeLessThan(MIN_OPACITY);
    expect(effectiveOpacity([{ opacity: "1", filter: "opacity(40%)" }])).toBeLessThan(MIN_OPACITY);
    expect(effectiveOpacity([{ opacity: "0.9", filter: "none" }])).toBeGreaterThanOrEqual(MIN_OPACITY);
  });

  it("rejects fields clipped to less than half their area", () => {
    const field = rect(0, 0, 200, 40);
    expect(mostlyVisible(field, clipRect(field, [rect(0, 0, 200, 19)]))).toBe(false);
    expect(mostlyVisible(field, clipRect(field, [rect(0, 0, 200, 20)]))).toBe(true);
  });

  it("reads the alpha of every computed colour syntax", () => {
    expect(colorAlpha("transparent")).toBe(0);
    expect(colorAlpha("rgb(0, 0, 0)")).toBe(1);
    expect(colorAlpha("rgba(0, 0, 0, 0)")).toBe(0);
    expect(colorAlpha("rgba(0, 0, 0, 0.3)")).toBeCloseTo(0.3);
    expect(colorAlpha("rgb(0 0 0 / 20%)")).toBeCloseTo(0.2);
    expect(colorAlpha("oklch(0.5 0.1 30 / 0.4)")).toBeCloseTo(0.4);
    expect(colorAlpha("color(srgb 1 0 0 / .1)")).toBeCloseTo(0.1);
    expect(colorAlpha("currentcolor")).toBe(1);
  });

  it("rejects transparent or faint text, tiny fonts and text pushed out of the box", () => {
    expect(textHidden(text(), 200)).toBe(false);
    expect(textHidden(text({ color: "transparent", textFillColor: "transparent" }), 200)).toBe(true);
    expect(textHidden(text({ color: "rgba(0, 0, 0, 0.2)", textFillColor: "rgba(0, 0, 0, 0.2)" }), 200)).toBe(true);
    // Visible `color` but invisible `-webkit-text-fill-color`.
    expect(textHidden(text({ textFillColor: "rgba(0, 0, 0, 0)" }), 200)).toBe(true);
    expect(textHidden(text({ fontSize: "2px" }), 200)).toBe(true);
    expect(textHidden(text({ fontSize: "6px" }), 200)).toBe(false);
    expect(textHidden(text({ textIndent: "-9999px" }), 200)).toBe(true);
  });

  it("rejects text drawn in the colour of the background behind it", () => {
    const white = { backgroundColor: "rgb(255, 255, 255)", backgroundImage: "none" };
    const clear = { backgroundColor: "rgba(0, 0, 0, 0)", backgroundImage: "none" };
    expect(sameColorAsBackground("rgb(255, 255, 255)", [clear, clear, white])).toBe(true);
    expect(sameColorAsBackground("rgb(250, 250, 250)", [white])).toBe(true);
    expect(sameColorAsBackground("rgb(20, 20, 20)", [clear, white])).toBe(false);
    // A background image in between: unknown, so allowed (hit tests and size still apply).
    expect(
      sameColorAsBackground("rgb(255, 255, 255)", [{ backgroundColor: "rgba(0, 0, 0, 0)", backgroundImage: "url(x.png)" }, white]),
    ).toBe(false);
  });

  it("rejects filters that make a field unreadable", () => {
    expect(filterHides("none")).toBe(false);
    expect(filterHides("blur(1px)")).toBe(false);
    expect(filterHides("blur(8px)")).toBe(true);
    expect(filterHides("brightness(0)")).toBe(true);
    expect(filterHides("contrast(10%)")).toBe(true);
    expect(filterHides("brightness(0.9) contrast(1.1)")).toBe(false);
  });

  it("measures the distance between boxes for the 'near the chosen field' rule", () => {
    expect(gap(rect(0, 0, 100, 30), rect(0, 40, 100, 30))).toBe(10);
    expect(gap(rect(0, 0, 100, 30), rect(50, 10, 100, 30))).toBe(0);
    expect(gap(rect(0, 0, 100, 30), rect(0, 1300, 100, 30))).toBe(1270);
  });
});

const identity: EffectStyle = {
  opacity: "1",
  filter: "none",
  transform: "none",
  scale: "none",
  rotate: "none",
  translate: "none",
  zoom: "1",
  mixBlendMode: "normal",
  maskImage: "none",
  clipPath: "none",
  visibility: "visible",
  display: "block",
  contentVisibility: "visible",
};

describe("in-page menu anti-clickjacking style checks", () => {
  it("accepts an untouched host / <html>", () => {
    expect(effectsIdentity(identity)).toBe(true);
    expect(effectsIdentity({ ...identity, transform: "matrix(1, 0, 0, 1, 0, 0)" })).toBe(true);
    // Properties a browser does not know come back empty.
    expect(effectsIdentity({ ...identity, zoom: "", maskImage: "", contentVisibility: "" })).toBe(true);
  });

  it.each<[string, Partial<EffectStyle>]>([
    ["filter brightness(0)", { filter: "brightness(0)" }],
    ["filter blur", { filter: "blur(4px)" }],
    ["filter invert", { filter: "invert(1)" }],
    ["transform scale", { transform: "matrix(0.01, 0, 0, 0.01, 0, 0)" }],
    ["transform 3d", { transform: "matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 2)" }],
    ["scale property", { scale: "0.5" }],
    ["rotate property", { rotate: "180deg" }],
    ["translate property", { translate: "10px" }],
    ["zoom", { zoom: "0.1" }],
    ["mix-blend-mode", { mixBlendMode: "multiply" }],
    ["opacity", { opacity: "0.99" }],
    ["mask", { maskImage: "linear-gradient(transparent, transparent)" }],
    ["clip-path", { clipPath: "inset(0px 0px 50%)" }],
    ["visibility", { visibility: "hidden" }],
    ["content-visibility", { contentVisibility: "hidden" }],
  ])("rejects %s", (_, over) => {
    expect(effectsIdentity({ ...identity, ...over })).toBe(false);
  });

  it("names every checked property in CSS form", () => {
    expect(Object.keys(EFFECT_PROPS).sort()).toEqual(Object.keys(identity).sort());
    expect(EFFECT_PROPS.mixBlendMode).toBe("mix-blend-mode");
  });
});

describe("save prompt hardening", () => {
  it("limits submissions per tab and minute", () => {
    let times: number[] = [];
    const at = (now: number) => {
      const r = admitSubmit(times, now);
      times = r.times;
      return r.ok;
    };
    expect([at(0), at(1_000), at(2_000), at(3_000), at(4_000)]).toEqual([true, true, true, false, false]);
    // Refused attempts are not recorded: the window slides from the admitted ones.
    expect(at(60_000)).toBe(true);
    expect(at(61_000)).toBe(true);
    expect(at(61_500)).toBe(false);
    expect(at(62_000)).toBe(true);
  });

  it("shows a page-supplied username as short plain text", () => {
    const rlo = String.fromCharCode(0x202e);
    const lri = String.fromCharCode(0x2066);
    const lrm = String.fromCharCode(0x200e);
    expect(displayUsername(`alice${rlo}moc.live${lri}x${lrm}`)).toBe("alicemoc.livex");
    expect(displayUsername(`a${String.fromCharCode(0x85)}b${String.fromCharCode(7)}c\td  e`)).toBe("abcd e");
    const long = displayUsername("x".repeat(256));
    expect([...long]).toHaveLength(64);
    expect(long.endsWith("…")).toBe(true);
    expect(displayUsername("bob@example.com")).toBe("bob@example.com");
  });
});

describe("popup / shortcut fills go to one frame", () => {
  const f = (frameId: number, hasLogin: boolean, focused = false) => ({ frameId, hasLogin, focused });
  it("prefers the frame with the focused login field, then the top frame", () => {
    expect(pickFillFrame([f(0, true), f(3, true, true)])?.frameId).toBe(3);
    expect(pickFillFrame([f(0, true), f(3, true)])?.frameId).toBe(0);
    expect(pickFillFrame([f(5, true), f(0, false), f(2, true)])?.frameId).toBe(2);
    expect(pickFillFrame([f(0, false), f(2, false)])).toBeUndefined();
  });
});

describe("card / identity fill plan in the menu request", () => {
  it("accepts a list of known field keys only", () => {
    expect(isContentRequest({ t: "inline.open", kind: "identity", email: false, fields: ["name", "tel"] })).toBe(true);
    expect(isContentRequest({ t: "inline.open", kind: "identity", email: false, fields: ["name", "innerHTML"] })).toBe(false);
    expect(isContentRequest({ t: "inline.open", kind: "identity", email: false, fields: ["name", "name"] })).toBe(false);
    expect(isContentRequest({ t: "inline.open", kind: "card", email: false, fields: "cc-number" })).toBe(false);
  });
});
