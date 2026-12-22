import { MIN_ZOOM, MAX_ZOOM } from "./timeline-utils";
import type { GanttData, Project, Task, TaskId, TimeScale } from "./types";

export const PROJECT_JSON_VERSION = 1 as const;

export type LabelMode = "in" | "out" | "off";

export interface ColumnWidths {
  date: number;
  dur: number;
  budget: number;
  pct: number;
}

export interface ProjectSettings {
  scale?: TimeScale;
  showDependencies?: boolean;
  showWeekends?: boolean;
  showToday?: boolean;
  showCriticalPath?: boolean;
  labelMode?: LabelMode;
  columnWidths?: ColumnWidths;
  fontScale?: number;
  zoom?: number;
}

export interface ProjectExportV1 {
  version: typeof PROJECT_JSON_VERSION;
  project: Project;
  tasks: Task[];
  order: TaskId[];
  settings?: ProjectSettings;
}

export type JsonValidationErrorCode =
  | "empty_input"
  | "invalid_syntax"
  | "invalid_shape"
  | "unsupported_version"
  | "missing_field"
  | "invalid_field"
  | "duplicate_id"
  | "invalid_date"
  | "invalid_progress"
  | "invalid_budget"
  | "invalid_parent"
  | "invalid_dependency"
  | "invalid_order"
  | "invalid_settings";

export type ParseProjectJsonResult =
  | {
      ok: true;
      version: number;
      data: GanttData;
      settings?: ProjectSettings;
    }
  | {
      ok: false;
      code: JsonValidationErrorCode;
      error: string;
    };

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_SCALES = new Set<TimeScale>(["day", "week", "month"]);
const VALID_LABEL_MODES = new Set<LabelMode>(["in", "out", "off"]);
const COLUMN_WIDTH_KEYS = ["date", "dur", "budget", "pct"] as const;
const MIN_FONT_SCALE = 0.8;
const MAX_FONT_SCALE = 1.5;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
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

function normalizeOrder(order: readonly TaskId[] | undefined, tasks: readonly Task[]): TaskId[] {
  const validIds = new Set<TaskId>(tasks.map((t) => t.id));
  const seen = new Set<TaskId>();
  const out: TaskId[] = [];
  if (order) {
    for (const id of order) {
      if (validIds.has(id) && !seen.has(id)) {
        out.push(id);
        seen.add(id);
      }
    }
  }
  for (const t of tasks) {
    if (!seen.has(t.id)) {
      out.push(t.id);
      seen.add(t.id);
    }
  }
  return out;
}

function cloneProject(project: Project): Project {
  return {
    name: project.name,
    ...(project.description !== undefined ? { description: project.description } : {}),
    startDate: project.startDate,
  };
}

function cloneTask(task: Task): Task {
  return {
    id: task.id,
    name: task.name,
    start: task.start,
    end: task.end,
    progress: task.progress,
    parentId: task.parentId,
    dependencies: [...task.dependencies],
    ...(task.color !== undefined ? { color: task.color } : {}),
    ...(task.collapsed !== undefined ? { collapsed: task.collapsed } : {}),
    ...(task.notes !== undefined ? { notes: task.notes } : {}),
    ...(task.budget !== undefined ? { budget: task.budget } : {}),
    ...(task.hideLabel !== undefined ? { hideLabel: task.hideLabel } : {}),
  };
}

function cloneSettings(settings: ProjectSettings): ProjectSettings | undefined {
  const out: ProjectSettings = {};
  let hasAny = false;

  if (settings.scale !== undefined) {
    out.scale = settings.scale;
    hasAny = true;
  }
  if (settings.showDependencies !== undefined) {
    out.showDependencies = settings.showDependencies;
    hasAny = true;
  }
  if (settings.showWeekends !== undefined) {
    out.showWeekends = settings.showWeekends;
    hasAny = true;
  }
  if (settings.showToday !== undefined) {
    out.showToday = settings.showToday;
    hasAny = true;
  }
  if (settings.showCriticalPath !== undefined) {
    out.showCriticalPath = settings.showCriticalPath;
    hasAny = true;
  }
  if (settings.labelMode !== undefined) {
    out.labelMode = settings.labelMode;
    hasAny = true;
  }
  if (settings.columnWidths !== undefined) {
    out.columnWidths = {
      date: settings.columnWidths.date,
      dur: settings.columnWidths.dur,
      budget: settings.columnWidths.budget,
      pct: settings.columnWidths.pct,
    };
    hasAny = true;
  }
  if (settings.fontScale !== undefined) {
    out.fontScale = settings.fontScale;
    hasAny = true;
  }
  if (settings.zoom !== undefined) {
    out.zoom = settings.zoom;
    hasAny = true;
  }

  return hasAny ? out : undefined;
}

/**
 * Build a versioned, defensive copy of a project export payload ready for serialization.
 */
export function buildProjectExportPayload(
  data: GanttData,
  settings?: ProjectSettings,
): ProjectExportV1 {
  const tasks = data.tasks.map(cloneTask);
  const order = normalizeOrder(data.order, tasks);
  const normalizedSettings = settings ? cloneSettings(settings) : undefined;

  return {
    version: PROJECT_JSON_VERSION,
    project: cloneProject(data.project),
    tasks,
    order,
    ...(normalizedSettings !== undefined ? { settings: normalizedSettings } : {}),
  };
}

/**
 * Serialize a libreGantt project (and optional view settings) to versioned,
 * pretty-printed JSON.
 */
export function exportProjectJson(
  data: GanttData,
  settings?: ProjectSettings,
): string {
  return JSON.stringify(buildProjectExportPayload(data, settings), null, 2) + "\n";
}

function fail(code: JsonValidationErrorCode, error: string): ParseProjectJsonResult {
  return { ok: false, code, error };
}

function validateSettings(
  raw: unknown,
): { ok: true; settings: ProjectSettings | undefined } | { ok: false; error: string } {
  if (!isPlainObject(raw)) {
    return { ok: false, error: '"settings" must be an object' };
  }

  const out: ProjectSettings = {};
  let hasAny = false;

  if (hasOwn(raw, "scale") && raw.scale !== undefined) {
    if (typeof raw.scale !== "string" || !VALID_SCALES.has(raw.scale as TimeScale)) {
      return {
        ok: false,
        error: `settings.scale: expected "day", "week", or "month", got ${JSON.stringify(raw.scale)}`,
      };
    }
    out.scale = raw.scale as TimeScale;
    hasAny = true;
  }

  const boolKeys = [
    "showDependencies",
    "showWeekends",
    "showToday",
    "showCriticalPath",
  ] as const;
  for (const key of boolKeys) {
    if (hasOwn(raw, key) && raw[key] !== undefined) {
      if (typeof raw[key] !== "boolean") {
        return {
          ok: false,
          error: `settings.${key}: expected boolean, got ${typeof raw[key]}`,
        };
      }
      out[key] = raw[key];
      hasAny = true;
    }
  }

  if (hasOwn(raw, "labelMode") && raw.labelMode !== undefined) {
    if (
      typeof raw.labelMode !== "string" ||
      !VALID_LABEL_MODES.has(raw.labelMode as LabelMode)
    ) {
      return {
        ok: false,
        error: `settings.labelMode: expected "in", "out", or "off", got ${JSON.stringify(raw.labelMode)}`,
      };
    }
    out.labelMode = raw.labelMode as LabelMode;
    hasAny = true;
  }

  if (hasOwn(raw, "columnWidths") && raw.columnWidths !== undefined) {
    if (!isPlainObject(raw.columnWidths)) {
      return { ok: false, error: "settings.columnWidths must be an object" };
    }
    const cw: Record<string, number> = {};
    for (const key of COLUMN_WIDTH_KEYS) {
      if (!hasOwn(raw.columnWidths, key) || raw.columnWidths[key] === undefined) {
        return {
          ok: false,
          error: `settings.columnWidths.${key}: missing required number`,
        };
      }
      const val = raw.columnWidths[key];
      if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) {
        return {
          ok: false,
          error: `settings.columnWidths.${key}: expected a positive finite number, got ${JSON.stringify(val)}`,
        };
      }
      cw[key] = val;
    }
    out.columnWidths = {
      date: cw.date,
      dur: cw.dur,
      budget: cw.budget,
      pct: cw.pct,
    };
    hasAny = true;
  }

  if (hasOwn(raw, "fontScale") && raw.fontScale !== undefined) {
    if (
      typeof raw.fontScale !== "number" ||
      !Number.isFinite(raw.fontScale) ||
      raw.fontScale < MIN_FONT_SCALE ||
      raw.fontScale > MAX_FONT_SCALE
    ) {
      return {
        ok: false,
        error: `settings.fontScale: expected a number between ${MIN_FONT_SCALE} and ${MAX_FONT_SCALE}, got ${JSON.stringify(raw.fontScale)}`,
      };
    }
    out.fontScale = raw.fontScale;
    hasAny = true;
  }

  if (hasOwn(raw, "zoom") && raw.zoom !== undefined) {
    if (
      typeof raw.zoom !== "number" ||
      !Number.isFinite(raw.zoom) ||
      raw.zoom < MIN_ZOOM ||
      raw.zoom > MAX_ZOOM
    ) {
      return {
        ok: false,
        error: `settings.zoom: expected a number between ${MIN_ZOOM} and ${MAX_ZOOM}, got ${JSON.stringify(raw.zoom)}`,
      };
    }
    out.zoom = raw.zoom;
    hasAny = true;
  }

  return { ok: true, settings: hasAny ? out : undefined };
}

/**
 * Parse and strictly validate a libreGantt JSON project string.
 *
 * Accepts `version: 1` payloads produced by `exportProjectJson`, as well as
 * legacy unversioned `{ project, tasks, order? }` exports (returned as `version: 0`).
 * Rejects malformed JSON, unsupported versions, wrong shapes, missing required fields,
 * duplicate IDs, invalid dates/progress/budgets, circular parent hierarchies,
 * invalid dependencies, invalid order arrays, and invalid settings.
 */
export function parseProjectJson(jsonText: string): ParseProjectJsonResult {
  if (typeof jsonText !== "string") {
    return fail("invalid_shape", "JSON input must be a string");
  }

  const stripped = jsonText.startsWith("\uFEFF") ? jsonText.slice(1) : jsonText;
  if (stripped.trim().length === 0) {
    return fail("empty_input", "JSON input is empty");
  }

  let raw: unknown;
  try {
    raw = JSON.parse(stripped);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return fail("invalid_syntax", `Invalid JSON syntax: ${detail}`);
  }

  if (!isPlainObject(raw)) {
    return fail(
      "invalid_shape",
      `Expected root JSON value to be an object, got ${Array.isArray(raw) ? "array" : raw === null ? "null" : typeof raw}`,
    );
  }

  // Schema version check (omitted version is treated as legacy v0 export).
  let version = 0;
  if (hasOwn(raw, "version") && raw.version !== undefined) {
    if (
      typeof raw.version !== "number" ||
      !Number.isInteger(raw.version) ||
      raw.version !== PROJECT_JSON_VERSION
    ) {
      return fail(
        "unsupported_version",
        `Unsupported format version ${JSON.stringify(raw.version)} (supported: ${PROJECT_JSON_VERSION})`,
      );
    }
    version = raw.version;
  }

  // Project metadata validation.
  if (!hasOwn(raw, "project") || raw.project === undefined) {
    return fail("missing_field", 'Missing required field "project"');
  }
  if (!isPlainObject(raw.project)) {
    return fail("invalid_shape", '"project" must be an object');
  }
  const proj = raw.project;

  if (!hasOwn(proj, "name") || proj.name === undefined) {
    return fail("missing_field", 'Missing required field "project.name"');
  }
  if (typeof proj.name !== "string") {
    return fail("invalid_field", '"project.name" must be a string');
  }

  if (!hasOwn(proj, "startDate") || proj.startDate === undefined) {
    return fail("missing_field", 'Missing required field "project.startDate"');
  }
  if (typeof proj.startDate !== "string" || !isValidISODate(proj.startDate)) {
    return fail(
      "invalid_date",
      `Invalid "project.startDate" value ${JSON.stringify(proj.startDate)} (expected valid YYYY-MM-DD)`,
    );
  }

  if (hasOwn(proj, "description") && proj.description !== undefined) {
    if (typeof proj.description !== "string") {
      return fail("invalid_field", '"project.description" must be a string');
    }
  }

  const project: Project = {
    name: proj.name,
    ...(typeof proj.description === "string" ? { description: proj.description } : {}),
    startDate: proj.startDate,
  };

  // Tasks validation (first pass: shape, types, duplicates, date ranges).
  if (!hasOwn(raw, "tasks") || raw.tasks === undefined) {
    return fail("missing_field", 'Missing required field "tasks"');
  }
  if (!Array.isArray(raw.tasks)) {
    return fail("invalid_shape", '"tasks" must be an array');
  }

  const tasks: Task[] = [];
  const taskIds = new Set<TaskId>();

  for (let i = 0; i < raw.tasks.length; i++) {
    const item = raw.tasks[i];
    if (!isPlainObject(item)) {
      return fail("invalid_shape", `tasks[${i}] must be an object`);
    }

    if (!hasOwn(item, "id") || item.id === undefined) {
      return fail("missing_field", `tasks[${i}]: missing required field "id"`);
    }
    if (typeof item.id !== "string" || item.id.trim().length === 0) {
      return fail(
        "invalid_field",
        `tasks[${i}]: "id" must be a non-empty string`,
      );
    }
    const id = item.id;
    if (taskIds.has(id)) {
      return fail("duplicate_id", `tasks[${i}]: duplicate task id "${id}"`);
    }
    taskIds.add(id);

    if (!hasOwn(item, "name") || item.name === undefined) {
      return fail(
        "missing_field",
        `tasks[${i}] ("${id}"): missing required field "name"`,
      );
    }
    if (typeof item.name !== "string") {
      return fail(
        "invalid_field",
        `tasks[${i}] ("${id}"): "name" must be a string`,
      );
    }

    if (!hasOwn(item, "start") || item.start === undefined) {
      return fail(
        "missing_field",
        `tasks[${i}] ("${id}"): missing required field "start"`,
      );
    }
    if (typeof item.start !== "string" || !isValidISODate(item.start)) {
      return fail(
        "invalid_date",
        `tasks[${i}] ("${id}"): invalid start date ${JSON.stringify(item.start)} (expected valid YYYY-MM-DD)`,
      );
    }

    if (!hasOwn(item, "end") || item.end === undefined) {
      return fail(
        "missing_field",
        `tasks[${i}] ("${id}"): missing required field "end"`,
      );
    }
    if (typeof item.end !== "string" || !isValidISODate(item.end)) {
      return fail(
        "invalid_date",
        `tasks[${i}] ("${id}"): invalid end date ${JSON.stringify(item.end)} (expected valid YYYY-MM-DD)`,
      );
    }

    if (item.start > item.end) {
      return fail(
        "invalid_date",
        `tasks[${i}] ("${id}"): start date (${item.start}) is after end date (${item.end})`,
      );
    }

    if (!hasOwn(item, "progress") || item.progress === undefined) {
      return fail(
        "missing_field",
        `tasks[${i}] ("${id}"): missing required field "progress"`,
      );
    }
    if (
      typeof item.progress !== "number" ||
      !Number.isFinite(item.progress) ||
      item.progress < 0 ||
      item.progress > 100
    ) {
      return fail(
        "invalid_progress",
        `tasks[${i}] ("${id}"): invalid progress ${JSON.stringify(item.progress)} (expected 0-100)`,
      );
    }

    if (!hasOwn(item, "parentId") || item.parentId === undefined) {
      return fail(
        "missing_field",
        `tasks[${i}] ("${id}"): missing required field "parentId"`,
      );
    }
    if (
      item.parentId !== null &&
      (typeof item.parentId !== "string" || item.parentId.trim().length === 0)
    ) {
      return fail(
        "invalid_parent",
        `tasks[${i}] ("${id}"): "parentId" must be null or a non-empty string`,
      );
    }

    if (!hasOwn(item, "dependencies") || item.dependencies === undefined) {
      return fail(
        "missing_field",
        `tasks[${i}] ("${id}"): missing required field "dependencies"`,
      );
    }
    if (!Array.isArray(item.dependencies)) {
      return fail(
        "invalid_dependency",
        `tasks[${i}] ("${id}"): "dependencies" must be an array of task IDs`,
      );
    }
    const depSet = new Set<TaskId>();
    for (let d = 0; d < item.dependencies.length; d++) {
      const dep = item.dependencies[d];
      if (typeof dep !== "string" || dep.trim().length === 0) {
        return fail(
          "invalid_dependency",
          `tasks[${i}] ("${id}"): dependencies[${d}] must be a non-empty string`,
        );
      }
      depSet.add(dep);
    }

    if (hasOwn(item, "color") && item.color !== undefined && typeof item.color !== "string") {
      return fail(
        "invalid_field",
        `tasks[${i}] ("${id}"): "color" must be a string`,
      );
    }

    if (
      hasOwn(item, "collapsed") &&
      item.collapsed !== undefined &&
      typeof item.collapsed !== "boolean"
    ) {
      return fail(
        "invalid_field",
        `tasks[${i}] ("${id}"): "collapsed" must be a boolean`,
      );
    }

    if (hasOwn(item, "notes") && item.notes !== undefined && typeof item.notes !== "string") {
      return fail(
        "invalid_field",
        `tasks[${i}] ("${id}"): "notes" must be a string`,
      );
    }

    if (hasOwn(item, "budget") && item.budget !== undefined) {
      if (
        typeof item.budget !== "number" ||
        !Number.isFinite(item.budget) ||
        item.budget < 0
      ) {
        return fail(
          "invalid_budget",
          `tasks[${i}] ("${id}"): invalid budget ${JSON.stringify(item.budget)} (expected non-negative number)`,
        );
      }
    }

    if (
      hasOwn(item, "hideLabel") &&
      item.hideLabel !== undefined &&
      typeof item.hideLabel !== "boolean"
    ) {
      return fail(
        "invalid_field",
        `tasks[${i}] ("${id}"): "hideLabel" must be a boolean`,
      );
    }

    tasks.push({
      id,
      name: item.name,
      start: item.start,
      end: item.end,
      progress: item.progress,
      parentId: item.parentId,
      dependencies: Array.from(depSet),
      ...(typeof item.color === "string" ? { color: item.color } : {}),
      ...(typeof item.collapsed === "boolean" ? { collapsed: item.collapsed } : {}),
      ...(typeof item.notes === "string" ? { notes: item.notes } : {}),
      ...(typeof item.budget === "number" ? { budget: item.budget } : {}),
      ...(typeof item.hideLabel === "boolean" ? { hideLabel: item.hideLabel } : {}),
    });
  }

  // Relational validation (second pass: parent references, parent cycles, dependencies).
  const byId = new Map<TaskId, Task>(tasks.map((t) => [t.id, t]));
  for (const task of tasks) {
    if (task.parentId !== null) {
      if (task.parentId === task.id) {
        return fail("invalid_parent", `Task "${task.id}" cannot be its own parent`);
      }
      if (!taskIds.has(task.parentId)) {
        return fail(
          "invalid_parent",
          `Task "${task.id}" references unknown parentId "${task.parentId}"`,
        );
      }
    }

    for (const dep of task.dependencies) {
      if (dep === task.id) {
        return fail(
          "invalid_dependency",
          `Task "${task.id}" cannot depend on itself`,
        );
      }
      if (!taskIds.has(dep)) {
        return fail(
          "invalid_dependency",
          `Task "${task.id}" references unknown dependency "${dep}"`,
        );
      }
    }
  }

  // Guard against circular parentId chains that would cause infinite loops in tree walks.
  for (const task of tasks) {
    const visited = new Set<TaskId>([task.id]);
    let curParent = task.parentId;
    while (curParent !== null) {
      if (visited.has(curParent)) {
        return fail(
          "invalid_parent",
          `Circular parent hierarchy involving task "${task.id}"`,
        );
      }
      visited.add(curParent);
      curParent = byId.get(curParent)?.parentId ?? null;
    }
  }

  // Order validation.
  let order: TaskId[];
  if (hasOwn(raw, "order") && raw.order !== undefined) {
    if (!Array.isArray(raw.order)) {
      return fail("invalid_order", '"order" must be an array of task IDs');
    }
    const seen = new Set<TaskId>();
    for (let i = 0; i < raw.order.length; i++) {
      const id = raw.order[i];
      if (typeof id !== "string" || id.trim().length === 0) {
        return fail("invalid_order", `order[${i}] must be a non-empty string`);
      }
      if (seen.has(id)) {
        return fail("invalid_order", `Duplicate task id "${id}" in "order"`);
      }
      if (!taskIds.has(id)) {
        return fail("invalid_order", `"order" references unknown task id "${id}"`);
      }
      seen.add(id);
    }
    order = normalizeOrder(raw.order as TaskId[], tasks);
  } else {
    order = tasks.map((t) => t.id);
  }

  // Optional settings validation.
  let settings: ProjectSettings | undefined;
  if (hasOwn(raw, "settings") && raw.settings !== undefined) {
    const settingsRes = validateSettings(raw.settings);
    if (!settingsRes.ok) {
      return fail("invalid_settings", settingsRes.error);
    }
    settings = settingsRes.settings;
  }

  return {
    ok: true,
    version,
    data: {
      project,
      tasks,
      order,
    },
    ...(settings !== undefined ? { settings } : {}),
  };
}
