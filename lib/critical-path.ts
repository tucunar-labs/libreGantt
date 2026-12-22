import type { Task, TaskId } from "./types";
import { daysBetween } from "./date-utils";

export interface TaskSchedule {
  id: TaskId;
  /** Inclusive task duration in calendar days (clamped to >= 0). */
  duration: number;
  /** Earliest start offset in days from project start (0-based). */
  earlyStart: number;
  /** Earliest finish offset in days from project start. */
  earlyFinish: number;
  /** Latest start offset in days without delaying the project. */
  lateStart: number;
  /** Latest finish offset in days without delaying the project. */
  lateFinish: number;
  /** Total float/slack in days (lateStart - earlyStart). */
  totalSlack: number;
  /** True when totalSlack === 0. */
  isCritical: boolean;
}

export interface CriticalPathResult {
  /** Per-task CPM schedule metrics for all acyclic tasks. */
  schedule: Map<TaskId, TaskSchedule>;
  /** Task IDs on the critical path (totalSlack === 0). */
  criticalTaskIds: Set<TaskId>;
  /** Dependency edge keys (`${fromId}->${toId}`) on the critical path. */
  criticalEdgeIds: Set<string>;
  /** Overall project duration in days (0 if empty or all tasks are in cycles). */
  projectDuration: number;
  /** True if the dependency graph contained a cycle (including self-loops). */
  hasCycle: boolean;
  /** Task IDs participating in or blocked downstream of a cycle. */
  cycleTaskIds: Set<TaskId>;
}

/** Build the canonical edge key used by DependencyArrows. */
export function edgeKey(from: TaskId, to: TaskId): string {
  return `${from}->${to}`;
}

/** Inclusive duration in days (matches TaskTable and store conventions). */
function taskDuration(task: Task): number {
  return Math.max(0, daysBetween(task.start, task.end) + 1);
}

/**
 * Compute the Critical Path Method (CPM) schedule for a set of tasks using
 * Finish-to-Start dependencies.
 *
 * Handles disconnected components (all roots start at day 0; slack is measured
 * against the overall project duration), duplicate or dangling dependency IDs,
 * self-loops, and multi-node cycles gracefully. Cyclic and cycle-blocked tasks
 * are excluded from the forward/backward passes and reported in `cycleTaskIds`.
 */
export function computeCriticalPath(tasks: Task[]): CriticalPathResult {
  const schedule = new Map<TaskId, TaskSchedule>();
  const criticalTaskIds = new Set<TaskId>();
  const criticalEdgeIds = new Set<string>();
  const cycleTaskIds = new Set<TaskId>();

  if (tasks.length === 0) {
    return {
      schedule,
      criticalTaskIds,
      criticalEdgeIds,
      projectDuration: 0,
      hasCycle: false,
      cycleTaskIds,
    };
  }

  const taskMap = new Map<TaskId, Task>();
  const durations = new Map<TaskId, number>();
  for (const task of tasks) {
    taskMap.set(task.id, task);
    durations.set(task.id, taskDuration(task));
  }

  // Deduplicated adjacency lists (ignoring dangling references & self-loops)
  const preds = new Map<TaskId, TaskId[]>();
  const succs = new Map<TaskId, TaskId[]>();
  const inDegree = new Map<TaskId, number>();

  for (const task of tasks) {
    preds.set(task.id, []);
    succs.set(task.id, []);
    inDegree.set(task.id, 0);
  }

  let hasSelfLoop = false;
  const selfLoopIds = new Set<TaskId>();

  for (const task of tasks) {
    const seen = new Set<TaskId>();
    for (const depId of task.dependencies) {
      if (depId === task.id) {
        hasSelfLoop = true;
        selfLoopIds.add(task.id);
        continue;
      }
      if (!taskMap.has(depId) || seen.has(depId)) continue;
      seen.add(depId);
      preds.get(task.id)!.push(depId);
      succs.get(depId)!.push(task.id);
      inDegree.set(task.id, inDegree.get(task.id)! + 1);
    }
  }

  // Kahn's topological sort; self-loop tasks are excluded immediately so they
  // cannot leak into the valid acyclic schedule.
  const queue: TaskId[] = [];
  for (const task of tasks) {
    if (!selfLoopIds.has(task.id) && inDegree.get(task.id) === 0) {
      queue.push(task.id);
    }
  }

  const topoOrder: TaskId[] = [];
  let head = 0;
  while (head < queue.length) {
    const id = queue[head++];
    topoOrder.push(id);
    for (const nextId of succs.get(id)!) {
      if (selfLoopIds.has(nextId)) continue;
      const nextDeg = inDegree.get(nextId)! - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0) queue.push(nextId);
    }
  }

  const acyclicSet = new Set(topoOrder);
  for (const task of tasks) {
    if (!acyclicSet.has(task.id)) {
      cycleTaskIds.add(task.id);
    }
  }
  const hasCycle = hasSelfLoop || cycleTaskIds.size > 0;

  if (topoOrder.length === 0) {
    return {
      schedule,
      criticalTaskIds,
      criticalEdgeIds,
      projectDuration: 0,
      hasCycle,
      cycleTaskIds,
    };
  }

  // Forward pass: compute ES and EF
  const earlyStart = new Map<TaskId, number>();
  const earlyFinish = new Map<TaskId, number>();
  let projectDuration = 0;

  for (const id of topoOrder) {
    let es = 0;
    for (const predId of preds.get(id)!) {
      if (!acyclicSet.has(predId)) continue;
      const predEf = earlyFinish.get(predId)!;
      if (predEf > es) es = predEf;
    }
    const ef = es + durations.get(id)!;
    earlyStart.set(id, es);
    earlyFinish.set(id, ef);
    if (ef > projectDuration) projectDuration = ef;
  }

  // Backward pass: compute LF, LS, and total slack
  const lateStart = new Map<TaskId, number>();
  const lateFinish = new Map<TaskId, number>();

  for (let i = topoOrder.length - 1; i >= 0; i--) {
    const id = topoOrder[i];
    let lf = projectDuration;
    let hasAcyclicSucc = false;
    for (const succId of succs.get(id)!) {
      if (!acyclicSet.has(succId)) continue;
      const succLs = lateStart.get(succId)!;
      if (!hasAcyclicSucc || succLs < lf) {
        lf = succLs;
        hasAcyclicSucc = true;
      }
    }
    const ls = lf - durations.get(id)!;
    lateStart.set(id, ls);
    lateFinish.set(id, lf);

    const es = earlyStart.get(id)!;
    const ef = earlyFinish.get(id)!;
    const totalSlack = ls - es;
    const isCritical = totalSlack === 0;

    schedule.set(id, {
      id,
      duration: durations.get(id)!,
      earlyStart: es,
      earlyFinish: ef,
      lateStart: ls,
      lateFinish: lf,
      totalSlack,
      isCritical,
    });

    if (isCritical) {
      criticalTaskIds.add(id);
    }
  }

  // Critical edges: both endpoints are critical AND the edge itself has zero slack
  // (EF[from] === LS[to]). This avoids falsely marking non-tight shortcut edges
  // between two otherwise critical tasks.
  for (const id of topoOrder) {
    if (!criticalTaskIds.has(id)) continue;
    const toLs = lateStart.get(id)!;
    for (const predId of preds.get(id)!) {
      if (!criticalTaskIds.has(predId)) continue;
      if (earlyFinish.get(predId)! === toLs) {
        criticalEdgeIds.add(edgeKey(predId, id));
      }
    }
  }

  return {
    schedule,
    criticalTaskIds,
    criticalEdgeIds,
    projectDuration,
    hasCycle,
    cycleTaskIds,
  };
}
