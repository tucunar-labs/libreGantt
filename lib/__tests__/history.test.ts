import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  MAX_HISTORY,
  canRedo,
  canUndo,
  cloneSnapshot,
  createHistoryState,
  pushHistory,
  redoHistory,
  undoHistory,
} from "../history";
import type { GanttData } from "../types";

function makeSnapshot(label: string, deps: string[] = []): GanttData {
  return {
    project: { name: `Project ${label}`, startDate: "2026-01-01" },
    tasks: [
      {
        id: `t-${label}`,
        name: `Task ${label}`,
        start: "2026-01-01",
        end: "2026-01-05",
        progress: 0,
        parentId: null,
        dependencies: [...deps],
      },
    ],
    order: [`t-${label}`],
  };
}

describe("lib/history", () => {
  it("initializes with empty past and future stacks", () => {
    const h = createHistoryState();
    expect(h).toEqual({ past: [], future: [] });
    expect(canUndo(h)).toBe(false);
    expect(canRedo(h)).toBe(false);
  });

  it("deep-clones project, tasks, dependencies, and order", () => {
    const src = makeSnapshot("1", ["t-0"]);
    const copy = cloneSnapshot(src);

    src.project.name = "Mutated";
    src.tasks[0].name = "Mutated task";
    src.tasks[0].dependencies.push("t-99");
    src.order.push("t-99");

    expect(copy.project.name).toBe("Project 1");
    expect(copy.tasks[0].name).toBe("Task 1");
    expect(copy.tasks[0].dependencies).toEqual(["t-0"]);
    expect(copy.order).toEqual(["t-1"]);
  });

  it("supports push, undo, and redo roundtrips", () => {
    const s0 = makeSnapshot("0");
    const s1 = makeSnapshot("1");
    const s2 = makeSnapshot("2");

    let h = createHistoryState();
    h = pushHistory(h, s0);
    h = pushHistory(h, s1);
    expect(canUndo(h)).toBe(true);
    expect(canRedo(h)).toBe(false);

    const u1 = undoHistory(h, s2);
    expect(u1).not.toBeNull();
    expect(u1!.snapshot).toEqual(s1);
    expect(canRedo(u1!.history)).toBe(true);

    const u2 = undoHistory(u1!.history, u1!.snapshot);
    expect(u2).not.toBeNull();
    expect(u2!.snapshot).toEqual(s0);
    expect(canUndo(u2!.history)).toBe(false);

    expect(undoHistory(u2!.history, u2!.snapshot)).toBeNull();

    const r1 = redoHistory(u2!.history, u2!.snapshot);
    expect(r1).not.toBeNull();
    expect(r1!.snapshot).toEqual(s1);

    const r2 = redoHistory(r1!.history, r1!.snapshot);
    expect(r2).not.toBeNull();
    expect(r2!.snapshot).toEqual(s2);
    expect(canRedo(r2!.history)).toBe(false);

    expect(redoHistory(r2!.history, r2!.snapshot)).toBeNull();
  });

  it("clears future stack when pushing a new snapshot after undo", () => {
    let h = createHistoryState();
    h = pushHistory(h, makeSnapshot("0"));
    h = pushHistory(h, makeSnapshot("1"));

    const undone = undoHistory(h, makeSnapshot("2"))!;
    expect(canRedo(undone.history)).toBe(true);

    const branched = pushHistory(undone.history, undone.snapshot);
    expect(branched.future).toEqual([]);
    expect(canRedo(branched)).toBe(false);
    expect(branched.past).toHaveLength(2);
  });

  it("bounds past stack to MAX_HISTORY (50) keeping the most recent snapshots", () => {
    expect(MAX_HISTORY).toBe(50);
    let h = createHistoryState();
    for (let i = 0; i < 65; i++) {
      h = pushHistory(h, makeSnapshot(String(i)));
    }
    expect(h.past).toHaveLength(50);
    expect(h.past[0].project.name).toBe("Project 15");
    expect(h.past[49].project.name).toBe("Project 64");
  });

  it("bounds future stack on repeated undo operations", () => {
    let h = createHistoryState();
    for (let i = 0; i < 5; i++) {
      h = pushHistory(h, makeSnapshot(String(i)));
    }
    let current = makeSnapshot("5");
    for (let i = 0; i < 5; i++) {
      const res = undoHistory(h, current, 3)!;
      h = res.history;
      current = res.snapshot;
    }
    expect(h.future).toHaveLength(3);
    expect(h.future[0].project.name).toBe("Project 3");
    expect(h.future[2].project.name).toBe("Project 1");
  });
});

describe("useStore undo/redo integration", () => {
  const storage = new Map<string, string>();

  beforeEach(async () => {
    storage.clear();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
      clear: () => storage.clear(),
    });
  });

  it("records mutations, skips no-ops, clears stale selectedId, and caps at 50", async () => {
    const { useStore } = await import("../store");
    useStore.setState({
      project: { name: "Base", startDate: "2026-01-01" },
      tasks: [],
      order: [],
      selectedId: null,
      history: createHistoryState(),
    });

    const id1 = useStore.getState().addTask(null);
    useStore.getState().updateTask(id1, { name: "Alpha" });
    useStore.getState().setProject({ name: "Renamed" });

    // No-op updates should not create history entries
    const depthBefore = useStore.getState().history.past.length;
    useStore.getState().updateTask(id1, { name: "Alpha" });
    useStore.getState().setProject({ name: "Renamed" });
    useStore.getState().moveRow(id1, -1);
    useStore.getState().removeDependency("missing", id1);
    expect(useStore.getState().history.past.length).toBe(depthBefore);

    // Undo project rename
    useStore.getState().undo();
    expect(useStore.getState().project.name).toBe("Base");
    expect(useStore.getState().tasks[0].name).toBe("Alpha");

    // Undo task rename
    useStore.getState().undo();
    expect(useStore.getState().tasks[0].name).toBe("Nueva tarea");

    // Undo task creation clears selectedId
    useStore.getState().undo();
    expect(useStore.getState().tasks).toEqual([]);
    expect(useStore.getState().selectedId).toBeNull();

    // Redo restores task creation and rename
    useStore.getState().redo();
    expect(useStore.getState().tasks).toHaveLength(1);
    useStore.getState().redo();
    expect(useStore.getState().tasks[0].name).toBe("Alpha");

    // History is bounded to MAX_HISTORY
    for (let i = 0; i < 60; i++) {
      useStore.getState().setProject({ name: `Step ${i}` });
    }
    expect(useStore.getState().history.past.length).toBe(MAX_HISTORY);
  });
});
