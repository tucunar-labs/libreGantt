import { todayISO } from "./date-utils";
import type { GanttData, Task, TaskId } from "./types";

export type ParseCSVResult =
  | { ok: true; data: GanttData }
  | { ok: false; error: string };

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REQUIRED_HEADERS = ["id", "name", "start", "end"] as const;

interface ParsedRow {
  lineNumber: number;
  cells: string[];
}

function isValidISODate(value: string): boolean {
  if (!ISO_DATE_RE.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Pure RFC 4180 CSV tokenizer.
 * Supports CRLF/LF/CR record separators, quoted fields with embedded commas,
 * escaped double quotes (`""`), and embedded newlines.
 */
function parseCSVRows(
  text: string,
): { ok: true; rows: ParsedRow[] } | { ok: false; error: string } {
  const rows: ParsedRow[] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let fieldStarted = false;
  let fieldWasQuoted = false;
  let rowHadQuotes = false;
  let line = 1;
  let rowStartLine = 1;

  const pushRow = () => {
    row.push(field);
    field = "";
    fieldStarted = false;
    fieldWasQuoted = false;
    // Ignore completely blank unquoted lines (e.g. extra trailing CRLF).
    const isBlankLine = row.length === 1 && row[0] === "" && !rowHadQuotes;
    if (!isBlankLine) {
      rows.push({ lineNumber: rowStartLine, cells: row });
    }
    row = [];
    rowHadQuotes = false;
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
          // After a closing quote, only comma, CR, LF, or EOF are valid.
          const next = text[i + 1];
          if (
            next !== undefined &&
            next !== "," &&
            next !== "\r" &&
            next !== "\n"
          ) {
            return {
              ok: false,
              error: `Unexpected character after closing quote on row ${rowStartLine}`,
            };
          }
        }
      } else {
        field += ch;
        if (ch === "\r") {
          if (text[i + 1] === "\n") {
            field += "\n";
            i++;
          }
          line++;
        } else if (ch === "\n") {
          line++;
        }
      }
      continue;
    }

    if (ch === '"') {
      if (fieldStarted) {
        return {
          ok: false,
          error: `Unexpected quote in unquoted field on row ${rowStartLine}`,
        };
      }
      inQuotes = true;
      fieldStarted = true;
      fieldWasQuoted = true;
      rowHadQuotes = true;
      continue;
    }

    if (ch === ",") {
      row.push(field);
      field = "";
      fieldStarted = false;
      fieldWasQuoted = false;
      continue;
    }

    if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") {
        i++;
      }
      pushRow();
      line++;
      rowStartLine = line;
      continue;
    }

    if (!fieldStarted && !fieldWasQuoted) {
      fieldStarted = true;
    }
    field += ch;
  }

  if (inQuotes) {
    return {
      ok: false,
      error: `Unterminated quoted field starting on row ${rowStartLine}`,
    };
  }

  if (fieldStarted || fieldWasQuoted || row.length > 0) {
    pushRow();
  }

  return { ok: true, rows };
}

/**
 * Parse an RFC 4180 CSV string (such as `buildCSV` output) into validated `GanttData`.
 *
 * Strips an optional leading UTF-8 BOM, handles quoted fields with commas, doubled
 * quotes, and embedded newlines, and validates ISO dates, progress, budgets,
 * parent references, and dependencies.
 */
export function parseCSVToGanttData(
  csvText: string,
  projectName?: string,
): ParseCSVResult {
  if (typeof csvText !== "string") {
    return { ok: false, error: "CSV input must be a string" };
  }

  const stripped = csvText.startsWith("\uFEFF") ? csvText.slice(1) : csvText;
  const parsed = parseCSVRows(stripped);
  if (!parsed.ok) return parsed;

  if (parsed.rows.length === 0) {
    return { ok: false, error: "CSV is empty" };
  }

  const headerRow = parsed.rows[0];
  const headerIndex = new Map<string, number>();
  for (let i = 0; i < headerRow.cells.length; i++) {
    const key = headerRow.cells[i].trim().toLowerCase();
    if (!key) {
      return { ok: false, error: `Empty column header at index ${i + 1}` };
    }
    if (headerIndex.has(key)) {
      return { ok: false, error: `Duplicate column header "${key}"` };
    }
    headerIndex.set(key, i);
  }

  const missing = REQUIRED_HEADERS.filter((h) => !headerIndex.has(h));
  if (missing.length > 0) {
    return {
      ok: false,
      error: `Missing required column(s): ${missing.join(", ")}`,
    };
  }

  const expectedCols = headerRow.cells.length;
  const cell = (cells: string[], col: string): string => {
    const idx = headerIndex.get(col);
    return idx === undefined ? "" : (cells[idx] ?? "");
  };

  const tasks: Task[] = [];
  const taskIds = new Set<TaskId>();
  const parentIdsWithChildren = new Set<TaskId>();

  for (let r = 1; r < parsed.rows.length; r++) {
    const { lineNumber, cells } = parsed.rows[r];
    if (cells.length !== expectedCols) {
      return {
        ok: false,
        error: `Row ${lineNumber}: expected ${expectedCols} columns, got ${cells.length}`,
      };
    }

    const id = cell(cells, "id").trim();
    if (!id) {
      return { ok: false, error: `Row ${lineNumber}: missing task id` };
    }
    if (taskIds.has(id)) {
      return { ok: false, error: `Row ${lineNumber}: duplicate task id "${id}"` };
    }
    taskIds.add(id);

    const name = cell(cells, "name");
    const rawParentId = cell(cells, "parent_id").trim();
    const parentId = rawParentId === "" ? null : rawParentId;
    if (parentId !== null) {
      parentIdsWithChildren.add(parentId);
    }

    const start = cell(cells, "start").trim();
    if (!isValidISODate(start)) {
      return {
        ok: false,
        error: `Row ${lineNumber} (${id}): invalid start date "${start}" (expected YYYY-MM-DD)`,
      };
    }

    const end = cell(cells, "end").trim();
    if (!isValidISODate(end)) {
      return {
        ok: false,
        error: `Row ${lineNumber} (${id}): invalid end date "${end}" (expected YYYY-MM-DD)`,
      };
    }

    if (start > end) {
      return {
        ok: false,
        error: `Row ${lineNumber} (${id}): start date (${start}) is after end date (${end})`,
      };
    }

    const rawProgress = cell(cells, "progress").trim();
    let progress = 0;
    if (rawProgress !== "") {
      const parsedProgress = Number(rawProgress);
      if (!Number.isFinite(parsedProgress) || parsedProgress < 0 || parsedProgress > 100) {
        return {
          ok: false,
          error: `Row ${lineNumber} (${id}): invalid progress "${rawProgress}" (expected 0-100)`,
        };
      }
      progress = parsedProgress;
    }

    const rawBudget = cell(cells, "budget").trim();
    let budget: number | undefined;
    if (rawBudget !== "") {
      const parsedBudget = Number(rawBudget);
      if (!Number.isFinite(parsedBudget) || parsedBudget < 0) {
        return {
          ok: false,
          error: `Row ${lineNumber} (${id}): invalid budget "${rawBudget}" (expected non-negative number)`,
        };
      }
      budget = parsedBudget;
    }

    const rawDeps = cell(cells, "dependencies").trim();
    const depSet = new Set<TaskId>();
    if (rawDeps !== "") {
      for (const token of rawDeps.split(";")) {
        const dep = token.trim();
        if (dep) depSet.add(dep);
      }
    }

    const color = cell(cells, "color").trim();
    const notes = cell(cells, "notes");

    const task: Task = {
      id,
      name,
      start,
      end,
      progress,
      parentId,
      dependencies: Array.from(depSet),
      ...(budget !== undefined ? { budget } : {}),
      ...(color !== "" ? { color } : {}),
      ...(notes !== "" ? { notes } : {}),
    };

    tasks.push(task);
  }

  for (const task of tasks) {
    if (task.parentId !== null) {
      if (task.parentId === task.id) {
        return {
          ok: false,
          error: `Task "${task.id}" cannot be its own parent`,
        };
      }
      if (!taskIds.has(task.parentId)) {
        return {
          ok: false,
          error: `Task "${task.id}" references unknown parent_id "${task.parentId}"`,
        };
      }
    }

    for (const dep of task.dependencies) {
      if (dep === task.id) {
        return {
          ok: false,
          error: `Task "${task.id}" cannot depend on itself`,
        };
      }
      if (!taskIds.has(dep)) {
        return {
          ok: false,
          error: `Task "${task.id}" references unknown dependency "${dep}"`,
        };
      }
    }

    // Group rows in `buildCSV` carry rolled-up leaf budgets; omit them on
    // parents that have children so totals are derived dynamically without
    // leaving stale rolled-up values.
    if (parentIdsWithChildren.has(task.id)) {
      delete task.budget;
    }
  }

  const startDate =
    tasks.length > 0
      ? tasks.reduce((min, t) => (t.start < min ? t.start : min), tasks[0].start)
      : todayISO();

  const resolvedProjectName = projectName?.trim() || "Imported project";

  return {
    ok: true,
    data: {
      project: {
        name: resolvedProjectName,
        startDate,
      },
      tasks,
      order: tasks.map((t) => t.id),
    },
  };
}
