import type { GanttData, Task, TaskId } from "./types";
import { daysBetween } from "./date-utils";

export interface MermaidOptions {
  /** Group parent tasks into Mermaid `section` blocks (default: true). */
  includeSections?: boolean;
  /** Emit Mermaid `after <id>` syntax for valid dependencies instead of explicit start dates (default: false). */
  useAfterDependencies?: boolean;
}

function durationDays(start: string, end: string): number {
  return Math.max(1, daysBetween(start, end) + 1);
}

/** Return tasks in `data.order`, followed by any tasks missing from `order`. */
function getOrderedTasks(data: GanttData): Task[] {
  const map = new Map<TaskId, Task>(data.tasks.map((t) => [t.id, t]));
  const seen = new Set<TaskId>();
  const ordered: Task[] = [];
  for (const id of data.order ?? []) {
    const task = map.get(id);
    if (task && !seen.has(id)) {
      ordered.push(task);
      seen.add(id);
    }
  }
  for (const task of data.tasks) {
    if (!seen.has(task.id)) {
      ordered.push(task);
      seen.add(task.id);
    }
  }
  return ordered;
}

function buildChildMap(tasks: Task[]): Map<TaskId, Task[]> {
  const childMap = new Map<TaskId, Task[]>();
  for (const t of tasks) {
    if (t.parentId) {
      const list = childMap.get(t.parentId) ?? [];
      list.push(t);
      childMap.set(t.parentId, list);
    }
  }
  return childMap;
}

/** Derive rolled-up start/end/progress for parent tasks from their children (pure helper). */
function computeEffectiveTasks(tasks: Task[]): Map<TaskId, Task> {
  const childMap = buildChildMap(tasks);
  const byId = new Map<TaskId, Task>(tasks.map((t) => [t.id, t]));
  const memo = new Map<TaskId, Task>();
  const visiting = new Set<TaskId>();

  const resolve = (task: Task): Task => {
    const cached = memo.get(task.id);
    if (cached) return cached;
    const rawKids = childMap.get(task.id);
    if (!rawKids || rawKids.length === 0 || visiting.has(task.id)) {
      memo.set(task.id, task);
      return task;
    }
    visiting.add(task.id);
    const kids = rawKids.map((k) => resolve(k));
    visiting.delete(task.id);

    const start = kids.reduce((m, c) => (c.start < m ? c.start : m), kids[0].start);
    const end = kids.reduce((m, c) => (c.end > m ? c.end : m), kids[0].end);
    const totalDays = kids.reduce((s, c) => s + durationDays(c.start, c.end), 0);
    const done = kids.reduce(
      (s, c) => s + (durationDays(c.start, c.end) * c.progress) / 100,
      0,
    );
    const progress = totalDays > 0 ? Math.round((done / totalDays) * 100) : 0;
    const effective = { ...task, start, end, progress };
    memo.set(task.id, effective);
    return effective;
  };

  for (const t of tasks) {
    if (!memo.has(t.id) && byId.has(t.id)) resolve(t);
  }
  return memo;
}

/** Recursive leaf budget roll-up for groups (matches `rolledUpBudget` in store). */
function computeRolledUpBudget(
  childMap: Map<TaskId, Task[]>,
  id: TaskId,
  visited = new Set<TaskId>(),
): number | undefined {
  if (visited.has(id)) return undefined;
  visited.add(id);
  const kids = childMap.get(id);
  if (!kids || kids.length === 0) return undefined;
  let total = 0;
  let found = false;
  for (const k of kids) {
    const grand = childMap.get(k.id);
    if (grand && grand.length > 0) {
      const sub = computeRolledUpBudget(childMap, k.id, visited);
      if (sub !== undefined) {
        total += sub;
        found = true;
      }
    } else if (typeof k.budget === "number") {
      total += k.budget;
      found = true;
    }
  }
  return found ? total : undefined;
}

function sanitizeMermaidLabel(value: string): string {
  const cleaned = value
    .replace(/\r?\n/g, " ")
    .replace(/:/g, " -")
    .replace(/;/g, ",")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || "Untitled";
}

function buildMermaidIdMap(tasks: Task[]): Map<TaskId, string> {
  const used = new Set<string>();
  const map = new Map<TaskId, string>();
  for (const t of tasks) {
    let base = t.id.replace(/[^a-zA-Z0-9_]/g, "_").replace(/^_+|_+$/g, "");
    if (!base) base = "task";
    if (/^\d/.test(base)) base = `t_${base}`;
    let candidate = base;
    let i = 2;
    while (used.has(candidate)) {
      candidate = `${base}_${i++}`;
    }
    used.add(candidate);
    map.set(t.id, candidate);
  }
  return map;
}

function formatMermaidTaskLine(
  task: Task,
  mermaidIds: Map<TaskId, string>,
  emittedLeafIds: Set<TaskId>,
  useAfterDependencies: boolean,
): string {
  const label = sanitizeMermaidLabel(task.name);
  const id = mermaidIds.get(task.id) ?? "task";
  const isMilestone = task.start === task.end;
  const tags: string[] = [];

  if (task.progress >= 100) tags.push("done");
  else if (task.progress > 0) tags.push("active");
  if (isMilestone) tags.push("milestone");

  tags.push(id);

  const validDeps = task.dependencies.filter((d) => emittedLeafIds.has(d));
  const durationToken = isMilestone ? "0d" : `${durationDays(task.start, task.end)}d`;

  if (useAfterDependencies && validDeps.length > 0) {
    const depTokens = validDeps.map((d) => mermaidIds.get(d)!).join(" ");
    return `    ${label} :${tags.join(", ")}, after ${depTokens}, ${durationToken}`;
  }

  return `    ${label} :${tags.join(", ")}, ${task.start}, ${durationToken}`;
}

/**
 * Generate a valid Mermaid Gantt diagram string from `GanttData`.
 *
 * Uses inclusive day durations (`Nd`, or `0d` for single-day milestones) so the
 * rendered spans match libreGantt identically across Mermaid versions.
 */
export function buildMermaidGantt(
  data: GanttData,
  opts: MermaidOptions = {},
): string {
  const { includeSections = true, useAfterDependencies = false } = opts;
  const ordered = getOrderedTasks(data);
  const childMap = buildChildMap(data.tasks);
  const effectiveMap = computeEffectiveTasks(data.tasks);
  const taskById = new Map<TaskId, Task>(data.tasks.map((t) => [t.id, t]));
  const hasChildren = (id: TaskId) => (childMap.get(id)?.length ?? 0) > 0;
  const mermaidIds = buildMermaidIdMap(ordered);

  const lines: string[] = [
    "gantt",
    `    title ${sanitizeMermaidLabel(data.project.name || "Gantt")}`,
    "    dateFormat YYYY-MM-DD",
    "    axisFormat %Y-%m-%d",
  ];

  // Collect leaf tasks so `after` only references actual Mermaid task IDs.
  const leafIds = new Set<TaskId>(
    ordered.filter((t) => !hasChildren(t.id)).map((t) => t.id),
  );

  // Build section label by walking ancestors when nested groups exist.
  const sectionLabel = (parentId: TaskId | null): string | null => {
    if (!parentId) return null;
    const parts: string[] = [];
    const seen = new Set<TaskId>();
    let cur: Task | undefined = taskById.get(parentId);
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      parts.unshift(sanitizeMermaidLabel(cur.name));
      cur = cur.parentId ? taskById.get(cur.parentId) : undefined;
    }
    return parts.length > 0 ? parts.join(" / ") : null;
  };

  let currentSection: string | null = null;
  let emittedAnySection = false;
  const emittedLeafNotes: string[] = [];

  for (const raw of ordered) {
    if (hasChildren(raw.id)) {
      continue;
    }
    const task = effectiveMap.get(raw.id) ?? raw;

    if (includeSections) {
      const targetSection = sectionLabel(raw.parentId);
      const effectiveSection =
        targetSection ?? (emittedAnySection ? "General" : null);
      if (effectiveSection !== null && effectiveSection !== currentSection) {
        lines.push(`    section ${effectiveSection}`);
        currentSection = effectiveSection;
        emittedAnySection = true;
      }
    }

    lines.push(
      formatMermaidTaskLine(task, mermaidIds, leafIds, useAfterDependencies),
    );

    if (!useAfterDependencies && task.dependencies.length > 0) {
      const depNames = task.dependencies
        .map((d) => taskById.get(d)?.name)
        .filter((n): n is string => Boolean(n))
        .map(sanitizeMermaidLabel);
      if (depNames.length > 0) {
        emittedLeafNotes.push(
          `    %% ${sanitizeMermaidLabel(task.name)} depends on: ${depNames.join(", ")}`,
        );
      }
    }
  }

  if (emittedLeafNotes.length > 0) {
    lines.push(...emittedLeafNotes);
  }

  return lines.join("\n") + "\n";
}

export function escapeCSVCell(value: string | number | undefined | null): string {
  if (value === undefined || value === null) return "";
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export const CSV_HEADERS = [
  "id",
  "name",
  "parent_id",
  "type",
  "start",
  "end",
  "duration_days",
  "progress",
  "budget",
  "dependencies",
  "color",
  "notes",
] as const;

/**
 * Generate an RFC 4180 CSV string from `GanttData`.
 *
 * Groups include rolled-up dates, progress, and budgets computed from leaves.
 */
export function buildCSV(data: GanttData): string {
  const ordered = getOrderedTasks(data);
  const childMap = buildChildMap(data.tasks);
  const effectiveMap = computeEffectiveTasks(data.tasks);
  const hasChildren = (id: TaskId) => (childMap.get(id)?.length ?? 0) > 0;

  const rows: string[] = [CSV_HEADERS.join(",")];

  for (const raw of ordered) {
    const isGroup = hasChildren(raw.id);
    const task = effectiveMap.get(raw.id) ?? raw;
    const type = isGroup ? "group" : task.start === task.end ? "milestone" : "task";
    const budget = isGroup
      ? computeRolledUpBudget(childMap, raw.id)
      : raw.budget;

    const cells = [
      raw.id,
      raw.name,
      raw.parentId ?? "",
      type,
      task.start,
      task.end,
      durationDays(task.start, task.end),
      task.progress,
      budget ?? "",
      raw.dependencies.join(";"),
      raw.color ?? "",
      raw.notes ?? "",
    ];

    rows.push(cells.map(escapeCSVCell).join(","));
  }

  return rows.join("\r\n") + "\r\n";
}
