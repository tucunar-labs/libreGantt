import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  detectDanglingDependencies,
  findDependencyCycles,
  topologicalSortTasks,
  wouldCreateDependencyCycle,
  type DependencyTask,
} from "../dependency-graph";
import { createHistoryState } from "../history";
import type { Task } from "../types";

function node(id: string, dependencies: string[] = []): DependencyTask {
  return { id, dependencies };
}

function makeTask(id: string, dependencies: string[] = []): Task {
  return {
    id,
    name: id,
    start: "2026-01-01",
    end: "2026-01-02",
    progress: 0,
    parentId: null,
    dependencies,
  };
}

describe("wouldCreateDependencyCycle", () => {
  it("returns true for self-loops (existing or not)", () => {
    expect(wouldCreateDependencyCycle([], "a", "a")).toBe(true);
    expect(wouldCreateDependencyCycle([node("a")], "a", "a")).toBe(true);
  });

  it("returns false for empty list or missing task references", () => {
    expect(wouldCreateDependencyCycle([], "a", "b")).toBe(false);
    expect(wouldCreateDependencyCycle([node("a")], "a", "missing")).toBe(false);
    expect(wouldCreateDependencyCycle([node("a")], "missing", "a")).toBe(false);
  });

  it("detects a 2-node cycle", () => {
    const tasks = [node("a"), node("b", ["a"])];
    expect(wouldCreateDependencyCycle(tasks, "a", "b")).toBe(true);
    expect(wouldCreateDependencyCycle(tasks, "b", "a")).toBe(false);
  });

  it("detects multi-hop cycles (3 and 4 hops)", () => {
    const tasks = [
      node("a"),
      node("b", ["a"]),
      node("c", ["b"]),
      node("d", ["c"]),
    ];
    expect(wouldCreateDependencyCycle(tasks, "a", "c")).toBe(true);
    expect(wouldCreateDependencyCycle(tasks, "a", "d")).toBe(true);
    expect(wouldCreateDependencyCycle(tasks, "b", "d")).toBe(true);
    // Reverse/forward shortcut edges are valid DAG edges
    expect(wouldCreateDependencyCycle(tasks, "d", "a")).toBe(false);
    expect(wouldCreateDependencyCycle(tasks, "c", "a")).toBe(false);
  });

  it("allows diamond DAG edges without false positives", () => {
    const tasks = [
      node("a"),
      node("b", ["a"]),
      node("c", ["a"]),
      node("d", ["b"]),
    ];
    // Closing the diamond d -> c (c -> d) is valid
    expect(wouldCreateDependencyCycle(tasks, "d", "c")).toBe(false);
    // Adding direct shortcut d -> a is valid
    expect(wouldCreateDependencyCycle(tasks, "d", "a")).toBe(false);
    // Back-edge a -> d creates a cycle
    expect(wouldCreateDependencyCycle(tasks, "a", "d")).toBe(true);
  });

  it("handles disconnected components independently", () => {
    const tasks = [
      node("a"),
      node("b", ["a"]),
      node("x"),
      node("y", ["x"]),
    ];
    expect(wouldCreateDependencyCycle(tasks, "a", "y")).toBe(false);
    expect(wouldCreateDependencyCycle(tasks, "x", "b")).toBe(false);
    expect(wouldCreateDependencyCycle(tasks, "a", "b")).toBe(true);
    expect(wouldCreateDependencyCycle(tasks, "x", "y")).toBe(true);
  });

  it("terminates safely when an unrelated cycle already exists", () => {
    const tasks = [
      node("x", ["y"]),
      node("y", ["x"]),
      node("a"),
      node("b", ["a"]),
    ];
    expect(wouldCreateDependencyCycle(tasks, "b", "x")).toBe(false);
    expect(wouldCreateDependencyCycle(tasks, "a", "b")).toBe(true);
    expect(wouldCreateDependencyCycle(tasks, "x", "y")).toBe(true);
  });

  it("ignores dangling refs and duplicate deps during traversal", () => {
    const tasks = [
      node("a", ["ghost"]),
      node("b", ["a", "a", "ghost2"]),
      node("c", ["b", "b"]),
    ];
    expect(wouldCreateDependencyCycle(tasks, "a", "c")).toBe(true);
    expect(wouldCreateDependencyCycle(tasks, "c", "a")).toBe(false);
  });

  it("handles deep chains iteratively without stack overflow", () => {
    const depth = 5000;
    const tasks: DependencyTask[] = [node("t0")];
    for (let i = 1; i < depth; i++) {
      tasks.push(node(`t${i}`, [`t${i - 1}`]));
    }
    expect(wouldCreateDependencyCycle(tasks, "t0", `t${depth - 1}`)).toBe(true);
    expect(wouldCreateDependencyCycle(tasks, `t${depth - 1}`, "t0")).toBe(false);
  });
});

describe("findDependencyCycles", () => {
  it("returns empty array for empty list and acyclic graphs", () => {
    expect(findDependencyCycles([])).toEqual([]);
    expect(findDependencyCycles([node("a")])).toEqual([]);
    expect(
      findDependencyCycles([
        node("a"),
        node("b", ["a"]),
        node("c", ["a"]),
        node("d", ["b", "c"]),
      ]),
    ).toEqual([]);
  });

  it("detects self-loops", () => {
    expect(findDependencyCycles([node("a", ["a"])])).toEqual([["a"]]);
    expect(findDependencyCycles([node("a", ["a", "a"])])).toEqual([["a"]]);
  });

  it("detects 2-node and multi-hop cycles in canonical order", () => {
    expect(
      findDependencyCycles([node("b", ["a"]), node("a", ["b"])]),
    ).toEqual([["a", "b"]]);

    expect(
      findDependencyCycles([
        node("c", ["b"]),
        node("a", ["c"]),
        node("b", ["a"]),
      ]),
    ).toEqual([["a", "b", "c"]]);
  });

  it("excludes upstream tails and downstream tasks from reported cycles", () => {
    // tail -> a -> b -> a -> downstream
    const tasks = [
      node("tail"),
      node("a", ["tail", "b"]),
      node("b", ["a"]),
      node("downstream", ["a"]),
    ];
    expect(findDependencyCycles(tasks)).toEqual([["a", "b"]]);
  });

  it("finds multiple disjoint cycles and ignores acyclic components", () => {
    const tasks = [
      node("ok1"),
      node("ok2", ["ok1"]),
      node("a", ["b"]),
      node("b", ["a"]),
      node("x", ["z"]),
      node("y", ["x"]),
      node("z", ["y"]),
    ];
    const cycles = findDependencyCycles(tasks);
    expect(cycles).toHaveLength(2);
    expect(cycles).toContainEqual(["a", "b"]);
    expect(cycles).toContainEqual(["x", "y", "z"]);
  });

  it("finds overlapping cycles and ignores dangling references", () => {
    const tasks = [
      node("a", ["b", "ghost"]),
      node("b", ["a", "c"]),
      node("c", ["b"]),
    ];
    const cycles = findDependencyCycles(tasks);
    expect(cycles).toHaveLength(2);
    expect(cycles).toContainEqual(["a", "b"]);
    expect(cycles).toContainEqual(["b", "c"]);
  });
});

describe("detectDanglingDependencies", () => {
  it("returns empty array for empty or valid graphs (including self-loops)", () => {
    expect(detectDanglingDependencies([])).toEqual([]);
    expect(
      detectDanglingDependencies([
        node("a", ["a"]),
        node("b", ["a"]),
        node("c", ["a", "b"]),
      ]),
    ).toEqual([]);
  });

  it("reports missing dependency IDs and deduplicates per task", () => {
    const tasks = [
      node("a", ["missing1", "missing1", "b"]),
      node("b", ["missing2", "missing1"]),
    ];
    expect(detectDanglingDependencies(tasks)).toEqual([
      { taskId: "a", missingDepId: "missing1" },
      { taskId: "b", missingDepId: "missing2" },
      { taskId: "b", missingDepId: "missing1" },
    ]);
  });
});

describe("topologicalSortTasks", () => {
  it("handles empty list", () => {
    expect(topologicalSortTasks([])).toEqual({ order: [], hasCycle: false });
  });

  it("orders linear chain and diamond DAG with predecessors first", () => {
    const diamond = [
      node("d", ["b", "c"]),
      node("b", ["a"]),
      node("c", ["a"]),
      node("a"),
    ];
    const result = topologicalSortTasks(diamond);
    expect(result.hasCycle).toBe(false);
    expect(result.order).toHaveLength(4);
    expect(result.order.indexOf("a")).toBeLessThan(result.order.indexOf("b"));
    expect(result.order.indexOf("a")).toBeLessThan(result.order.indexOf("c"));
    expect(result.order.indexOf("b")).toBeLessThan(result.order.indexOf("d"));
    expect(result.order.indexOf("c")).toBeLessThan(result.order.indexOf("d"));
  });

  it("orders disconnected components and ignores dangling/duplicate deps", () => {
    const tasks = [
      node("b", ["a", "a", "ghost"]),
      node("a"),
      node("y", ["x"]),
      node("x"),
    ];
    const result = topologicalSortTasks(tasks);
    expect(result.hasCycle).toBe(false);
    expect(result.order).toHaveLength(4);
    expect(result.order.indexOf("a")).toBeLessThan(result.order.indexOf("b"));
    expect(result.order.indexOf("x")).toBeLessThan(result.order.indexOf("y"));
  });

  it("flags self-loops and excludes them and their dependents", () => {
    const tasks = [
      node("a", ["a"]),
      node("b", ["a"]),
      node("c"),
    ];
    const result = topologicalSortTasks(tasks);
    expect(result.hasCycle).toBe(true);
    expect(result.order).toEqual(["c"]);
  });

  it("flags multi-node cycles and retains independent acyclic tasks", () => {
    const tasks = [
      node("ok1"),
      node("ok2", ["ok1"]),
      node("x", ["z"]),
      node("y", ["x"]),
      node("z", ["y"]),
      node("blocked", ["y"]),
    ];
    const result = topologicalSortTasks(tasks);
    expect(result.hasCycle).toBe(true);
    expect(result.order).toEqual(["ok1", "ok2"]);
  });
});

describe("useStore dependency cycle guard", () => {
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

  it("rejects self, missing, duplicate, 2-node, and multi-hop cycles in addDependency", async () => {
    const { useStore } = await import("../store");
    useStore.setState({
      project: { name: "Cycle Guard", startDate: "2026-01-01" },
      tasks: [makeTask("a"), makeTask("b"), makeTask("c")],
      order: ["a", "b", "c"],
      selectedId: null,
      history: createHistoryState(),
    });

    // Valid chain: a -> b -> c
    expect(useStore.getState().addDependency("a", "b")).toEqual({ ok: true });
    expect(useStore.getState().addDependency("b", "c")).toEqual({ ok: true });

    const historyAfterValid = useStore.getState().history.past.length;
    expect(historyAfterValid).toBe(2);

    // Self-loop
    expect(useStore.getState().addDependency("a", "a")).toEqual({
      ok: false,
      reason: "self",
    });
    // Missing source or target
    expect(useStore.getState().addDependency("ghost", "a")).toEqual({
      ok: false,
      reason: "missing",
    });
    expect(useStore.getState().addDependency("a", "ghost")).toEqual({
      ok: false,
      reason: "missing",
    });
    // Duplicate
    expect(useStore.getState().addDependency("a", "b")).toEqual({
      ok: false,
      reason: "duplicate",
    });
    // Direct 2-node cycle
    expect(useStore.getState().addDependency("b", "a")).toEqual({
      ok: false,
      reason: "cycle",
    });
    // Multi-hop 3-node cycle
    expect(useStore.getState().addDependency("c", "a")).toEqual({
      ok: false,
      reason: "cycle",
    });

    // None of the rejected attempts mutated state or pushed history
    expect(useStore.getState().history.past.length).toBe(historyAfterValid);
    expect(useStore.getState().tasks.find((t) => t.id === "a")?.dependencies).toEqual([]);
    expect(useStore.getState().tasks.find((t) => t.id === "b")?.dependencies).toEqual(["a"]);
    expect(useStore.getState().tasks.find((t) => t.id === "c")?.dependencies).toEqual(["b"]);

    // Valid diamond/shortcut edge is still permitted
    expect(useStore.getState().addDependency("a", "c")).toEqual({ ok: true });
    expect(useStore.getState().tasks.find((t) => t.id === "c")?.dependencies).toEqual(["b", "a"]);
  });

  it("blocks cyclic additions in updateTask while allowing removals and valid edits", async () => {
    const { useStore } = await import("../store");
    useStore.setState({
      project: { name: "Update Guard", startDate: "2026-01-01" },
      tasks: [
        makeTask("a"),
        makeTask("b", ["a"]),
        makeTask("c", ["b"]),
        makeTask("d"),
      ],
      order: ["a", "b", "c", "d"],
      selectedId: null,
      history: createHistoryState(),
    });

    const initialHistory = useStore.getState().history.past.length;

    // Pure cyclic update is ignored without creating history
    useStore.getState().updateTask("a", { dependencies: ["c"] });
    expect(useStore.getState().tasks.find((t) => t.id === "a")?.dependencies).toEqual([]);
    expect(useStore.getState().history.past.length).toBe(initialHistory);

    // Self-loop via updateTask is ignored
    useStore.getState().updateTask("a", { dependencies: ["a"] });
    expect(useStore.getState().tasks.find((t) => t.id === "a")?.dependencies).toEqual([]);
    expect(useStore.getState().history.past.length).toBe(initialHistory);

    // Mixed patch keeps valid field & valid dep, drops cyclic and duplicate new dep
    useStore.getState().updateTask("a", {
      name: "Alpha",
      dependencies: ["c", "d", "d"],
    });
    const taskA = useStore.getState().tasks.find((t) => t.id === "a");
    expect(taskA?.name).toBe("Alpha");
    expect(taskA?.dependencies).toEqual(["d"]);

    // Removing dependencies is always allowed (including breaking a pre-existing cycle)
    useStore.setState({
      tasks: [makeTask("x", ["y"]), makeTask("y", ["x"])],
      order: ["x", "y"],
    });
    useStore.getState().updateTask("x", { dependencies: [] });
    expect(useStore.getState().tasks.find((t) => t.id === "x")?.dependencies).toEqual([]);
  });
});
