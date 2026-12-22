import { describe, expect, it } from "vitest";
import {
  buildProjectExportPayload,
  exportProjectJson,
  parseProjectJson,
  PROJECT_JSON_VERSION,
  type ProjectSettings,
} from "../json-io";
import { createSampleData } from "../sample-data";
import type { GanttData } from "../types";

function makeFullProject(): GanttData {
  return {
    project: {
      name: "Roadmap Q1 — 2026",
      description: "Full-fidelity export test with nested groups and milestones.",
      startDate: "2026-01-05",
    },
    tasks: [
      {
        id: "grp-1",
        name: "Discovery",
        start: "2026-01-05",
        end: "2026-01-16",
        progress: 65,
        parentId: null,
        dependencies: [],
        color: "#1E3A5F",
        collapsed: true,
        notes: "Group notes",
        budget: 0,
        hideLabel: false,
      },
      {
        id: "t-1",
        name: "Interviews",
        start: "2026-01-05",
        end: "2026-01-09",
        progress: 100,
        parentId: "grp-1",
        dependencies: [],
        color: "#4F6F52",
        collapsed: false,
        notes: "Line 1\nLine 2\twith \"quotes\"",
        budget: 1500.5,
        hideLabel: true,
      },
      {
        id: "t-2",
        name: "Spec & Architecture",
        start: "2026-01-10",
        end: "2026-01-16",
        progress: 35,
        parentId: "grp-1",
        dependencies: ["t-1"],
        color: "#C2410C",
        budget: 2400,
      },
      {
        id: "ms-1",
        name: "Go/No-Go Gate",
        start: "2026-01-17",
        end: "2026-01-17",
        progress: 0,
        parentId: null,
        dependencies: ["t-2", "grp-1"],
        color: "#7C3AED",
      },
    ],
    order: ["ms-1", "grp-1", "t-1", "t-2"],
  };
}

function makeFullSettings(): ProjectSettings {
  return {
    scale: "week",
    showDependencies: false,
    showWeekends: false,
    showToday: true,
    showCriticalPath: true,
    labelMode: "out",
    columnWidths: {
      date: 48,
      dur: 38,
      budget: 120,
      pct: 44,
    },
    fontScale: 1.2,
    zoom: 0.75,
  };
}

describe("exportProjectJson & parseProjectJson", () => {
  it("round-trips full project data and all settings with version 1", () => {
    const project = makeFullProject();
    const settings = makeFullSettings();

    const json = exportProjectJson(project, settings);
    expect(json.endsWith("\n")).toBe(true);

    const parsedRaw = JSON.parse(json) as Record<string, unknown>;
    expect(parsedRaw.version).toBe(PROJECT_JSON_VERSION);

    const res = parseProjectJson(json);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.version).toBe(1);
    expect(res.data).toEqual(project);
    expect(res.settings).toEqual(settings);
  });

  it("defensively clones project, dependencies, order, and settings", () => {
    const project = makeFullProject();
    const settings = makeFullSettings();

    const payload = buildProjectExportPayload(project, settings);
    payload.project.name = "Mutated";
    payload.tasks[1].dependencies.push("ms-1");
    payload.order.reverse();
    if (payload.settings?.columnWidths) {
      payload.settings.columnWidths.date = 999;
    }

    expect(project.project.name).toBe("Roadmap Q1 — 2026");
    expect(project.tasks[1].dependencies).toEqual([]);
    expect(project.order).toEqual(["ms-1", "grp-1", "t-1", "t-2"]);
    expect(settings.columnWidths?.date).toBe(48);
  });

  it("round-trips createSampleData() cleanly", () => {
    const sample = createSampleData();
    const res = parseProjectJson(exportProjectJson(sample));
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.version).toBe(1);
    expect(res.data).toEqual(sample);
    expect(res.settings).toBeUndefined();
  });

  it("round-trips an empty project (with and without settings)", () => {
    const empty: GanttData = {
      project: { name: "", description: "", startDate: "2026-06-01" },
      tasks: [],
      order: [],
    };
    const res = parseProjectJson(exportProjectJson(empty));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data).toEqual(empty);
    expect(res.settings).toBeUndefined();

    const settings: ProjectSettings = { zoom: 1.5, showCriticalPath: true };
    const resWithSettings = parseProjectJson(exportProjectJson(empty, settings));
    expect(resWithSettings.ok).toBe(true);
    if (!resWithSettings.ok) return;
    expect(resWithSettings.data).toEqual(empty);
    expect(resWithSettings.settings).toEqual(settings);
  });

  it("preserves Unicode text (Spanish accents, emoji, CJK, combining marks, RTL)", () => {
    const unicodeProject: GanttData = {
      project: {
        name: "Lanzamiento 日本語 🚀 مشروع",
        description: "Diseño, validación y café ☕ — e\u0301",
        startDate: "2024-02-29",
      },
      tasks: [
        {
          id: "tarea-ñ-🎯",
          name: "Revisión de diseño 美術",
          start: "2024-02-29",
          end: "2024-02-29",
          progress: 100,
          parentId: null,
          dependencies: [],
          notes: "Notas con acentos: áéíóú ü ñ — مرحبا 🎉",
        },
      ],
      order: ["tarea-ñ-🎯"],
    };

    const jsonWithBom = "\uFEFF" + exportProjectJson(unicodeProject);
    const res = parseProjectJson(jsonWithBom);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.data).toEqual(unicodeProject);
  });

  it("accepts legacy unversioned exports and defaults omitted order", () => {
    const legacy = JSON.stringify({
      project: { name: "Legacy", startDate: "2026-03-01" },
      tasks: [
        {
          id: "a",
          name: "Alpha",
          start: "2026-03-01",
          end: "2026-03-03",
          progress: 25,
          parentId: null,
          dependencies: [],
        },
        {
          id: "b",
          name: "Beta",
          start: "2026-03-04",
          end: "2026-03-06",
          progress: 0,
          parentId: null,
          dependencies: ["a", "a"],
        },
      ],
    });

    const res = parseProjectJson(legacy);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.version).toBe(0);
    expect(res.data.order).toEqual(["a", "b"]);
    expect(res.data.tasks[1].dependencies).toEqual(["a"]);
  });

  it("normalizes order on export and appends omitted task IDs on import", () => {
    const data: GanttData = {
      project: { name: "Order Test", startDate: "2026-02-01" },
      tasks: [
        {
          id: "t1",
          name: "One",
          start: "2026-02-01",
          end: "2026-02-02",
          progress: 0,
          parentId: null,
          dependencies: [],
        },
        {
          id: "t2",
          name: "Two",
          start: "2026-02-03",
          end: "2026-02-04",
          progress: 0,
          parentId: null,
          dependencies: [],
        },
      ],
      order: ["ghost", "t2", "t2"],
    };

    const exported = buildProjectExportPayload(data);
    expect(exported.order).toEqual(["t2", "t1"]);

    const partialOrderJson = JSON.stringify({
      version: 1,
      project: data.project,
      tasks: data.tasks,
      order: ["t2"],
    });
    const res = parseProjectJson(partialOrderJson);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.order).toEqual(["t2", "t1"]);
  });

  it("omits empty settings object and strips unknown extra fields", () => {
    const json = JSON.stringify({
      version: 1,
      extraRoot: "ignored",
      project: {
        name: "Clean",
        startDate: "2026-05-01",
        extraProj: 123,
      },
      tasks: [
        {
          id: "t1",
          name: "Task",
          start: "2026-05-01",
          end: "2026-05-02",
          progress: 50,
          parentId: null,
          dependencies: [],
          extraTask: true,
        },
      ],
      order: ["t1"],
      settings: { unknownSetting: "x" },
    });

    const res = parseProjectJson(json);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.settings).toBeUndefined();
    expect(res.data).toEqual({
      project: { name: "Clean", startDate: "2026-05-01" },
      tasks: [
        {
          id: "t1",
          name: "Task",
          start: "2026-05-01",
          end: "2026-05-02",
          progress: 50,
          parentId: null,
          dependencies: [],
        },
      ],
      order: ["t1"],
    });
    expect(buildProjectExportPayload(res.data, {}).settings).toBeUndefined();
  });

  describe("validation errors", () => {
    const validTask = {
      id: "t1",
      name: "One",
      start: "2026-04-01",
      end: "2026-04-05",
      progress: 50,
      parentId: null,
      dependencies: [] as string[],
    };
    const validProject = { name: "Demo", startDate: "2026-04-01" };

    const expectError = (
      input: string,
      code: string,
      messagePart?: string,
    ) => {
      const res = parseProjectJson(input);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe(code);
        if (messagePart) {
          expect(res.error.toLowerCase()).toContain(messagePart.toLowerCase());
        }
      }
    };

    it("rejects non-string, empty, and malformed JSON", () => {
      expectError(null as unknown as string, "invalid_shape", "string");
      expectError("", "empty_input", "empty");
      expectError("\uFEFF   \n\t ", "empty_input", "empty");
      expectError("{not valid json", "invalid_syntax", "invalid json syntax");
      expectError("[]", "invalid_shape", "array");
      expectError("null", "invalid_shape", "null");
      expectError('"hello"', "invalid_shape", "string");
    });

    it("rejects unsupported schema versions", () => {
      const base = { project: validProject, tasks: [] };
      expectError(JSON.stringify({ ...base, version: 2 }), "unsupported_version", "2");
      expectError(JSON.stringify({ ...base, version: 0 }), "unsupported_version", "0");
      expectError(JSON.stringify({ ...base, version: 1.5 }), "unsupported_version", "1.5");
      expectError(JSON.stringify({ ...base, version: "1" }), "unsupported_version", '"1"');
      expectError(JSON.stringify({ ...base, version: null }), "unsupported_version", "null");
    });

    it("rejects missing or invalid project fields", () => {
      expectError(JSON.stringify({ version: 1, tasks: [] }), "missing_field", "project");
      expectError(JSON.stringify({ version: 1, project: null, tasks: [] }), "invalid_shape", "project");
      expectError(
        JSON.stringify({ version: 1, project: { startDate: "2026-04-01" }, tasks: [] }),
        "missing_field",
        "project.name",
      );
      expectError(
        JSON.stringify({ version: 1, project: { name: 42, startDate: "2026-04-01" }, tasks: [] }),
        "invalid_field",
        "project.name",
      );
      expectError(
        JSON.stringify({ version: 1, project: { name: "Demo" }, tasks: [] }),
        "missing_field",
        "project.startDate",
      );
      expectError(
        JSON.stringify({ version: 1, project: { name: "Demo", startDate: "2026-02-30" }, tasks: [] }),
        "invalid_date",
        "project.startDate",
      );
      expectError(
        JSON.stringify({
          version: 1,
          project: { ...validProject, description: 123 },
          tasks: [],
        }),
        "invalid_field",
        "project.description",
      );
    });

    it("rejects missing/invalid tasks array and non-object entries", () => {
      expectError(JSON.stringify({ version: 1, project: validProject }), "missing_field", "tasks");
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: {} }),
        "invalid_shape",
        "tasks",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [null] }),
        "invalid_shape",
        "tasks[0]",
      );
    });

    it("rejects missing or duplicate task IDs and invalid names", () => {
      const { id: _id, ...noId } = validTask;
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [noId] }),
        "missing_field",
        "id",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, id: "   " }] }),
        "invalid_field",
        "non-empty",
      );
      expectError(
        JSON.stringify({
          version: 1,
          project: validProject,
          tasks: [validTask, { ...validTask, name: "Duplicate" }],
        }),
        "duplicate_id",
        'duplicate task id "t1"',
      );
      const { name: _name, ...noName } = validTask;
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [noName] }),
        "missing_field",
        "name",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, name: 99 }] }),
        "invalid_field",
        "name",
      );
    });

    it("rejects invalid dates, non-existent calendar dates, and inverted ranges", () => {
      const { start: _s, ...noStart } = validTask;
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [noStart] }),
        "missing_field",
        "start",
      );
      const { end: _e, ...noEnd } = validTask;
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [noEnd] }),
        "missing_field",
        "end",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, start: "04/01/2026" }] }),
        "invalid_date",
        "start date",
      );
      expectError(
        JSON.stringify({
          version: 1,
          project: validProject,
          tasks: [{ ...validTask, start: "2025-02-28", end: "2025-02-29" }],
        }),
        "invalid_date",
        "end date",
      );
      expectError(
        JSON.stringify({
          version: 1,
          project: validProject,
          tasks: [{ ...validTask, start: "2026-04-10", end: "2026-04-05" }],
        }),
        "invalid_date",
        "after end date",
      );
    });

    it("rejects invalid progress and optional task fields", () => {
      const { progress: _p, ...noProgress } = validTask;
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [noProgress] }),
        "missing_field",
        "progress",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, progress: -1 }] }),
        "invalid_progress",
        "-1",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, progress: 101 }] }),
        "invalid_progress",
        "101",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, progress: "50" }] }),
        "invalid_progress",
        "50",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, color: 123 }] }),
        "invalid_field",
        "color",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, collapsed: "yes" }] }),
        "invalid_field",
        "collapsed",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, notes: [] }] }),
        "invalid_field",
        "notes",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, budget: -10 }] }),
        "invalid_budget",
        "-10",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, budget: "100" }] }),
        "invalid_budget",
        "100",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, hideLabel: 1 }] }),
        "invalid_field",
        "hideLabel",
      );
    });

    it("rejects invalid parentId references and circular parent hierarchies", () => {
      const { parentId: _pid, ...noParent } = validTask;
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [noParent] }),
        "missing_field",
        "parentId",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, parentId: "" }] }),
        "invalid_parent",
        "parentId",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, parentId: "t1" }] }),
        "invalid_parent",
        "cannot be its own parent",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, parentId: "missing" }] }),
        "invalid_parent",
        'unknown parentId "missing"',
      );
      expectError(
        JSON.stringify({
          version: 1,
          project: validProject,
          tasks: [
            { ...validTask, id: "a", parentId: "c" },
            { ...validTask, id: "b", parentId: "a" },
            { ...validTask, id: "c", parentId: "b" },
          ],
        }),
        "invalid_parent",
        "circular parent hierarchy",
      );
    });

    it("rejects missing or invalid dependencies", () => {
      const { dependencies: _d, ...noDeps } = validTask;
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [noDeps] }),
        "missing_field",
        "dependencies",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, dependencies: "t2" }] }),
        "invalid_dependency",
        "array",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, dependencies: [""] }] }),
        "invalid_dependency",
        "non-empty",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, dependencies: ["t1"] }] }),
        "invalid_dependency",
        "cannot depend on itself",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [{ ...validTask, dependencies: ["ghost"] }] }),
        "invalid_dependency",
        'unknown dependency "ghost"',
      );
    });

    it("rejects invalid order arrays", () => {
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [validTask], order: "t1" }),
        "invalid_order",
        "array",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [validTask], order: [123] }),
        "invalid_order",
        "non-empty",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [validTask], order: ["t1", "t1"] }),
        "invalid_order",
        "duplicate",
      );
      expectError(
        JSON.stringify({ version: 1, project: validProject, tasks: [validTask], order: ["t1", "ghost"] }),
        "invalid_order",
        "unknown",
      );
    });

    it("rejects invalid settings objects and fields", () => {
      const base = { version: 1, project: validProject, tasks: [] };
      expectError(JSON.stringify({ ...base, settings: [] }), "invalid_settings", "object");
      expectError(
        JSON.stringify({ ...base, settings: { scale: "year" } }),
        "invalid_settings",
        "scale",
      );
      expectError(
        JSON.stringify({ ...base, settings: { showWeekends: "false" } }),
        "invalid_settings",
        "showWeekends",
      );
      expectError(
        JSON.stringify({ ...base, settings: { labelMode: "hover" } }),
        "invalid_settings",
        "labelMode",
      );
      expectError(
        JSON.stringify({ ...base, settings: { columnWidths: "wide" } }),
        "invalid_settings",
        "columnWidths",
      );
      expectError(
        JSON.stringify({ ...base, settings: { columnWidths: { date: 42, dur: 32, budget: 96 } } }),
        "invalid_settings",
        "pct",
      );
      expectError(
        JSON.stringify({
          ...base,
          settings: { columnWidths: { date: 0, dur: 32, budget: 96, pct: 36 } },
        }),
        "invalid_settings",
        "date",
      );
      expectError(
        JSON.stringify({ ...base, settings: { fontScale: 2 } }),
        "invalid_settings",
        "fontScale",
      );
      expectError(
        JSON.stringify({ ...base, settings: { fontScale: 0.5 } }),
        "invalid_settings",
        "fontScale",
      );
      expectError(
        JSON.stringify({ ...base, settings: { zoom: 0.1 } }),
        "invalid_settings",
        "zoom",
      );
      expectError(
        JSON.stringify({ ...base, settings: { zoom: 3 } }),
        "invalid_settings",
        "zoom",
      );
    });
  });
});
