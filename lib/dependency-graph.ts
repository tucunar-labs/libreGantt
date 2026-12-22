import type { Task, TaskId } from "./types";

/** Minimal task shape required by dependency graph utilities. */
export type DependencyTask = Pick<Task, "id" | "dependencies">;

export interface DanglingDependency {
  taskId: TaskId;
  missingDepId: TaskId;
}

export interface TopologicalSortResult {
  /** Topologically ordered acyclic task IDs (predecessors before successors). */
  order: TaskId[];
  /** True when the dependency graph contains a cycle or self-loop. */
  hasCycle: boolean;
}

function buildGraph(tasks: readonly DependencyTask[]) {
  const knownIds = new Set<TaskId>();
  const rawDepsByTask = new Map<TaskId, readonly TaskId[]>();
  const uniqueTaskIds: TaskId[] = [];

  for (const task of tasks) {
    if (!knownIds.has(task.id)) {
      knownIds.add(task.id);
      uniqueTaskIds.push(task.id);
    }
    rawDepsByTask.set(task.id, task.dependencies);
  }

  return { knownIds, rawDepsByTask, uniqueTaskIds };
}

/**
 * Rotate a cycle so the lexicographically smallest ID comes first.
 * Keeps output canonical and deterministic across task orderings.
 */
function canonicalizeCycle(cycle: TaskId[]): TaskId[] {
  if (cycle.length <= 1) return cycle;
  let minIdx = 0;
  for (let i = 1; i < cycle.length; i++) {
    if (cycle[i] < cycle[minIdx]) minIdx = i;
  }
  if (minIdx === 0) return cycle;
  return [...cycle.slice(minIdx), ...cycle.slice(0, minIdx)];
}

/**
 * Return true if adding a Finish-to-Start dependency where `taskId` depends on
 * `depId` (edge `depId -> taskId`) would introduce a cycle or self-loop.
 *
 * Uses an iterative DFS walking predecessor edges backwards from `depId` so
 * deep chains cannot overflow the call stack and pre-existing unrelated cycles
 * terminate safely.
 */
export function wouldCreateDependencyCycle(
  tasks: readonly DependencyTask[],
  taskId: TaskId,
  depId: TaskId,
): boolean {
  if (taskId === depId) return true;

  const { knownIds, rawDepsByTask } = buildGraph(tasks);
  if (!knownIds.has(taskId) || !knownIds.has(depId)) return false;

  const visited = new Set<TaskId>();
  const stack: TaskId[] = [depId];

  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === taskId) return true;
    if (visited.has(current)) continue;
    visited.add(current);

    const deps = rawDepsByTask.get(current);
    if (!deps) continue;
    for (const predId of deps) {
      if (predId === taskId) return true;
      if (knownIds.has(predId) && !visited.has(predId)) {
        stack.push(predId);
      }
    }
  }

  return false;
}

/**
 * Detect cycles in the dependency graph.
 *
 * Each returned cycle is listed in execution order (`a -> b -> ... -> a`)
 * without repeating the starting node, rotated so its smallest ID appears
 * first, and deduplicated. Self-loops are returned as `[taskId]`.
 * Dangling dependencies are ignored.
 */
export function findDependencyCycles(
  tasks: readonly DependencyTask[],
): TaskId[][] {
  if (tasks.length === 0) return [];

  const { knownIds, rawDepsByTask, uniqueTaskIds } = buildGraph(tasks);
  const succs = new Map<TaskId, TaskId[]>();
  for (const id of uniqueTaskIds) {
    succs.set(id, []);
  }

  const cycles: TaskId[][] = [];
  const seenCycleKeys = new Set<string>();

  const recordCycle = (raw: TaskId[]) => {
    const canonical = canonicalizeCycle(raw);
    const key = canonical.join("\0");
    if (seenCycleKeys.has(key)) return;
    seenCycleKeys.add(key);
    cycles.push(canonical);
  };

  for (const id of uniqueTaskIds) {
    const deps = rawDepsByTask.get(id)!;
    const seenPred = new Set<TaskId>();
    for (const predId of deps) {
      if (predId === id) {
        recordCycle([id]);
        continue;
      }
      if (!knownIds.has(predId) || seenPred.has(predId)) continue;
      seenPred.add(predId);
      succs.get(predId)!.push(id);
    }
  }

  // Iterative 3-color DFS: 0/absent = unvisited, 1 = active stack, 2 = done
  const color = new Map<TaskId, 1 | 2>();
  const path: TaskId[] = [];
  const pathIndex = new Map<TaskId, number>();
  const frames: Array<{ id: TaskId; nextIdx: number }> = [];

  for (const root of uniqueTaskIds) {
    if (color.has(root)) continue;
    color.set(root, 1);
    pathIndex.set(root, path.length);
    path.push(root);
    frames.push({ id: root, nextIdx: 0 });

    while (frames.length > 0) {
      const frame = frames[frames.length - 1];
      const neighbors = succs.get(frame.id)!;
      if (frame.nextIdx < neighbors.length) {
        const nextId = neighbors[frame.nextIdx++];
        const state = color.get(nextId);
        if (state === undefined) {
          color.set(nextId, 1);
          pathIndex.set(nextId, path.length);
          path.push(nextId);
          frames.push({ id: nextId, nextIdx: 0 });
        } else if (state === 1) {
          const startIdx = pathIndex.get(nextId)!;
          recordCycle(path.slice(startIdx));
        }
      } else {
        frames.pop();
        path.pop();
        pathIndex.delete(frame.id);
        color.set(frame.id, 2);
      }
    }
  }

  return cycles;
}

/**
 * Find dependency entries referencing task IDs that do not exist in `tasks`.
 * Duplicate missing references on the same task are reported once.
 */
export function detectDanglingDependencies(
  tasks: readonly DependencyTask[],
): DanglingDependency[] {
  if (tasks.length === 0) return [];

  const { knownIds, rawDepsByTask, uniqueTaskIds } = buildGraph(tasks);
  const dangling: DanglingDependency[] = [];

  for (const taskId of uniqueTaskIds) {
    const deps = rawDepsByTask.get(taskId)!;
    const seenMissing = new Set<TaskId>();
    for (const depId of deps) {
      if (!knownIds.has(depId) && !seenMissing.has(depId)) {
        seenMissing.add(depId);
        dangling.push({ taskId, missingDepId: depId });
      }
    }
  }

  return dangling;
}

/**
 * Compute a topological ordering of tasks using Kahn's algorithm
 * (predecessors appear before dependents).
 *
 * Dangling references are ignored and duplicate edges are deduplicated.
 * Self-loops, nodes in cycles, and nodes blocked downstream of a cycle are
 * excluded from `order`, and `hasCycle` is set to `true`.
 */
export function topologicalSortTasks(
  tasks: readonly DependencyTask[],
): TopologicalSortResult {
  if (tasks.length === 0) {
    return { order: [], hasCycle: false };
  }

  const { knownIds, rawDepsByTask, uniqueTaskIds } = buildGraph(tasks);
  const succs = new Map<TaskId, TaskId[]>();
  const inDegree = new Map<TaskId, number>();

  for (const id of uniqueTaskIds) {
    succs.set(id, []);
    inDegree.set(id, 0);
  }

  const selfLoopIds = new Set<TaskId>();
  let hasSelfLoop = false;

  for (const id of uniqueTaskIds) {
    const deps = rawDepsByTask.get(id)!;
    const seenPred = new Set<TaskId>();
    for (const predId of deps) {
      if (predId === id) {
        hasSelfLoop = true;
        selfLoopIds.add(id);
        continue;
      }
      if (!knownIds.has(predId) || seenPred.has(predId)) continue;
      seenPred.add(predId);
      succs.get(predId)!.push(id);
      inDegree.set(id, inDegree.get(id)! + 1);
    }
  }

  const queue: TaskId[] = [];
  for (const id of uniqueTaskIds) {
    if (!selfLoopIds.has(id) && inDegree.get(id) === 0) {
      queue.push(id);
    }
  }

  const order: TaskId[] = [];
  let head = 0;
  while (head < queue.length) {
    const id = queue[head++];
    order.push(id);
    for (const nextId of succs.get(id)!) {
      if (selfLoopIds.has(nextId)) continue;
      const nextDeg = inDegree.get(nextId)! - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0) queue.push(nextId);
    }
  }

  const hasCycle = hasSelfLoop || order.length < uniqueTaskIds.length;
  return { order, hasCycle };
}
