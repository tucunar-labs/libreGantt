import { shiftISO, todayISO } from "./date-utils";
import type { GanttData, Task, TaskId } from "./types";

export type ParseMermaidResult =
  | { ok: true; data: GanttData }
  | { ok: false; error: string };

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DURATION_RE = /^(\d+)([dw])$/i;
const AFTER_RE = /^after\s+(.+)$/i;
const KNOWN_TAGS = new Set(["done", "active", "crit", "milestone", "vert"]);
const IGNORED_DIRECTIVES = new Set([
  "axisformat",
  "tickinterval",
  "todaymarker",
  "excludes",
  "includes",
  "weekday",
  "weekend",
  "compact",
  "click",
  "acctitle",
  "accdescr",
]);

interface RawTask {
  lineNumber: number;
  id: TaskId;
  idExplicit: boolean;
  name: string;
  sectionKey: string | null;
  tags: Set<string>;
  startSpec:
    | { kind: "date"; value: string }
    | { kind: "after"; depIds: TaskId[] }
    | { kind: "implicit" };
  endSpec:
    | { kind: "date"; value: string }
    | { kind: "duration"; days: number; isZero: boolean };
}

interface SectionInfo {
  key: string;
  name: string;
  id: TaskId;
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

function parseDuration(token: string): { days: number; isZero: boolean } | null {
  const m = DURATION_RE.exec(token);
  if (!m) return null;
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  if (!Number.isSafeInteger(n)) return null;
  if (n === 0) return { days: 0, isZero: true };
  return { days: unit === "w" ? n * 7 : n, isZero: false };
}

function parseStartSpec(
  token: string,
): RawTask["startSpec"] | null {
  if (ISO_DATE_RE.test(token)) {
    return { kind: "date", value: token };
  }
  const afterMatch = AFTER_RE.exec(token);
  if (afterMatch) {
    const depIds = afterMatch[1]
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (depIds.length > 0) {
      return { kind: "after", depIds };
    }
  }
  return null;
}

function parseEndSpec(token: string): RawTask["endSpec"] | null {
  const dur = parseDuration(token);
  if (dur) return { kind: "duration", ...dur };
  if (ISO_DATE_RE.test(token)) {
    return { kind: "date", value: token };
  }
  return null;
}

function makeUniqueId(prefix: string, used: Set<TaskId>): TaskId {
  let i = 1;
  while (used.has(`${prefix}_${i}`)) {
    i++;
  }
  const id = `${prefix}_${i}`;
  used.add(id);
  return id;
}

/**
 * Parse a Mermaid Gantt diagram string (including `buildMermaidGantt` output)
 * into validated `GanttData`.
 *
 * Supports:
 * - `gantt` header, `title`, `dateFormat YYYY-MM-DD`, `%%` comments, and common
 *   display directives (`axisFormat`, `excludes`, etc.).
 * - `section <name>` groups mapped to parent tasks with rolled-up dates/progress.
 * - Task lines: `Name :[tags,] [id,] start|after <id> [...], duration|end`
 * - Tags: `done` (100%), `active` (50%), `milestone`, plus `crit` / `vert`.
 * - Inclusive day durations (`Nd`, `Nw`) and `0d` single-day milestones.
 * - Two-pass dependency resolution (including forward references and cycle detection).
 */
export function parseMermaidGantt(
  text: string,
  projectName?: string,
): ParseMermaidResult {
  if (typeof text !== "string") {
    return { ok: false, error: "Mermaid input must be a string" };
  }

  const stripped = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const lines = stripped.split(/\r\n|\r|\n/);

  let sawHeader = false;
  let title: string | null = null;
  let currentSection: SectionInfo | null = null;
  let sectionSeq = 0;

  const sections: SectionInfo[] = [];
  const rawTasks: RawTask[] = [];
  const explicitIds = new Set<TaskId>();
  const usedIds = new Set<TaskId>();

  for (let i = 0; i < lines.length; i++) {
    const lineNumber = i + 1;
    const trimmed = lines[i].trim();

    if (!trimmed || trimmed.startsWith("%%")) {
      continue;
    }

    if (!sawHeader) {
      if (/^gantt$/i.test(trimmed)) {
        sawHeader = true;
        continue;
      }
      return {
        ok: false,
        error: `Line ${lineNumber}: expected "gantt" header, got "${trimmed}"`,
      };
    }

    const firstWordMatch = /^(\S+)(?:\s+(.*))?$/.exec(trimmed);
    const rawKeyword = firstWordMatch ? firstWordMatch[1].toLowerCase() : "";
    const keyword = rawKeyword.replace(/:$/, "");
    const restText = (firstWordMatch?.[2] ?? "").trim();

    const isKeyColon = /^[a-z]+\s*:/i.test(trimmed);

    if (keyword === "title" && !isKeyColon) {
      title = restText || null;
      continue;
    }

    if (keyword === "dateformat" && !isKeyColon) {
      if (restText.toUpperCase() !== "YYYY-MM-DD") {
        return {
          ok: false,
          error: `Line ${lineNumber}: unsupported dateFormat "${restText}" (only YYYY-MM-DD is supported)`,
        };
      }
      continue;
    }

    if (keyword === "section" && !isKeyColon) {
      if (!restText) {
        return {
          ok: false,
          error: `Line ${lineNumber}: section name cannot be empty`,
        };
      }
      sectionSeq++;
      const key = `__section_${sectionSeq}`;
      currentSection = { key, name: restText, id: "" };
      sections.push(currentSection);
      continue;
    }

    if (IGNORED_DIRECTIVES.has(keyword) && (!isKeyColon || keyword === "acctitle" || keyword === "accdescr")) {
      continue;
    }

    // Also allow directives with colons inside e.g. `title Q1: Release` or `accDescr: ...`
    // only if it's clearly a known keyword without task syntax? Wait: `buildMermaidGantt`
    // sanitizes colons in titles/sections to ` -`, so colon reliably indicates a task line.
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) {
      return {
        ok: false,
        error: `Line ${lineNumber}: invalid task line "${trimmed}" (missing ":")`,
      };
    }

    const name = trimmed.slice(0, colonIdx).trim();
    if (!name) {
      return {
        ok: false,
        error: `Line ${lineNumber}: task name cannot be empty`,
      };
    }

    const metaStr = trimmed.slice(colonIdx + 1).trim();
    if (!metaStr) {
      return {
        ok: false,
        error: `Line ${lineNumber} (${name}): missing task schedule after ":"`,
      };
    }

    const tokens = metaStr
      .split(",")
      .map((tok) => tok.trim())
      .filter((tok) => tok.length > 0);

    if (tokens.length === 0) {
      return {
        ok: false,
        error: `Line ${lineNumber} (${name}): missing task schedule after ":"`,
      };
    }

    const tags = new Set<string>();
    let idx = 0;
    while (idx < tokens.length && KNOWN_TAGS.has(tokens[idx].toLowerCase())) {
      tags.add(tokens[idx].toLowerCase());
      idx++;
    }

    const rest = tokens.slice(idx);
    if (rest.length === 0 || rest.length > 3) {
      return {
        ok: false,
        error: `Line ${lineNumber} (${name}): expected [id,] start|after <id>, duration|end`,
      };
    }

    let id: TaskId = "";
    let idExplicit = false;
    let startSpec: RawTask["startSpec"] | null = null;
    let endSpec: RawTask["endSpec"] | null = null;

    if (rest.length === 3) {
      const candidateId = rest[0];
      if (!candidateId || /\s/.test(candidateId)) {
        return {
          ok: false,
          error: `Line ${lineNumber} (${name}): invalid task id "${candidateId}"`,
        };
      }
      id = candidateId;
      idExplicit = true;
      startSpec = parseStartSpec(rest[1]);
      if (!startSpec) {
        return {
          ok: false,
          error: `Line ${lineNumber} (${name}): invalid start "${rest[1]}" (expected YYYY-MM-DD or "after <id>")`,
        };
      }
      endSpec = parseEndSpec(rest[2]);
      if (!endSpec) {
        return {
          ok: false,
          error: `Line ${lineNumber} (${name}): invalid duration or end date "${rest[2]}"`,
        };
      }
    } else if (rest.length === 2) {
      const maybeStart = parseStartSpec(rest[0]);
      if (maybeStart) {
        startSpec = maybeStart;
        endSpec = parseEndSpec(rest[1]);
        if (!endSpec) {
          return {
            ok: false,
            error: `Line ${lineNumber} (${name}): invalid duration or end date "${rest[1]}"`,
          };
        }
      } else {
        // `[id, duration|end]` chained after previous task
        const candidateId = rest[0];
        if (!candidateId || /\s/.test(candidateId)) {
          return {
            ok: false,
            error: `Line ${lineNumber} (${name}): invalid start "${rest[0]}" (expected YYYY-MM-DD or "after <id>")`,
          };
        }
        endSpec = parseEndSpec(rest[1]);
        if (!endSpec) {
          return {
            ok: false,
            error: `Line ${lineNumber} (${name}): invalid duration or end date "${rest[1]}"`,
          };
        }
        id = candidateId;
        idExplicit = true;
        startSpec = { kind: "implicit" };
      }
    } else {
      // 1 token: `[duration|end]` chained after previous task
      endSpec = parseEndSpec(rest[0]);
      if (!endSpec) {
        return {
          ok: false,
          error: `Line ${lineNumber} (${name}): invalid duration or end date "${rest[0]}"`,
        };
      }
      startSpec = { kind: "implicit" };
    }

    if (startSpec.kind === "date" && !isValidISODate(startSpec.value)) {
      return {
        ok: false,
        error: `Line ${lineNumber} (${name}): invalid start date "${startSpec.value}" (expected valid YYYY-MM-DD)`,
      };
    }

    if (endSpec.kind === "date" && !isValidISODate(endSpec.value)) {
      return {
        ok: false,
        error: `Line ${lineNumber} (${name}): invalid end date "${endSpec.value}" (expected valid YYYY-MM-DD)`,
      };
    }

    if (idExplicit) {
      if (explicitIds.has(id)) {
        return {
          ok: false,
          error: `Line ${lineNumber}: duplicate task id "${id}"`,
        };
      }
      explicitIds.add(id);
      usedIds.add(id);
    }

    rawTasks.push({
      lineNumber,
      id,
      idExplicit,
      name,
      sectionKey: currentSection ? currentSection.key : null,
      tags,
      startSpec,
      endSpec,
    });
  }

  if (!sawHeader) {
    return { ok: false, error: "Mermaid diagram is empty" };
  }

  // Assign unique IDs to auto-ID tasks and non-empty sections.
  for (const rt of rawTasks) {
    if (!rt.idExplicit) {
      rt.id = makeUniqueId("task", usedIds);
    }
  }

  const tasksBySection = new Map<string, RawTask[]>();
  for (const rt of rawTasks) {
    if (rt.sectionKey) {
      const list = tasksBySection.get(rt.sectionKey) ?? [];
      list.push(rt);
      tasksBySection.set(rt.sectionKey, list);
    }
  }

  const activeSections = sections.filter(
    (s) => (tasksBySection.get(s.key)?.length ?? 0) > 0,
  );
  const sectionByKey = new Map<string, SectionInfo>();
  for (const s of activeSections) {
    s.id = makeUniqueId("section", usedIds);
    sectionByKey.set(s.key, s);
  }

  // Validate dependency references (including self-dependencies).
  const rawById = new Map<TaskId, RawTask>(rawTasks.map((rt) => [rt.id, rt]));
  for (const rt of rawTasks) {
    if (rt.startSpec.kind === "after") {
      const seen = new Set<TaskId>();
      const deduped: TaskId[] = [];
      for (const dep of rt.startSpec.depIds) {
        if (dep === rt.id) {
          return {
            ok: false,
            error: `Line ${rt.lineNumber} (${rt.name}): task "${rt.id}" cannot depend on itself`,
          };
        }
        if (!rawById.has(dep)) {
          return {
            ok: false,
            error: `Line ${rt.lineNumber} (${rt.name}): unknown dependency "${dep}"`,
          };
        }
        if (!seen.has(dep)) {
          seen.add(dep);
          deduped.push(dep);
        }
      }
      rt.startSpec.depIds = deduped;
    }
  }

  // Resolve implicit predecessor references in file order.
  const implicitPrev = new Map<TaskId, TaskId | null>();
  for (let i = 0; i < rawTasks.length; i++) {
    implicitPrev.set(rawTasks[i].id, i > 0 ? rawTasks[i - 1].id : null);
  }

  // Resolve start/end dates with cycle detection.
  const resolved = new Map<TaskId, { start: string; end: string }>();
  const visiting = new Set<TaskId>();

  const resolveDates = (
    rt: RawTask,
  ): { ok: true; dates: { start: string; end: string } } | { ok: false; error: string } => {
    const cached = resolved.get(rt.id);
    if (cached) return { ok: true, dates: cached };

    if (visiting.has(rt.id)) {
      return {
        ok: false,
        error: `Line ${rt.lineNumber} (${rt.name}): circular dependency involving "${rt.id}"`,
      };
    }

    visiting.add(rt.id);
    let start: string;

    if (rt.startSpec.kind === "date") {
      start = rt.startSpec.value;
    } else if (rt.startSpec.kind === "after") {
      let maxDepEnd: string | null = null;
      for (const depId of rt.startSpec.depIds) {
        const depTask = rawById.get(depId)!;
        const depRes = resolveDates(depTask);
        if (!depRes.ok) {
          visiting.delete(rt.id);
          return depRes;
        }
        if (maxDepEnd === null || depRes.dates.end > maxDepEnd) {
          maxDepEnd = depRes.dates.end;
        }
      }
      start = maxDepEnd !== null ? shiftISO(maxDepEnd, 1) : todayISO();
    } else {
      const prevId = implicitPrev.get(rt.id) ?? null;
      if (prevId) {
        const prevTask = rawById.get(prevId)!;
        const prevRes = resolveDates(prevTask);
        if (!prevRes.ok) {
          visiting.delete(rt.id);
          return prevRes;
        }
        start = shiftISO(prevRes.dates.end, 1);
      } else {
        start = todayISO();
      }
    }

    visiting.delete(rt.id);

    let end: string;
    if (rt.endSpec.kind === "date") {
      end = rt.endSpec.value;
      if (start > end) {
        return {
          ok: false,
          error: `Line ${rt.lineNumber} (${rt.name}): start date (${start}) is after end date (${end})`,
        };
      }
    } else {
      if (rt.endSpec.isZero) {
        end = start;
      } else {
        end = shiftISO(start, rt.endSpec.days - 1);
      }
    }

    const dates = { start, end };
    resolved.set(rt.id, dates);
    return { ok: true, dates };
  };

  for (const rt of rawTasks) {
    const res = resolveDates(rt);
    if (!res.ok) return res;
  }

  // Build final task list with sections inserted immediately before their children.
  const tasks: Task[] = [];
  const emittedSections = new Set<string>();

  const buildLeafTask = (rt: RawTask): Task => {
    const { start, end } = resolved.get(rt.id)!;
    const progress = rt.tags.has("done")
      ? 100
      : rt.tags.has("active")
        ? 50
        : 0;
    const parentId = rt.sectionKey ? sectionByKey.get(rt.sectionKey)?.id ?? null : null;
    const dependencies = rt.startSpec.kind === "after" ? rt.startSpec.depIds : [];

    return {
      id: rt.id,
      name: rt.name,
      start,
      end,
      progress,
      parentId,
      dependencies,
    };
  };

  const leafById = new Map<TaskId, Task>();
  for (const rt of rawTasks) {
    leafById.set(rt.id, buildLeafTask(rt));
  }

  for (const rt of rawTasks) {
    if (rt.sectionKey && !emittedSections.has(rt.sectionKey)) {
      const sec = sectionByKey.get(rt.sectionKey);
      if (sec) {
        emittedSections.add(rt.sectionKey);
        const kids = (tasksBySection.get(rt.sectionKey) ?? []).map(
          (k) => leafById.get(k.id)!,
        );
        const secStart = kids.reduce(
          (m, c) => (c.start < m ? c.start : m),
          kids[0].start,
        );
        const secEnd = kids.reduce(
          (m, c) => (c.end > m ? c.end : m),
          kids[0].end,
        );
        tasks.push({
          id: sec.id,
          name: sec.name,
          start: secStart,
          end: secEnd,
          progress: 0,
          parentId: null,
          dependencies: [],
        });
      }
    }
    tasks.push(leafById.get(rt.id)!);
  }

  const startDate =
    tasks.length > 0
      ? tasks.reduce((min, t) => (t.start < min ? t.start : min), tasks[0].start)
      : todayISO();

  const resolvedProjectName = title || projectName?.trim() || "Imported project";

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
