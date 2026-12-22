import { beforeEach, describe, expect, it, vi } from "vitest";
import { duplicateTaskTree, shiftTaskDates } from "../date-shift";
import { daysBetween } from "../date-utils";
import { createHistoryState } from "../history";
import type { Task } from "../types";

function makeTask(overrides: Partial<Task> & Pick<Task, "id">): Task {
  return {
    name: overrides.id,
    start: "2026-03-02",
    end: "2026-03-05",
    progress: 0,
    parentId: null,
    dependencies: [],
    ...overrides,
  };
}

function sequentialIds(prefix = "copy") {
  let n = 0;
  return () => `${prefix}-${++n}`;
}

describe("shiftTaskDates", () => {
  it("returns a shallow copy when task list is empty, taskId is missing, or delta is 0/non-finite", () => {
    const tasks = [makeTask({ id: "a", start: "2026-03-01", end: "2026-03-04" })];

    const empty = shiftTaskDates([], "a", 5);
    expect(empty).toEqual([]);

    const missing = shiftTaskDates(tasks, "missing", 5);
    expect(missing).toEqual(tasks);
    expect(missing).not.toBe(tasks);
    expect(missing[0]).toBe(tasks[0]);

    const zero = shiftTaskDates(tasks, "a", 0);
    expect(zero).toEqual(tasks);
    expect(zero).not.toBe(tasks);
    expect(zero[0]).toBe(tasks[0]);

    const nan = shiftTaskDates(tasks, "a", Number.NaN);
    expect(nan[0]).toBe(tasks[0]);

    const inf = shiftTaskDates(tasks, "a", Number.POSITIVE_INFINITY);
    expect(inf[0]).toBe(tasks[0]);
  });

  it("shifts forward and backward while preserving inclusive duration", () => {
    const tasks = [makeTask({ id: "a", start: "2026-05-10", end: "2026-05-14" })];
    const origDuration = daysBetween(tasks[0].start, tasks[0].end);

    const forward = shiftTaskDates(tasks, "a", 7);
    expect(forward[0].start).toBe("2026-05-17");
    expect(forward[0].end).toBe("2026-05-21");
    expect(daysBetween(forward[0].start, forward[0].end)).toBe(origDuration);

    const backward = shiftTaskDates(tasks, "a", -10);
    expect(backward[0].start).toBe("2026-04-30");
    expect(backward[0].end).toBe("2026-05-04");
    expect(daysBetween(backward[0].start, backward[0].end)).toBe(origDuration);

    // Original task was never mutated
    expect(tasks[0].start).toBe("2026-05-10");
    expect(tasks[0].end).toBe("2026-05-14");
  });

  it("preserves milestones and handles month, year, and leap-day boundaries", () => {
    const tasks = [
      makeTask({ id: "m-leap", start: "2024-02-28", end: "2024-02-28" }),
      makeTask({ id: "m-nonleap", start: "2026-02-28", end: "2026-02-28" }),
      makeTask({ id: "m-year", start: "2026-12-30", end: "2026-12-30" }),
    ];

    const leap = shiftTaskDates(tasks, "m-leap", 1)[0];
    expect(leap.start).toBe("2024-02-29");
    expect(leap.end).toBe("2024-02-29");

    const leap2 = shiftTaskDates(tasks, "m-leap", 2)[0];
    expect(leap2.start).toBe("2024-03-01");
    expect(leap2.end).toBe("2024-03-01");

    const nonLeap = shiftTaskDates(tasks, "m-nonleap", 1)[1];
    expect(nonLeap.start).toBe("2026-03-01");
    expect(nonLeap.end).toBe("2026-03-01");

    const year = shiftTaskDates(tasks, "m-year", 5)[2];
    expect(year.start).toBe("2027-01-04");
    expect(year.end).toBe("2027-01-04");

    const yearBack = shiftTaskDates(tasks, "m-year", -365)[2];
    expect(yearBack.start).toBe("2025-12-30");
    expect(yearBack.end).toBe("2025-12-30");
  });

  it("handles DST spring-forward and fall-back transitions without off-by-one drift", () => {
    // Covers US (2026-03-08, 2026-11-01), Europe (2026-03-29, 2026-10-25),
    // and Chile midnight DST transitions (2026-04-05, 2026-09-06).
    const cases: Array<{ start: string; end: string; delta: number; expStart: string; expEnd: string }> = [
      { start: "2026-03-07", end: "2026-03-09", delta: 1, expStart: "2026-03-08", expEnd: "2026-03-10" },
      { start: "2026-03-07", end: "2026-03-09", delta: 7, expStart: "2026-03-14", expEnd: "2026-03-16" },
      { start: "2026-03-28", end: "2026-03-30", delta: 2, expStart: "2026-03-30", expEnd: "2026-04-01" },
      { start: "2026-04-04", end: "2026-04-06", delta: 1, expStart: "2026-04-05", expEnd: "2026-04-07" },
      { start: "2026-09-05", end: "2026-09-07", delta: 1, expStart: "2026-09-06", expEnd: "2026-09-08" },
      { start: "2026-09-07", end: "2026-09-09", delta: -2, expStart: "2026-09-05", expEnd: "2026-09-07" },
      { start: "2026-10-24", end: "2026-10-26", delta: 3, expStart: "2026-10-27", expEnd: "2026-10-29" },
      { start: "2026-10-31", end: "2026-11-02", delta: 2, expStart: "2026-11-02", expEnd: "2026-11-04" },
      { start: "2026-11-02", end: "2026-11-04", delta: -2, expStart: "2026-10-31", expEnd: "2026-11-02" },
    ];

    for (const c of cases) {
      const tasks = [makeTask({ id: "t", start: c.start, end: c.end })];
      const [shifted] = shiftTaskDates(tasks, "t", c.delta);
      expect(shifted.start).toBe(c.expStart);
      expect(shifted.end).toBe(c.expEnd);
      expect(daysBetween(shifted.start, shifted.end)).toBe(daysBetween(c.start, c.end));
    }
  });

  it("shifts entire subtree when includeDescendants is true without touching unrelated tasks", () => {
    const tasks = [
      makeTask({ id: "root", start: "2026-03-01", end: "2026-03-10" }),
      makeTask({ id: "child-1", parentId: "root", start: "2026-03-01", end: "2026-03-04" }),
      makeTask({ id: "grandchild", parentId: "child-1", start: "2026-03-02", end: "2026-03-03" }),
      makeTask({ id: "child-2", parentId: "root", start: "2026-03-05", end: "2026-03-10" }),
      makeTask({ id: "other", start: "2026-03-01", end: "2026-03-05" }),
    ];

    const shifted = shiftTaskDates(tasks, "root", 3);
    expect(shifted.map((t) => [t.id, t.start, t.end])).toEqual([
      ["root", "2026-03-04", "2026-03-13"],
      ["child-1", "2026-03-04", "2026-03-07"],
      ["grandchild", "2026-03-05", "2026-03-06"],
      ["child-2", "2026-03-08", "2026-03-13"],
      ["other", "2026-03-01", "2026-03-05"],
    ]);
    // Unaffected task keeps exact reference
    expect(shifted[4]).toBe(tasks[4]);
  });

  it("shifts only the target task when includeDescendants is false", () => {
    const tasks = [
      makeTask({ id: "root", start: "2026-03-01", end: "2026-03-10" }),
      makeTask({ id: "child", parentId: "root", start: "2026-03-02", end: "2026-03-05" }),
    ];

    const shifted = shiftTaskDates(tasks, "root", -2, false);
    expect(shifted[0].start).toBe("2026-02-27");
    expect(shifted[0].end).toBe("2026-03-08");
    expect(shifted[1]).toBe(tasks[1]);
  });

  it("does not double-shift descendants or loop on cyclic parentId references", () => {
    const tasks = [
      makeTask({ id: "a", parentId: "b", start: "2026-03-01", end: "2026-03-03" }),
      makeTask({ id: "b", parentId: "a", start: "2026-03-04", end: "2026-03-06" }),
      makeTask({ id: "c", parentId: "b", start: "2026-03-07", end: "2026-03-07" }),
    ];

    const shifted = shiftTaskDates(tasks, "a", 2);
    expect(shifted.map((t) => [t.id, t.start, t.end])).toEqual([
      ["a", "2026-03-03", "2026-03-05"],
      ["b", "2026-03-06", "2026-03-08"],
      ["c", "2026-03-09", "2026-03-09"],
    ]);
  });

  it("leaves invalid ISO date strings unchanged without throwing", () => {
    const tasks = [makeTask({ id: "bad", start: "invalid", end: "2026-03-05" })];
    const shifted = shiftTaskDates(tasks, "bad", 4);
    expect(shifted[0].start).toBe("invalid");
    expect(shifted[0].end).toBe("2026-03-09");
  });

  it("truncates fractional day deltas toward zero", () => {
    const tasks = [makeTask({ id: "a", start: "2026-03-10", end: "2026-03-12" })];
    expect(shiftTaskDates(tasks, "a", 2.9)[0].start).toBe("2026-03-12");
    expect(shiftTaskDates(tasks, "a", -2.9)[0].start).toBe("2026-03-08");
    expect(shiftTaskDates(tasks, "a", 0.5)[0]).toBe(tasks[0]);
  });
});

describe("duplicateTaskTree", () => {
  it("returns empty result for empty list or missing taskId", () => {
    expect(duplicateTaskTree([], "a")).toEqual({
      tasks: [],
      rootId: null,
      idMap: new Map(),
    });
    const tasks = [makeTask({ id: "a" })];
    const res = duplicateTaskTree(tasks, "missing");
    expect(res.tasks).toEqual([]);
    expect(res.rootId).toBeNull();
    expect(res.idMap.size).toBe(0);
  });

  it("clones a single leaf preserving all metadata, milestone status, and external deps", () => {
    const tasks = [
      makeTask({ id: "ext" }),
      makeTask({
        id: "leaf",
        name: "Launch",
        start: "2026-04-01",
        end: "2026-04-01",
        progress: 75,
        parentId: "ext",
        dependencies: ["ext"],
        color: "#0E7490",
        collapsed: true,
        notes: "Go-live checkpoint",
        budget: 12500,
        hideLabel: true,
      }),
    ];

    const res = duplicateTaskTree(tasks, "leaf", sequentialIds("dup"));
    expect(res.rootId).toBe("dup-1");
    expect(res.tasks).toHaveLength(1);
    expect(res.tasks[0]).toEqual({
      id: "dup-1",
      name: "Launch",
      start: "2026-04-01",
      end: "2026-04-01",
      progress: 75,
      parentId: "ext",
      dependencies: ["ext"],
      color: "#0E7490",
      collapsed: true,
      notes: "Go-live checkpoint",
      budget: 12500,
      hideLabel: true,
    });
    // Dependencies array must not share reference with original
    expect(res.tasks[0].dependencies).not.toBe(tasks[1].dependencies);
  });

  it("clones a multi-level subtree, remaps internal parentId/deps, preserves external deps and order", () => {
    const tasks = [
      makeTask({ id: "ext-pre" }),
      makeTask({ id: "parent-container" }),
      makeTask({
        id: "p",
        name: "Phase 1",
        parentId: "parent-container",
        dependencies: ["ext-pre"],
        color: "#C2410C",
        collapsed: false,
      }),
      makeTask({
        id: "c1",
        name: "Design",
        parentId: "p",
        start: "2026-03-02",
        end: "2026-03-04",
        progress: 100,
        notes: "Wireframes",
        budget: 3000,
        dependencies: ["ext-pre"],
      }),
      makeTask({
        id: "g1",
        name: "Review",
        parentId: "c1",
        start: "2026-03-04",
        end: "2026-03-04", // milestone
        progress: 50,
        dependencies: ["c1", "ext-pre", "c1"], // duplicate internal dep
      }),
      makeTask({
        id: "c2",
        name: "Build",
        parentId: "p",
        start: "2026-03-05",
        end: "2026-03-10",
        progress: 25,
        dependencies: ["g1", "c1", "ext-pre"],
      }),
      makeTask({ id: "unrelated", parentId: null, dependencies: ["c2"] }),
    ];

    const res = duplicateTaskTree(tasks, "p", sequentialIds("n"));
    expect(res.rootId).toBe("n-1");
    expect(res.tasks.map((t) => t.id)).toEqual(["n-1", "n-2", "n-3", "n-4"]);

    const [pCopy, c1Copy, g1Copy, c2Copy] = res.tasks;

    // Root stays sibling under same external parent
    expect(pCopy.parentId).toBe("parent-container");
    expect(pCopy.dependencies).toEqual(["ext-pre"]);
    expect(pCopy.color).toBe("#C2410C");

    // Descendants have remapped internal parents
    expect(c1Copy.parentId).toBe("n-1");
    expect(c1Copy.budget).toBe(3000);
    expect(c1Copy.notes).toBe("Wireframes");
    expect(c1Copy.progress).toBe(100);
    expect(c1Copy.dependencies).toEqual(["ext-pre"]);

    expect(g1Copy.parentId).toBe("n-2");
    expect(g1Copy.start).toBe("2026-03-04");
    expect(g1Copy.end).toBe("2026-03-04");
    // Internal dep remapped & deduplicated, external dep preserved
    expect(g1Copy.dependencies).toEqual(["n-2", "ext-pre"]);

    expect(c2Copy.parentId).toBe("n-1");
    expect(c2Copy.dependencies).toEqual(["n-3", "n-2", "ext-pre"]);

    // Original tasks outside and inside the subtree remain untouched
    expect(tasks[2].id).toBe("p");
    expect(tasks[4].dependencies).toEqual(["c1", "ext-pre", "c1"]);
    expect(tasks[6].dependencies).toEqual(["c2"]);
  });

  it("keeps cloned root first even when a child appears before it in tasks", () => {
    const tasks = [
      makeTask({ id: "c1", parentId: "p" }),
      makeTask({ id: "p", parentId: null }),
      makeTask({ id: "c2", parentId: "p" }),
    ];

    const res = duplicateTaskTree(tasks, "p", sequentialIds("k"));
    expect(res.tasks.map((t) => t.id)).toEqual(["k-1", "k-2", "k-3"]);
    expect(res.rootId).toBe("k-1");
    expect(res.tasks[1].parentId).toBe("k-1");
    expect(res.tasks[2].parentId).toBe("k-1");
  });

  it("guarantees unique IDs even when makeId collides with existing or generated IDs", () => {
    const tasks = [
      makeTask({ id: "p" }),
      makeTask({ id: "c1", parentId: "p" }),
      makeTask({ id: "c2", parentId: "p" }),
    ];

    const res = duplicateTaskTree(tasks, "p", () => "p");
    const allIds = [...tasks.map((t) => t.id), ...res.tasks.map((t) => t.id)];
    expect(new Set(allIds).size).toBe(allIds.length);
    expect(res.tasks.map((t) => t.id)).toEqual(["p-1", "p-2", "p-3"]);
  });

  it("generates unique default IDs when makeId is omitted", () => {
    const tasks = [
      makeTask({ id: "p" }),
      makeTask({ id: "c1", parentId: "p" }),
      makeTask({ id: "c2", parentId: "c1" }),
    ];

    const res = duplicateTaskTree(tasks, "p");
    const allIds = [...tasks.map((t) => t.id), ...res.tasks.map((t) => t.id)];
    expect(new Set(allIds).size).toBe(allIds.length);
    expect(res.rootId).toBe(res.tasks[0].id);
  });

  it("terminates safely on corrupted cyclic parentId references", () => {
    const tasks = [
      makeTask({ id: "a", parentId: "b", dependencies: ["b"] }),
      makeTask({ id: "b", parentId: "a", dependencies: ["a"] }),
    ];

    const res = duplicateTaskTree(tasks, "a", sequentialIds("z"));
    expect(res.tasks.map((t) => t.id)).toEqual(["z-1", "z-2"]);
    // Root keeps original parentId ("b"); child remaps parentId to cloned root ("z-1")
    expect(res.tasks[0].parentId).toBe("b");
    expect(res.tasks[1].parentId).toBe("z-1");
    expect(res.tasks[0].dependencies).toEqual(["z-2"]);
    expect(res.tasks[1].dependencies).toEqual(["z-1"]);
  });
});

describe("useStore duplicateTask and shiftTask integration", () => {
  const storage = new Map<string, string>();

  beforeEach(() => {
    storage.clear();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
      clear: () => storage.clear(),
    });
  });

  it("duplicates a subtree preserving order and remapped deps, with full undo/redo", async () => {
    const { useStore } = await import("../store");
    useStore.setState({
      project: { name: "Dup Test", startDate: "2026-03-01" },
      tasks: [
        makeTask({ id: "ext", name: "External" }),
        makeTask({ id: "p", name: "Group", parentId: null, dependencies: ["ext"] }),
        makeTask({ id: "c1", name: "Step 1", parentId: "p", dependencies: ["ext"] }),
        makeTask({ id: "c2", name: "Step 2", parentId: "p", dependencies: ["c1", "ext"] }),
        makeTask({ id: "after", name: "After" }),
      ],
      order: ["ext", "p", "c1", "c2", "after"],
      selectedId: null,
      history: createHistoryState(),
    });

    // Missing task is a no-op
    expect(useStore.getState().duplicateTask("missing")).toBeNull();
    expect(useStore.getState().history.past).toHaveLength(0);

    const newRootId = useStore.getState().duplicateTask("p");
    expect(newRootId).toBeTruthy();

    const stateAfter = useStore.getState();
    expect(stateAfter.history.past).toHaveLength(1);
    expect(stateAfter.tasks).toHaveLength(8);
    expect(stateAfter.order).toHaveLength(8);

    // Cloned subtree inserted immediately after original subtree and before "after"
    expect(stateAfter.order.slice(0, 4)).toEqual(["ext", "p", "c1", "c2"]);
    expect(stateAfter.order[4]).toBe(newRootId);
    expect(stateAfter.order[7]).toBe("after");

    const clonedRoot = stateAfter.tasks.find((t) => t.id === newRootId)!;
    expect(clonedRoot.name).toBe("Group (copia)");
    expect(clonedRoot.dependencies).toEqual(["ext"]);

    const clonedStep1 = stateAfter.tasks.find((t) => t.id === stateAfter.order[5])!;
    const clonedStep2 = stateAfter.tasks.find((t) => t.id === stateAfter.order[6])!;
    expect(clonedStep1.name).toBe("Step 1");
    expect(clonedStep1.parentId).toBe(newRootId);
    expect(clonedStep1.dependencies).toEqual(["ext"]);
    expect(clonedStep2.name).toBe("Step 2");
    expect(clonedStep2.parentId).toBe(newRootId);
    expect(clonedStep2.dependencies).toEqual([clonedStep1.id, "ext"]);

    // Undo removes the entire duplicated subtree
    useStore.getState().undo();
    expect(useStore.getState().tasks).toHaveLength(5);
    expect(useStore.getState().order).toEqual(["ext", "p", "c1", "c2", "after"]);

    // Redo restores the duplicated subtree with identical IDs and links
    useStore.getState().redo();
    expect(useStore.getState().tasks).toHaveLength(8);
    expect(useStore.getState().order[4]).toBe(newRootId);
    const redoneStep2 = useStore.getState().tasks.find((t) => t.id === clonedStep2.id)!;
    expect(redoneStep2.dependencies).toEqual([clonedStep1.id, "ext"]);
  });

  it("shifts subtree or single task dates and records undo/redo snapshots without no-ops", async () => {
    const { useStore } = await import("../store");
    useStore.setState({
      project: { name: "Shift Test", startDate: "2026-03-01" },
      tasks: [
        makeTask({ id: "p", start: "2026-03-02", end: "2026-03-06" }),
        makeTask({ id: "c", parentId: "p", start: "2026-03-03", end: "2026-03-03" }),
        makeTask({ id: "x", start: "2026-03-02", end: "2026-03-04" }),
      ],
      order: ["p", "c", "x"],
      selectedId: null,
      history: createHistoryState(),
    });

    // No-op calls do not push history
    useStore.getState().shiftTask("p", 0);
    useStore.getState().shiftTask("p", Number.NaN);
    useStore.getState().shiftTask("missing", 7);
    expect(useStore.getState().history.past).toHaveLength(0);

    // Shift subtree +7d
    useStore.getState().shiftTask("p", 7);
    expect(useStore.getState().history.past).toHaveLength(1);
    expect(useStore.getState().tasks.find((t) => t.id === "p")).toMatchObject({
      start: "2026-03-09",
      end: "2026-03-13",
    });
    expect(useStore.getState().tasks.find((t) => t.id === "c")).toMatchObject({
      start: "2026-03-10",
      end: "2026-03-10",
    });
    expect(useStore.getState().tasks.find((t) => t.id === "x")).toMatchObject({
      start: "2026-03-02",
      end: "2026-03-04",
    });

    // Shift only parent -2d (includeDescendants = false)
    useStore.getState().shiftTask("p", -2, false);
    expect(useStore.getState().history.past).toHaveLength(2);
    expect(useStore.getState().tasks.find((t) => t.id === "p")).toMatchObject({
      start: "2026-03-07",
      end: "2026-03-11",
    });
    expect(useStore.getState().tasks.find((t) => t.id === "c")).toMatchObject({
      start: "2026-03-10",
      end: "2026-03-10",
    });

    // Undo single shift, then undo subtree shift
    useStore.getState().undo();
    expect(useStore.getState().tasks.find((t) => t.id === "p")?.start).toBe("2026-03-09");
    useStore.getState().undo();
    expect(useStore.getState().tasks.find((t) => t.id === "p")?.start).toBe("2026-03-02");
    expect(useStore.getState().tasks.find((t) => t.id === "c")?.start).toBe("2026-03-03");

    // Redo restores +7d shift
    useStore.getState().redo();
    expect(useStore.getState().tasks.find((t) => t.id === "p")?.start).toBe("2026-03-09");
    expect(useStore.getState().tasks.find((t) => t.id === "c")?.start).toBe("2026-03-10");
  });
});
