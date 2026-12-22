import { describe, expect, it } from "vitest";
import {
  getAdjacentTaskId,
  isEditableTarget,
  resolveTimelineShortcut,
} from "../keyboard-nav";

describe("getAdjacentTaskId", () => {
  it("returns null when visibleOrder is empty", () => {
    expect(getAdjacentTaskId([], null, "down")).toBeNull();
    expect(getAdjacentTaskId([], null, "up")).toBeNull();
    expect(getAdjacentTaskId([], "t1", "down")).toBeNull();
    expect(getAdjacentTaskId([], "t1", "up")).toBeNull();
  });

  it("selects first task on down and last task on up when currentId is null", () => {
    const order = ["a", "b", "c"];
    expect(getAdjacentTaskId(order, null, "down")).toBe("a");
    expect(getAdjacentTaskId(order, null, "up")).toBe("c");
  });

  it("selects first task on down and last task on up when currentId is missing from visibleOrder", () => {
    const order = ["a", "b", "c"];
    expect(getAdjacentTaskId(order, "hidden", "down")).toBe("a");
    expect(getAdjacentTaskId(order, "hidden", "up")).toBe("c");
  });

  it("moves forward and backward within visibleOrder", () => {
    const order = ["a", "b", "c", "d"];
    expect(getAdjacentTaskId(order, "a", "down")).toBe("b");
    expect(getAdjacentTaskId(order, "b", "down")).toBe("c");
    expect(getAdjacentTaskId(order, "c", "up")).toBe("b");
    expect(getAdjacentTaskId(order, "d", "up")).toBe("c");
  });

  it("clamps at the start and end of visibleOrder", () => {
    const order = ["a", "b", "c"];
    expect(getAdjacentTaskId(order, "a", "up")).toBe("a");
    expect(getAdjacentTaskId(order, "c", "down")).toBe("c");
  });

  it("handles a single-element visibleOrder", () => {
    const order = ["only"];
    expect(getAdjacentTaskId(order, null, "down")).toBe("only");
    expect(getAdjacentTaskId(order, null, "up")).toBe("only");
    expect(getAdjacentTaskId(order, "only", "down")).toBe("only");
    expect(getAdjacentTaskId(order, "only", "up")).toBe("only");
    expect(getAdjacentTaskId(order, "other", "down")).toBe("only");
    expect(getAdjacentTaskId(order, "other", "up")).toBe("only");
  });

  it("does not mutate visibleOrder", () => {
    const order = ["a", "b", "c"];
    const snap = [...order];
    getAdjacentTaskId(order, "b", "down");
    getAdjacentTaskId(order, "b", "up");
    expect(order).toEqual(snap);
  });
});

describe("isEditableTarget", () => {
  it("returns true for input, textarea, and select tags", () => {
    expect(isEditableTarget({ tagName: "INPUT" } as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget({ tagName: "textarea" } as unknown as EventTarget)).toBe(true);
    expect(isEditableTarget({ tagName: "SELECT" } as unknown as EventTarget)).toBe(true);
  });

  it("returns true for contenteditable elements and descendants", () => {
    expect(
      isEditableTarget({
        tagName: "DIV",
        isContentEditable: true,
      } as unknown as EventTarget),
    ).toBe(true);
    expect(
      isEditableTarget({
        tagName: "SPAN",
        isContentEditable: false,
        closest: (sel: string) =>
          sel.includes("contenteditable") ? { tagName: "DIV" } : null,
      } as unknown as EventTarget),
    ).toBe(true);
  });

  it("returns false for non-editable targets and nullish values", () => {
    expect(isEditableTarget(null)).toBe(false);
    expect(isEditableTarget(undefined)).toBe(false);
    expect(
      isEditableTarget({
        tagName: "BUTTON",
        isContentEditable: false,
        closest: () => null,
      } as unknown as EventTarget),
    ).toBe(false);
  });
});

describe("resolveTimelineShortcut", () => {
  it("maps t/T to jump-today and f/F to auto-fit", () => {
    expect(resolveTimelineShortcut({ key: "t" })).toBe("jump-today");
    expect(resolveTimelineShortcut({ key: "T" })).toBe("jump-today");
    expect(resolveTimelineShortcut({ key: "f" })).toBe("auto-fit");
    expect(resolveTimelineShortcut({ key: "F" })).toBe("auto-fit");
  });

  it("ignores unrelated keys", () => {
    expect(resolveTimelineShortcut({ key: "a" })).toBeNull();
    expect(resolveTimelineShortcut({ key: "Escape" })).toBeNull();
    expect(resolveTimelineShortcut({ key: "/" })).toBeNull();
    expect(resolveTimelineShortcut({ key: "?" })).toBeNull();
  });

  it("ignores shortcuts when modifier keys are held", () => {
    expect(resolveTimelineShortcut({ key: "t", ctrlKey: true })).toBeNull();
    expect(resolveTimelineShortcut({ key: "t", metaKey: true })).toBeNull();
    expect(resolveTimelineShortcut({ key: "t", altKey: true })).toBeNull();
    expect(resolveTimelineShortcut({ key: "T", shiftKey: true })).toBeNull();
    expect(resolveTimelineShortcut({ key: "f", ctrlKey: true })).toBeNull();
    expect(resolveTimelineShortcut({ key: "f", metaKey: true })).toBeNull();
    expect(resolveTimelineShortcut({ key: "f", altKey: true })).toBeNull();
    expect(resolveTimelineShortcut({ key: "F", shiftKey: true })).toBeNull();
  });

  it("ignores shortcuts when an input, textarea, select, or contenteditable target is focused", () => {
    expect(
      resolveTimelineShortcut({
        key: "t",
        target: { tagName: "INPUT" } as unknown as EventTarget,
      }),
    ).toBeNull();
    expect(
      resolveTimelineShortcut({
        key: "f",
        target: { tagName: "TEXTAREA" } as unknown as EventTarget,
      }),
    ).toBeNull();
    expect(
      resolveTimelineShortcut({
        key: "t",
        target: { tagName: "SELECT" } as unknown as EventTarget,
      }),
    ).toBeNull();
    expect(
      resolveTimelineShortcut({
        key: "f",
        target: {
          tagName: "DIV",
          isContentEditable: true,
        } as unknown as EventTarget,
      }),
    ).toBeNull();
  });

  it("ignores shortcuts when a modal dialog is open", () => {
    expect(resolveTimelineShortcut({ key: "t" }, { modalOpen: true })).toBeNull();
    expect(resolveTimelineShortcut({ key: "f" }, { modalOpen: true })).toBeNull();
  });
});
