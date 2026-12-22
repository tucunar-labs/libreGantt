import { describe, expect, it } from "vitest";
import { getAdjacentTaskId } from "../keyboard-nav";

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
