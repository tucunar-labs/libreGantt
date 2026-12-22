import { describe, expect, it } from "vitest";
import {
  STATUS_FILTERS,
  filterTaskOrder,
  isFilterActive,
} from "../filter-tasks";
import { createSampleData } from "../sample-data";
import type { Task } from "../types";

function makeTask(
  id: string,
  overrides: Partial<Task> = {},
): Task {
  return {
    id,
    name: id,
    start: "2026-01-01",
    end: "2026-01-03",
    progress: 0,
    parentId: null,
    dependencies: [],
    ...overrides,
  };
}

describe("isFilterActive", () => {
  it("returns false for empty/whitespace query and 'all' status", () => {
    expect(isFilterActive("", "all")).toBe(false);
    expect(isFilterActive("   \t\n ", "all")).toBe(false);
  });

  it("returns true when query is non-empty", () => {
    expect(isFilterActive("api", "all")).toBe(true);
    expect(isFilterActive("  api  ", "all")).toBe(true);
  });

  it("returns true for every non-'all' status filter", () => {
    for (const status of STATUS_FILTERS) {
      if (status === "all") continue;
      expect(isFilterActive("", status)).toBe(true);
    }
  });
});

describe("filterTaskOrder", () => {
  it("handles empty tasks and order", () => {
    expect(filterTaskOrder([], [], "", "all")).toEqual([]);
    expect(filterTaskOrder([], [], "foo", "done")).toEqual([]);
  });

  it("returns all valid IDs in original order when no filter is active and drops dangling IDs", () => {
    const tasks = [makeTask("b"), makeTask("a")];
    expect(filterTaskOrder(tasks, ["b", "missing", "a"], "", "all")).toEqual([
      "b",
      "a",
    ]);
    expect(filterTaskOrder(tasks, ["b", "a"], "   ", "all")).toEqual(["b", "a"]);
  });

  it("filters by status on leaf tasks", () => {
    const tasks = [
      makeTask("pending-0", { progress: 0 }),
      makeTask("pending-neg", { progress: -5 }),
      makeTask("active-1", { progress: 1 }),
      makeTask("active-50", { progress: 50 }),
      makeTask("active-99", { progress: 99 }),
      makeTask("done-100", { progress: 100 }),
      makeTask("done-over", { progress: 120 }),
      makeTask("milestone", { start: "2026-01-10", end: "2026-01-10", progress: 0 }),
    ];
    const order = tasks.map((t) => t.id);

    expect(filterTaskOrder(tasks, order, "", "pending")).toEqual([
      "pending-0",
      "pending-neg",
      "milestone",
    ]);
    expect(filterTaskOrder(tasks, order, "", "active")).toEqual([
      "active-1",
      "active-50",
      "active-99",
    ]);
    expect(filterTaskOrder(tasks, order, "", "done")).toEqual([
      "done-100",
      "done-over",
    ]);
    expect(filterTaskOrder(tasks, order, "", "milestone")).toEqual([
      "milestone",
    ]);
  });

  it("excludes single-day group headers from milestone filter unless a child is a milestone", () => {
    const tasks = [
      makeTask("grp-single-day", {
        start: "2026-01-05",
        end: "2026-01-05",
        progress: 0,
      }),
      makeTask("child-multi-day", {
        parentId: "grp-single-day",
        start: "2026-01-05",
        end: "2026-01-07",
      }),
      makeTask("grp-with-ms", { start: "2026-01-10", end: "2026-01-12" }),
      makeTask("child-ms", {
        parentId: "grp-with-ms",
        start: "2026-01-10",
        end: "2026-01-10",
      }),
    ];
    const order = tasks.map((t) => t.id);

    expect(filterTaskOrder(tasks, order, "", "milestone")).toEqual([
      "grp-with-ms",
      "child-ms",
    ]);
  });

  it("performs case-insensitive trimmed search across task name and notes", () => {
    const tasks = [
      makeTask("t1", { name: "Build Backend API" }),
      makeTask("t2", { name: "Design UI", notes: "Coordinate with backend team" }),
      makeTask("t3", { name: "QA Pass", notes: "" }),
      makeTask("t4", { name: "Launch" }),
    ];
    const order = tasks.map((t) => t.id);

    expect(filterTaskOrder(tasks, order, "  BACKEND ", "all")).toEqual([
      "t1",
      "t2",
    ]);
    expect(filterTaskOrder(tasks, order, "coordinate", "all")).toEqual(["t2"]);
    expect(filterTaskOrder(tasks, order, "nonexistent", "all")).toEqual([]);
  });

  it("combines search query and status filter with AND semantics", () => {
    const tasks = [
      makeTask("a", { name: "API auth", progress: 100 }),
      makeTask("b", { name: "API billing", progress: 40, notes: "Stripe" }),
      makeTask("c", { name: "API launch", start: "2026-02-01", end: "2026-02-01", progress: 0 }),
      makeTask("d", { name: "UI shell", progress: 40, notes: "Uses API client" }),
    ];
    const order = tasks.map((t) => t.id);

    expect(filterTaskOrder(tasks, order, "api", "active")).toEqual(["b", "d"]);
    expect(filterTaskOrder(tasks, order, "api", "done")).toEqual(["a"]);
    expect(filterTaskOrder(tasks, order, "api", "milestone")).toEqual(["c"]);
    expect(filterTaskOrder(tasks, order, "api", "pending")).toEqual(["c"]);
    expect(filterTaskOrder(tasks, order, "stripe", "done")).toEqual([]);
  });

  it("preserves single-level and multi-level ancestor group headers while excluding non-matching siblings", () => {
    const tasks = [
      makeTask("root", { name: "Program", progress: 0 }),
      makeTask("phase1", { name: "Phase 1", parentId: "root", progress: 0 }),
      makeTask("t1", { name: "Wireframes", parentId: "phase1", progress: 100 }),
      makeTask("t2", { name: "Prototypes", parentId: "phase1", progress: 20 }),
      makeTask("phase2", { name: "Phase 2", parentId: "root", progress: 0 }),
      makeTask("t3", { name: "Deploy", parentId: "phase2", progress: 0 }),
    ];
    const order = ["root", "phase1", "t1", "t2", "phase2", "t3"];

    expect(filterTaskOrder(tasks, order, "wire", "all")).toEqual([
      "root",
      "phase1",
      "t1",
    ]);
    expect(filterTaskOrder(tasks, order, "", "done")).toEqual([
      "root",
      "phase1",
      "t1",
    ]);
    expect(filterTaskOrder(tasks, order, "", "active")).toEqual([
      "root",
      "phase1",
      "t2",
    ]);
    expect(filterTaskOrder(tasks, order, "", "pending")).toEqual([
      "root",
      "phase2",
      "t3",
    ]);
  });

  it("does not return empty group headers with stale raw status when no child matches", () => {
    const tasks = [
      makeTask("g", { name: "Backend", progress: 0 }),
      makeTask("c1", { name: "Endpoints", parentId: "g", progress: 100 }),
    ];
    const order = ["g", "c1"];

    expect(filterTaskOrder(tasks, order, "", "pending")).toEqual([]);
    expect(filterTaskOrder(tasks, order, "backend", "active")).toEqual([]);
    // With status "all", searching the group header name directly still finds it.
    expect(filterTaskOrder(tasks, order, "backend", "all")).toEqual(["g"]);
  });

  it("preserves explicit order even when tasks array is differently ordered", () => {
    const tasks = [
      makeTask("child", { name: "Target", parentId: "parent", progress: 50 }),
      makeTask("parent", { name: "Group", progress: 0 }),
      makeTask("solo", { name: "Other Target", progress: 50 }),
    ];
    const order = ["solo", "parent", "child"];

    expect(filterTaskOrder(tasks, order, "target", "active")).toEqual([
      "solo",
      "parent",
      "child",
    ]);
  });

  it("handles dangling parentId and cyclic parentId references without hanging", () => {
    const tasks = [
      makeTask("orphan", { name: "Match Orphan", parentId: "does-not-exist", progress: 50 }),
      makeTask("cyc-a", { name: "Match Cycle", parentId: "cyc-b", progress: 50 }),
      makeTask("cyc-b", { name: "Cycle Peer", parentId: "cyc-a", progress: 50 }),
    ];
    const order = ["orphan", "cyc-a", "cyc-b"];

    expect(filterTaskOrder(tasks, order, "match", "all")).toEqual([
      "orphan",
      "cyc-a",
      "cyc-b",
    ]);
    expect(filterTaskOrder(tasks, order, "match", "active")).toEqual([
      "orphan",
    ]);
  });

  it("does not mutate input tasks or order arrays", () => {
    const tasks = [
      makeTask("g", { name: "Group" }),
      makeTask("c", { name: "Child", parentId: "g", progress: 100 }),
    ];
    const order = ["g", "c"];
    const tasksSnap = structuredClone(tasks);
    const orderSnap = [...order];

    filterTaskOrder(tasks, order, "child", "done");

    expect(tasks).toEqual(tasksSnap);
    expect(order).toEqual(orderSnap);
  });

  it("filters sample data accurately across all statuses", () => {
    const sample = createSampleData();
    expect(filterTaskOrder(sample.tasks, sample.order, "", "done")).toEqual([
      "t-discovery",
      "t-interviews",
    ]);
    expect(filterTaskOrder(sample.tasks, sample.order, "", "active")).toEqual([
      "t-discovery",
      "t-requirements",
      "t-design",
      "t-wireframes",
      "t-mockups",
    ]);
    expect(filterTaskOrder(sample.tasks, sample.order, "", "pending")).toEqual([
      "t-build",
      "t-launch",
    ]);
    expect(filterTaskOrder(sample.tasks, sample.order, "", "milestone")).toEqual([
      "t-launch",
    ]);
    expect(filterTaskOrder(sample.tasks, sample.order, "mockups", "all")).toEqual([
      "t-design",
      "t-mockups",
    ]);
  });
});
