import { daysBetween } from "./date-utils";
import type { Task, TaskId } from "./types";

export interface ProjectStats {
  /** Number of leaf (non-group) tasks. */
  leafCount: number;
  /** Number of group (parent) tasks. */
  groupCount: number;
  /** Total tasks included (leafCount + groupCount). */
  totalCount: number;
  /** Number of leaf tasks that are milestones (start === end). */
  milestoneCount: number;
  /** Number of leaf tasks with progress >= 100. */
  doneCount: number;
  /** Number of leaf tasks with 0 < progress < 100. */
  activeCount: number;
  /** Number of leaf tasks with progress <= 0. */
  pendingCount: number;
  /** Duration-weighted progress percentage (0..100, rounded integer) across leaf tasks. */
  weightedProgress: number;
  /** Sum of inclusive durations (days) across leaf tasks. */
  totalDurationDays: number;
  /** Earliest valid ISO start date (YYYY-MM-DD) across included tasks, or null. */
  start: string | null;
  /** Latest valid ISO end date (YYYY-MM-DD) across included tasks, or null. */
  end: string | null;
  /** Inclusive calendar day span between start and end, or 0 if none. */
  spanDays: number;
  /** Sum of finite numeric budgets across leaf tasks. */
  totalBudget: number;
  /** True when at least one leaf task defines a finite numeric budget. */
  hasBudget: boolean;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidISODate(value: string): boolean {
  return ISO_DATE_RE.test(value) && Number.isFinite(daysBetween(value, value));
}

function inclusiveDurationDays(start: string, end: string): number {
  if (!isValidISODate(start) || !isValidISODate(end)) return 0;
  const diff = daysBetween(start, end);
  return Number.isFinite(diff) ? Math.max(0, diff + 1) : 0;
}

/**
 * Compute summary statistics for a project from `tasks` and `order`.
 *
 * - Deduplicates `order` and safely ignores dangling IDs not present in `tasks`.
 * - Classifies groups using `tasks` parent references (consistent with `filterTaskOrder`
 *   and `TaskTable`), so group headers are never double-counted as leaves.
 * - Counts status buckets (done/active/pending), milestones (`start === end`), budget,
 *   and duration-weighted progress across leaf tasks only.
 * - Computes overall start/end date span across all included tasks.
 */
export function computeProjectStats(
  tasks: readonly Task[],
  order: readonly TaskId[],
): ProjectStats {
  const taskMap = new Map<TaskId, Task>();
  for (const task of tasks) {
    taskMap.set(task.id, task);
  }

  const groupIds = new Set<TaskId>();
  for (const task of tasks) {
    if (task.parentId && taskMap.has(task.parentId)) {
      groupIds.add(task.parentId);
    }
  }

  const seen = new Set<TaskId>();
  let leafCount = 0;
  let groupCount = 0;
  let milestoneCount = 0;
  let doneCount = 0;
  let activeCount = 0;
  let pendingCount = 0;
  let totalDurationDays = 0;
  let weightedProgressSum = 0;
  let start: string | null = null;
  let end: string | null = null;
  let totalBudget = 0;
  let hasBudget = false;

  for (const id of order) {
    if (seen.has(id)) continue;
    const task = taskMap.get(id);
    if (!task) continue;
    seen.add(id);

    if (isValidISODate(task.start)) {
      if (start === null || task.start < start) start = task.start;
    }
    if (isValidISODate(task.end)) {
      if (end === null || task.end > end) end = task.end;
    }

    if (groupIds.has(task.id)) {
      groupCount += 1;
      continue;
    }

    leafCount += 1;

    if (
      isValidISODate(task.start) &&
      isValidISODate(task.end) &&
      task.start === task.end
    ) {
      milestoneCount += 1;
    }

    const rawProgress = Number.isFinite(task.progress) ? task.progress : 0;
    if (rawProgress >= 100) {
      doneCount += 1;
    } else if (rawProgress > 0) {
      activeCount += 1;
    } else {
      pendingCount += 1;
    }

    const duration = inclusiveDurationDays(task.start, task.end);
    const clampedProgress = Math.min(100, Math.max(0, rawProgress));
    totalDurationDays += duration;
    weightedProgressSum += duration * clampedProgress;

    if (typeof task.budget === "number" && Number.isFinite(task.budget)) {
      totalBudget += task.budget;
      hasBudget = true;
    }
  }

  const weightedProgress =
    totalDurationDays > 0 ? Math.round(weightedProgressSum / totalDurationDays) : 0;

  const spanDays =
    start !== null && end !== null && start <= end
      ? Math.max(0, daysBetween(start, end) + 1)
      : 0;

  return {
    leafCount,
    groupCount,
    totalCount: leafCount + groupCount,
    milestoneCount,
    doneCount,
    activeCount,
    pendingCount,
    weightedProgress,
    totalDurationDays,
    start,
    end,
    spanDays,
    totalBudget,
    hasBudget,
  };
}
