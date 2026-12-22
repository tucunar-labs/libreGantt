import { describe, expect, it } from "vitest";
import { computeCriticalPath, edgeKey } from "../critical-path";
import type { Task } from "../types";
import { shiftISO } from "../date-utils";

const BASE = "2026-01-01";

function makeTask(
  id: string,
  durationDays: number,
  dependencies: string[] = [],
  startOffset = 0,
): Task {
  const start = shiftISO(BASE, startOffset);
  const end = shiftISO(BASE, startOffset + durationDays - 1);
  return {
    id,
    name: id,
    start,
    end,
    progress: 0,
    parentId: null,
    dependencies,
  };
}

describe("computeCriticalPath", () => {
  it("handles an empty task list", () => {
    const result = computeCriticalPath([]);
    expect(result.schedule.size).toBe(0);
    expect(result.criticalTaskIds.size).toBe(0);
    expect(result.criticalEdgeIds.size).toBe(0);
    expect(result.projectDuration).toBe(0);
    expect(result.hasCycle).toBe(false);
    expect(result.cycleTaskIds.size).toBe(0);
  });

  it("handles a single task and single-day milestone", () => {
    const result = computeCriticalPath([makeTask("m", 1)]);
    expect(result.projectDuration).toBe(1);
    expect(result.hasCycle).toBe(false);
    expect(result.criticalTaskIds).toEqual(new Set(["m"]));
    expect(result.criticalEdgeIds.size).toBe(0);
    expect(result.schedule.get("m")).toEqual({
      id: "m",
      duration: 1,
      earlyStart: 0,
      earlyFinish: 1,
      lateStart: 0,
      lateFinish: 1,
      totalSlack: 0,
      isCritical: true,
    });
  });

  it("clamps inverted task dates (end < start) to duration 0", () => {
    const inverted: Task = {
      id: "inv",
      name: "Inverted",
      start: "2026-01-10",
      end: "2026-01-05",
      progress: 0,
      parentId: null,
      dependencies: [],
    };
    const result = computeCriticalPath([inverted]);
    expect(result.projectDuration).toBe(0);
    expect(result.schedule.get("inv")?.duration).toBe(0);
    expect(result.schedule.get("inv")?.totalSlack).toBe(0);
    expect(result.criticalTaskIds).toEqual(new Set(["inv"]));
  });

  it("computes ES/EF/LS/LF and marks all nodes & edges critical in a linear chain", () => {
    const tasks = [
      makeTask("a", 3),
      makeTask("b", 5, ["a"]),
      makeTask("c", 2, ["b"]),
    ];
    const result = computeCriticalPath(tasks);
    expect(result.projectDuration).toBe(10);
    expect(result.hasCycle).toBe(false);
    expect(result.criticalTaskIds).toEqual(new Set(["a", "b", "c"]));
    expect(result.criticalEdgeIds).toEqual(
      new Set([edgeKey("a", "b"), edgeKey("b", "c")]),
    );
    expect(result.schedule.get("a")).toMatchObject({
      earlyStart: 0,
      earlyFinish: 3,
      lateStart: 0,
      lateFinish: 3,
      totalSlack: 0,
      isCritical: true,
    });
    expect(result.schedule.get("b")).toMatchObject({
      earlyStart: 3,
      earlyFinish: 8,
      lateStart: 3,
      lateFinish: 8,
      totalSlack: 0,
      isCritical: true,
    });
    expect(result.schedule.get("c")).toMatchObject({
      earlyStart: 8,
      earlyFinish: 10,
      lateStart: 8,
      lateFinish: 10,
      totalSlack: 0,
      isCritical: true,
    });
  });

  it("computes slack accurately in a diamond DAG", () => {
    // A(2) -> B(6) -> D(2)  = 10 (critical)
    // A(2) -> C(3) -> D(2)  = 7  (slack = 3)
    const tasks = [
      makeTask("a", 2),
      makeTask("b", 6, ["a"]),
      makeTask("c", 3, ["a"]),
      makeTask("d", 2, ["b", "c"]),
    ];
    const result = computeCriticalPath(tasks);
    expect(result.projectDuration).toBe(10);
    expect(result.criticalTaskIds).toEqual(new Set(["a", "b", "d"]));
    expect(result.criticalEdgeIds).toEqual(
      new Set([edgeKey("a", "b"), edgeKey("b", "d")]),
    );
    expect(result.schedule.get("c")).toEqual({
      id: "c",
      duration: 3,
      earlyStart: 2,
      earlyFinish: 5,
      lateStart: 5,
      lateFinish: 8,
      totalSlack: 3,
      isCritical: false,
    });
  });

  it("identifies multiple tied critical paths", () => {
    // A(2) -> B(4) -> D(1) = 7
    // A(2) -> C(4) -> D(1) = 7
    const tasks = [
      makeTask("a", 2),
      makeTask("b", 4, ["a"]),
      makeTask("c", 4, ["a"]),
      makeTask("d", 1, ["b", "c"]),
    ];
    const result = computeCriticalPath(tasks);
    expect(result.projectDuration).toBe(7);
    expect(result.criticalTaskIds).toEqual(new Set(["a", "b", "c", "d"]));
    expect(result.criticalEdgeIds).toEqual(
      new Set([
        edgeKey("a", "b"),
        edgeKey("a", "c"),
        edgeKey("b", "d"),
        edgeKey("c", "d"),
      ]),
    );
  });

  it("does not mark a non-tight edge between two critical nodes as critical", () => {
    // Path 1: A(1) -> B(5) -> D(1) = 7 (all critical)
    // Path 2: X(4) -> C(2) -> D(1) = 7 (all critical)
    // Extra edge: A -> C has EF(A)=1 < LS(C)=4 (slack 3), NOT critical!
    const tasks = [
      makeTask("a", 1),
      makeTask("x", 4),
      makeTask("b", 5, ["a"]),
      makeTask("c", 2, ["a", "x"]),
      makeTask("d", 1, ["b", "c"]),
    ];
    const result = computeCriticalPath(tasks);
    expect(result.projectDuration).toBe(7);
    expect(result.criticalTaskIds).toEqual(new Set(["a", "b", "c", "d", "x"]));
    expect(result.criticalEdgeIds.has(edgeKey("a", "c"))).toBe(false);
    expect(result.criticalEdgeIds).toEqual(
      new Set([
        edgeKey("a", "b"),
        edgeKey("b", "d"),
        edgeKey("x", "c"),
        edgeKey("c", "d"),
      ]),
    );
  });

  it("handles disconnected components properly", () => {
    // Component 1: A(4) -> B(6) = 10 (critical)
    // Component 2: C(3) -> D(2) = 5  (slack 5)
    // Component 3: E(10)        = 10 (also critical)
    const tasks = [
      makeTask("a", 4),
      makeTask("b", 6, ["a"]),
      makeTask("c", 3, [], 100),
      makeTask("d", 2, ["c"], 103),
      makeTask("e", 10, [], 50),
    ];
    const result = computeCriticalPath(tasks);
    expect(result.projectDuration).toBe(10);
    expect(result.hasCycle).toBe(false);
    expect(result.criticalTaskIds).toEqual(new Set(["a", "b", "e"]));
    expect(result.criticalEdgeIds).toEqual(new Set([edgeKey("a", "b")]));
    expect(result.schedule.get("c")).toMatchObject({
      earlyStart: 0,
      earlyFinish: 3,
      lateStart: 5,
      lateFinish: 8,
      totalSlack: 5,
      isCritical: false,
    });
    expect(result.schedule.get("d")).toMatchObject({
      earlyStart: 3,
      earlyFinish: 5,
      lateStart: 8,
      lateFinish: 10,
      totalSlack: 5,
      isCritical: false,
    });
  });

  it("deduplicates repeated dependencies and ignores dangling references", () => {
    const tasks = [
      makeTask("a", 3, ["non-existent"]),
      makeTask("b", 4, ["a", "a", "also-missing"]),
    ];
    const result = computeCriticalPath(tasks);
    expect(result.hasCycle).toBe(false);
    expect(result.projectDuration).toBe(7);
    expect(result.criticalTaskIds).toEqual(new Set(["a", "b"]));
    expect(result.criticalEdgeIds).toEqual(new Set([edgeKey("a", "b")]));
  });

  it("handles a self-loop gracefully without hanging", () => {
    const tasks = [makeTask("self", 5, ["self"])];
    const result = computeCriticalPath(tasks);
    expect(result.hasCycle).toBe(true);
    expect(result.cycleTaskIds).toEqual(new Set(["self"]));
    expect(result.schedule.size).toBe(0);
    expect(result.criticalTaskIds.size).toBe(0);
    expect(result.criticalEdgeIds.size).toBe(0);
    expect(result.projectDuration).toBe(0);
  });

  it("handles a self-loop alongside an independent valid chain", () => {
    const tasks = [
      makeTask("self", 5, ["self"]),
      makeTask("ok1", 2),
      makeTask("ok2", 3, ["ok1"]),
      makeTask("after-self", 4, ["self"]),
    ];
    const result = computeCriticalPath(tasks);
    expect(result.hasCycle).toBe(true);
    expect(result.cycleTaskIds).toEqual(new Set(["self", "after-self"]));
    expect(result.projectDuration).toBe(5);
    expect(result.criticalTaskIds).toEqual(new Set(["ok1", "ok2"]));
    expect(result.criticalEdgeIds).toEqual(new Set([edgeKey("ok1", "ok2")]));
  });

  it("handles multi-node cycles while still scheduling acyclic components", () => {
    // Cycle: A -> B -> C -> A, plus downstream D depending on C
    // Acyclic component: X(2) -> Y(4) = 6
    const tasks = [
      makeTask("a", 3, ["c"]),
      makeTask("b", 2, ["a"]),
      makeTask("c", 4, ["b"]),
      makeTask("d", 1, ["c"]),
      makeTask("x", 2),
      makeTask("y", 4, ["x"]),
    ];
    const result = computeCriticalPath(tasks);
    expect(result.hasCycle).toBe(true);
    expect(result.cycleTaskIds).toEqual(new Set(["a", "b", "c", "d"]));
    expect(result.projectDuration).toBe(6);
    expect(result.criticalTaskIds).toEqual(new Set(["x", "y"]));
    expect(result.criticalEdgeIds).toEqual(new Set([edgeKey("x", "y")]));
    expect(result.schedule.has("a")).toBe(false);
    expect(result.schedule.get("y")).toEqual({
      id: "y",
      duration: 4,
      earlyStart: 2,
      earlyFinish: 6,
      lateStart: 2,
      lateFinish: 6,
      totalSlack: 0,
      isCritical: true,
    });
  });

  it("handles an upstream acyclic node feeding into a cycle", () => {
    // U(3) -> A -> B -> A
    const tasks = [
      makeTask("u", 3),
      makeTask("a", 2, ["u", "b"]),
      makeTask("b", 4, ["a"]),
    ];
    const result = computeCriticalPath(tasks);
    expect(result.hasCycle).toBe(true);
    expect(result.cycleTaskIds).toEqual(new Set(["a", "b"]));
    expect(result.projectDuration).toBe(3);
    expect(result.criticalTaskIds).toEqual(new Set(["u"]));
    expect(result.criticalEdgeIds.size).toBe(0);
  });
});
