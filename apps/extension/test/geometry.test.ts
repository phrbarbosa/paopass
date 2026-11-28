import { describe, expect, it } from "vitest";
import {
  clipPathHides,
  clipRect,
  effectiveOpacity,
  filterOpacity,
  intersect,
  mostlyVisible,
  outsideDocument,
  rect,
  samplePoints,
  uncovered,
  usable,
} from "../lib/geometry.ts";

describe("geometry", () => {
  it("intersects rects", () => {
    expect(intersect(rect(0, 0, 10, 10), rect(5, 5, 10, 10))).toEqual(rect(5, 5, 5, 5));
    expect(intersect(rect(0, 0, 10, 10), rect(20, 20, 5, 5))).toBeNull();
  });

  it("detects a field clipped to a sliver by an overflow:hidden parent", () => {
    const field = rect(0, 0, 200, 30);
    const parent = rect(0, 0, 200, 1);
    expect(mostlyVisible(field, clipRect(field, [parent]))).toBe(false);
    expect(mostlyVisible(field, clipRect(field, [rect(0, 0, 400, 400)]))).toBe(true);
  });

  it("rejects zero/tiny sizes", () => {
    expect(usable(rect(0, 0, 1, 1))).toBe(false);
    expect(usable(rect(0, 0, 0, 30))).toBe(false);
    expect(usable(null)).toBe(false);
    expect(usable(rect(0, 0, 100, 20))).toBe(true);
  });

  it("multiplies opacity along the ancestor chain, including filter: opacity()", () => {
    expect(effectiveOpacity([{ opacity: "1", filter: "none" }])).toBe(1);
    expect(
      effectiveOpacity([
        { opacity: "0.3", filter: "none" },
        { opacity: "0.3", filter: "none" },
      ]),
    ).toBeCloseTo(0.09);
    expect(effectiveOpacity([{ opacity: "1", filter: "opacity(5%)" }])).toBeCloseTo(0.05);
    expect(filterOpacity("blur(2px) opacity(0.5) opacity(0.5)")).toBeCloseTo(0.25);
  });

  it("recognises clip-paths that hide everything", () => {
    expect(clipPathHides("none")).toBe(false);
    expect(clipPathHides("inset(50%)")).toBe(true);
    expect(clipPathHides("inset(100% 0 0 0)")).toBe(true);
    expect(clipPathHides("circle(0px at 50% 50%)")).toBe(true);
    expect(clipPathHides("polygon(0 0)")).toBe(true);
    expect(clipPathHides("inset(0 round 8px)")).toBe(false);
  });

  it("samples the centre first", () => {
    const pts = samplePoints(rect(0, 0, 100, 40));
    expect(pts[0]).toEqual([50, 20]);
    expect(pts).toHaveLength(5);
  });

  it("needs the centre and most points uncovered", () => {
    expect(uncovered([true, true, true, false, false])).toBe(true);
    expect(uncovered([false, true, true, true, true])).toBe(false);
    expect(uncovered([true, false, false, false, true])).toBe(false);
    expect(uncovered([])).toBe(false);
  });

  it("detects elements moved outside the document", () => {
    const doc = { width: 1200, height: 3000 };
    expect(outsideDocument(rect(-9999, 10, 200, 30), { x: 0, y: 0 }, doc)).toBe(true);
    expect(outsideDocument(rect(10, -500, 200, 30), { x: 0, y: 0 }, doc)).toBe(true);
    // Below the fold but on the page: reachable by scrolling.
    expect(outsideDocument(rect(10, 1500, 200, 30), { x: 0, y: 0 }, doc)).toBe(false);
    // Scrolled past: negative viewport y but positive document y.
    expect(outsideDocument(rect(10, -200, 200, 30), { x: 0, y: 1000 }, doc)).toBe(false);
  });
});
