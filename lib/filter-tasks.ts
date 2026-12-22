import type { Task, TaskId } from "./types";

export type StatusFilter = "all" | "pending" | "active" | "done" | "milestone";

export const STATUS_FILTERS: readonly StatusFilter[] = [
  "all",
  "pending",
  "active",
  "done",
  "milestone",
];

/** Returns true when a search query or non-"all" status filter is active. */
export function isFilterActive(
  query: string,
  statusFilter: StatusFilter,
): boolean {
  return query.trim().length > 0 || statusFilter !== "all";
}

function matchesQuery(task: Task, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true;
  if (task.name.toLowerCase().includes(normalizedQuery)) return true;
  if (task.notes && task.notes.toLowerCase().includes(normalizedQuery)) {
    return true;
  }
  return false;
}

function matchesStatus(
  task: Task,
  statusFilter: StatusFilter,
  isGroup: boolean,
): boolean {
  switch (statusFilter) {
    case "all":
      return true;
    case "milestone":
      return !isGroup && task.start === task.end;
    case "pending":
      return !isGroup && task.progress <= 0;
    case "active":
      return !isGroup && task.progress > 0 && task.progress < 100;
    case "done":
      return !isGroup && task.progress >= 100;
  }
}

/**
 * Pure local-first filter for task row ordering.
 *
 * - Matches tasks using a case-insensitive substring search against `name` and `notes`.
 * - Matches status filters (`all`, `pending`, `active`, `done`, `milestone`) on leaf tasks.
 *   (`all` also lets group headers match the text search directly.)
 * - Preserves ancestor group headers of any matching task and keeps the original `order`.
 * - Safely ignores dangling IDs/parentIds and handles cyclic parent references.
 */
export function filterTaskOrder(
  tasks: Task[],
  order: TaskId[],
  query: string,
  statusFilter: StatusFilter,
): TaskId[] {
  const taskMap = new Map<TaskId, Task>();
  for (const task of tasks) {
    taskMap.set(task.id, task);
  }

  const normalizedQuery = query.trim().toLowerCase();

  // Fast path: no active filter, just drop dangling IDs.
  if (!normalizedQuery && statusFilter === "all") {
    return order.filter((id) => taskMap.has(id));
  }

  const groupIds = new Set<TaskId>();
  for (const task of tasks) {
    if (task.parentId && taskMap.has(task.parentId)) {
      groupIds.add(task.parentId);
    }
  }

  const included = new Set<TaskId>();
  for (const task of tasks) {
    const isGroup = groupIds.has(task.id);
    if (
      matchesQuery(task, normalizedQuery) &&
      matchesStatus(task, statusFilter, isGroup)
    ) {
      included.add(task.id);
      // Preserve ancestor group headers (cycle-safe).
      let cur: Task | undefined = task;
      const visited = new Set<TaskId>([task.id]);
      while (cur?.parentId) {
        if (visited.has(cur.parentId)) break;
        const parent = taskMap.get(cur.parentId);
        if (!parent) break;
        visited.add(parent.id);
        included.add(parent.id);
        cur = parent;
      }
    }
  }

  return order.filter((id) => included.has(id));
}
