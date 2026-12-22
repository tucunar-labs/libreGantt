import { addDays, format, parseISO } from "date-fns";
import type { Task, TaskId } from "./types";

const ISO_DATE_FORMAT = "yyyy-MM-dd";

export interface DuplicateTaskTreeResult {
  /** Cloned tasks (root first, then descendants preserving original order). */
  tasks: Task[];
  /** Newly allocated ID for the cloned root task, or null if `taskId` was not found. */
  rootId: TaskId | null;
  /** Mapping from each original task ID in the subtree to its cloned task ID. */
  idMap: Map<TaskId, TaskId>;
}

function defaultMakeId(): TaskId {
  return "t-" + Math.random().toString(36).slice(2, 9);
}

/**
 * Shift a YYYY-MM-DD calendar date by `days` using date-fns local calendar
 * arithmetic (`parseISO` + `addDays` + `format`), avoiding UTC/DST off-by-one drift.
 * Invalid date strings are returned unchanged.
 */
function shiftCalendarDate(iso: string, days: number): string {
  const parsed = parseISO(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return format(addDays(parsed, days), ISO_DATE_FORMAT);
}

/**
 * Collect the IDs of `rootId` and (optionally) all its descendants.
 * Safe against corrupted cyclic `parentId` references: each ID is added at most once.
 */
function collectSubtreeIds(
  tasks: readonly Task[],
  rootId: TaskId,
  includeDescendants: boolean,
): Set<TaskId> {
  const subtree = new Set<TaskId>([rootId]);
  if (!includeDescendants) return subtree;

  const childrenByParent = new Map<TaskId, TaskId[]>();
  for (const task of tasks) {
    if (!task.parentId) continue;
    const list = childrenByParent.get(task.parentId);
    if (list) list.push(task.id);
    else childrenByParent.set(task.parentId, [task.id]);
  }

  const queue: TaskId[] = [rootId];
  let head = 0;
  while (head < queue.length) {
    const currentId = queue[head++];
    const children = childrenByParent.get(currentId);
    if (!children) continue;
    for (const childId of children) {
      if (!subtree.has(childId)) {
        subtree.add(childId);
        queue.push(childId);
      }
    }
  }

  return subtree;
}

/**
 * Pure helper that shifts `start` and `end` of `taskId` (and optionally all its
 * descendants) by `deltaDays` calendar days.
 *
 * - DST-safe via `date-fns` `parseISO` / `addDays` / `format`.
 * - Preserves task durations and milestones (`start === end`).
 * - Handles `deltaDays === 0`, non-finite deltas, and missing `taskId` as safe copies.
 * - Never double-shifts descendants, even with cyclic `parentId` references.
 * - Never mutates input arrays or task objects.
 */
export function shiftTaskDates(
  tasks: readonly Task[],
  taskId: TaskId,
  deltaDays: number,
  includeDescendants = true,
): Task[] {
  const days = Number.isFinite(deltaDays) ? Math.trunc(deltaDays) : 0;
  if (days === 0 || !tasks.some((t) => t.id === taskId)) {
    return tasks.slice();
  }

  const toShift = collectSubtreeIds(tasks, taskId, includeDescendants);

  return tasks.map((task) => {
    if (!toShift.has(task.id)) return task;
    const start = shiftCalendarDate(task.start, days);
    const end = shiftCalendarDate(task.end, days);
    if (start === task.start && end === task.end) return task;
    return { ...task, start, end };
  });
}

/**
 * Pure helper that clones a task and all of its descendants with unique IDs.
 *
 * - Preserves root-first order and the original relative order of descendants.
 * - Preserves task fields (`name`, `start`, `end`, `progress`, `color`,
 *   `collapsed`, `notes`, `budget`, `hideLabel`, and milestones).
 * - Guarantees generated IDs do not collide with existing or newly created IDs,
 *   even if a custom `makeId` returns duplicates.
 * - Keeps the cloned root's original `parentId` (sibling placement) and remaps
 *   every descendant's `parentId` to its cloned parent.
 * - Remaps internal `dependencies` to cloned IDs and preserves external
 *   `dependencies` cleanly (deduplicated, without self-loops).
 * - Safe against corrupted cyclic `parentId` references.
 * - Never mutates input arrays or task objects.
 */
export function duplicateTaskTree(
  tasks: readonly Task[],
  taskId: TaskId,
  makeId: (sourceId: TaskId) => TaskId = defaultMakeId,
): DuplicateTaskTreeResult {
  const root = tasks.find((t) => t.id === taskId);
  if (!root) {
    return { tasks: [], rootId: null, idMap: new Map() };
  }

  const subtreeIds = collectSubtreeIds(tasks, taskId, true);
  const rest = tasks.filter((t) => t.id !== taskId && subtreeIds.has(t.id));
  const originals = [root, ...rest];

  const usedIds = new Set<TaskId>(tasks.map((t) => t.id));
  const allocateUniqueId = (sourceId: TaskId): TaskId => {
    const base = makeId(sourceId);
    if (!usedIds.has(base)) {
      usedIds.add(base);
      return base;
    }
    let suffix = 1;
    let candidate = `${base}-${suffix}`;
    while (usedIds.has(candidate)) {
      suffix += 1;
      candidate = `${base}-${suffix}`;
    }
    usedIds.add(candidate);
    return candidate;
  };

  const idMap = new Map<TaskId, TaskId>();
  for (const orig of originals) {
    idMap.set(orig.id, allocateUniqueId(orig.id));
  }

  const clones: Task[] = originals.map((orig) => {
    const newId = idMap.get(orig.id)!;
    const parentId =
      orig.id === taskId
        ? orig.parentId
        : orig.parentId !== null
          ? (idMap.get(orig.parentId) ?? orig.parentId)
          : null;

    const seenDeps = new Set<TaskId>();
    const dependencies: TaskId[] = [];
    for (const depId of orig.dependencies) {
      const mapped = idMap.get(depId) ?? depId;
      if (mapped === newId || seenDeps.has(mapped)) continue;
      seenDeps.add(mapped);
      dependencies.push(mapped);
    }

    return {
      ...orig,
      id: newId,
      parentId,
      dependencies,
    };
  });

  return {
    tasks: clones,
    rootId: idMap.get(taskId) ?? null,
    idMap,
  };
}
