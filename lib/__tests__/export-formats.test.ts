import { describe, expect, it } from "vitest";
import {
  buildCSV,
  buildMermaidGantt,
  CSV_HEADERS,
  escapeCSVCell,
} from "../export-formats";
import type { GanttData } from "../types";

function makeData(overrides: Partial<GanttData> = {}): GanttData {
  return {
    project: {
      name: "Launch Plan",
      startDate: "2026-01-01",
    },
    tasks: [],
    order: [],
    ...overrides,
  };
}

describe("buildMermaidGantt", () => {
  it("emits standard header and falls back to 'Gantt' when project name is empty", () => {
    const out = buildMermaidGantt(
      makeData({ project: { name: "", startDate: "2026-01-01" } }),
    );
    expect(out).toBe(
      [
        "gantt",
        "    title Gantt",
        "    dateFormat YYYY-MM-DD",
        "    axisFormat %Y-%m-%d",
        "",
      ].join("\n"),
    );
  });

  it("formats task statuses, inclusive durations, milestones, and sanitized labels", () => {
    const data = makeData({
      project: { name: "Q1: Core;\nRelease", startDate: "2026-01-01" },
      tasks: [
        {
          id: "t-done",
          name: "Spec: API;\nv1",
          start: "2026-01-01",
          end: "2026-01-05",
          progress: 100,
          parentId: null,
          dependencies: [],
        },
        {
          id: "t-active",
          name: "Build   core",
          start: "2026-01-06",
          end: "2026-01-08",
          progress: 40,
          parentId: null,
          dependencies: [],
        },
        {
          id: "t-todo",
          name: "   ",
          start: "2026-01-09",
          end: "2026-01-09",
          progress: 0,
          parentId: null,
          dependencies: [],
        },
      ],
      order: ["t-done", "t-active", "t-todo"],
    });

    const out = buildMermaidGantt(data);
    expect(out).toContain("    title Q1 - Core, Release");
    expect(out).toContain("    Spec - API, v1 :done, t_done, 2026-01-01, 5d");
    expect(out).toContain("    Build core :active, t_active, 2026-01-06, 3d");
    expect(out).toContain("    Untitled :milestone, t_todo, 2026-01-09, 0d");
  });

  it("sanitizes and deduplicates Mermaid task IDs", () => {
    const data = makeData({
      tasks: [
        {
          id: "123-a",
          name: "First",
          start: "2026-01-01",
          end: "2026-01-02",
          progress: 0,
          parentId: null,
          dependencies: [],
        },
        {
          id: "123/a",
          name: "Second",
          start: "2026-01-03",
          end: "2026-01-04",
          progress: 0,
          parentId: null,
          dependencies: [],
        },
        {
          id: "---",
          name: "Third",
          start: "2026-01-05",
          end: "2026-01-06",
          progress: 0,
          parentId: null,
          dependencies: [],
        },
        {
          id: "...",
          name: "Fourth",
          start: "2026-01-07",
          end: "2026-01-08",
          progress: 0,
          parentId: null,
          dependencies: [],
        },
      ],
      order: ["123-a", "123/a", "---", "..."],
    });

    const out = buildMermaidGantt(data);
    expect(out).toContain("    First :t_123_a, 2026-01-01, 2d");
    expect(out).toContain("    Second :t_123_a_2, 2026-01-03, 2d");
    expect(out).toContain("    Third :task, 2026-01-05, 2d");
    expect(out).toContain("    Fourth :task_2, 2026-01-07, 2d");
  });

  it("groups nested sections, emits 'General' for trailing ungrouped tasks, and respects includeSections=false", () => {
    const data = makeData({
      tasks: [
        {
          id: "g1",
          name: "Phase 1",
          start: "2026-01-01",
          end: "2026-01-10",
          progress: 0,
          parentId: null,
          dependencies: [],
        },
        {
          id: "g1a",
          name: "Backend",
          start: "2026-01-01",
          end: "2026-01-05",
          progress: 0,
          parentId: "g1",
          dependencies: [],
        },
        {
          id: "t1",
          name: "Schema",
          start: "2026-01-01",
          end: "2026-01-02",
          progress: 0,
          parentId: "g1a",
          dependencies: [],
        },
        {
          id: "t2",
          name: "Retro",
          start: "2026-01-06",
          end: "2026-01-06",
          progress: 0,
          parentId: null,
          dependencies: [],
        },
      ],
      order: ["g1", "g1a", "t1", "t2"],
    });

    const withSections = buildMermaidGantt(data);
    expect(withSections).toContain("    section Phase 1 / Backend");
    expect(withSections).toContain("    section General");
    expect(withSections).not.toContain("    Phase 1 :");
    expect(withSections).not.toContain("    Backend :");

    const withoutSections = buildMermaidGantt(data, { includeSections: false });
    expect(withoutSections).not.toContain("section ");
    expect(withoutSections).toContain("    Schema :t1, 2026-01-01, 2d");
    expect(withoutSections).toContain("    Retro :milestone, t2, 2026-01-06, 0d");
  });

  it("handles dependency comments by default and 'after' syntax only for valid leaf dependencies", () => {
    const data = makeData({
      tasks: [
        {
          id: "grp",
          name: "Group",
          start: "2026-01-01",
          end: "2026-01-05",
          progress: 0,
          parentId: null,
          dependencies: [],
        },
        {
          id: "leaf1",
          name: "Leaf One",
          start: "2026-01-01",
          end: "2026-01-02",
          progress: 100,
          parentId: "grp",
          dependencies: [],
        },
        {
          id: "leaf2",
          name: "Leaf Two",
          start: "2026-01-03",
          end: "2026-01-05",
          progress: 50,
          parentId: "grp",
          dependencies: ["leaf1", "grp", "missing"],
        },
      ],
      // Deliberately omit leaf2 from order to verify fallback appending
      order: ["grp", "leaf1"],
    });

    const commentMode = buildMermaidGantt(data);
    expect(commentMode).toContain("    Leaf Two :active, leaf2, 2026-01-03, 3d");
    expect(commentMode).toContain("    %% Leaf Two depends on: Leaf One, Group");

    const afterMode = buildMermaidGantt(data, { useAfterDependencies: true });
    expect(afterMode).toContain("    Leaf Two :active, leaf2, after leaf1, 3d");
    expect(afterMode).not.toContain("%% ");
  });
});

describe("escapeCSVCell", () => {
  it("returns empty string for null and undefined", () => {
    expect(escapeCSVCell(null)).toBe("");
    expect(escapeCSVCell(undefined)).toBe("");
  });

  it("passes plain strings and numbers unchanged", () => {
    expect(escapeCSVCell("hello")).toBe("hello");
    expect(escapeCSVCell(42)).toBe("42");
    expect(escapeCSVCell(0)).toBe("0");
  });

  it("quotes and escapes cells containing commas, quotes, CR, or LF", () => {
    expect(escapeCSVCell("a,b")).toBe('"a,b"');
    expect(escapeCSVCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCSVCell("line1\nline2")).toBe('"line1\nline2"');
    expect(escapeCSVCell("line1\rline2")).toBe('"line1\rline2"');
    expect(escapeCSVCell('a,"b"\nc')).toBe('"a,""b""\nc"');
  });
});

describe("buildCSV", () => {
  it("emits RFC 4180 CRLF header and rows with group rollups and escaping", () => {
    const data = makeData({
      tasks: [
        {
          id: "root",
          name: "Root, Phase",
          start: "2026-02-01",
          end: "2026-02-01",
          progress: 0,
          parentId: null,
          dependencies: [],
          // Own budget on a group must be ignored in favor of leaf rollup
          budget: 9999,
        },
        {
          id: "sub",
          name: "Subgroup",
          start: "2026-02-05",
          end: "2026-02-05",
          progress: 0,
          parentId: "root",
          dependencies: [],
        },
        {
          id: "a",
          name: 'Task "A"',
          start: "2026-01-10",
          end: "2026-01-11", // 2 days @ 100% = 2 done
          progress: 100,
          parentId: "sub",
          dependencies: [],
          budget: 1000,
          color: "#112233",
          notes: "line1\nline2",
        },
        {
          id: "b",
          name: "Task B",
          start: "2026-01-12",
          end: "2026-01-19", // 8 days @ 25% = 2 done -> total 4/10 = 40%
          progress: 25,
          parentId: "sub",
          dependencies: ["a", "root"],
          budget: 500,
        },
        {
          id: "ms",
          name: "Ship",
          start: "2026-01-20",
          end: "2026-01-20",
          progress: 0,
          parentId: null,
          dependencies: ["b"],
        },
      ],
      order: ["root", "sub", "a", "b", "ms"],
    });

    const csv = buildCSV(data);
    expect(csv.endsWith("\r\n")).toBe(true);
    // Split on CRLF outside quotes for the simple structure check
    expect(csv).toBe(
      [
        CSV_HEADERS.join(","),
        'root,"Root, Phase",,group,2026-01-10,2026-01-19,10,40,1500,,,',
        "sub,Subgroup,root,group,2026-01-10,2026-01-19,10,40,1500,,,",
        'a,"Task ""A""",sub,task,2026-01-10,2026-01-11,2,100,1000,,#112233,"line1\nline2"',
        "b,Task B,sub,task,2026-01-12,2026-01-19,8,25,500,a;root,,",
        "ms,Ship,,milestone,2026-01-20,2026-01-20,1,0,,b,,",
        "",
      ].join("\r\n"),
    );
  });

  it("leaves rolled-up budget blank when no leaf tasks define budgets and handles parentId cycles safely", () => {
    const data = makeData({
      tasks: [
        {
          id: "c1",
          name: "Cycle 1",
          start: "2026-01-01",
          end: "2026-01-03",
          progress: 50,
          parentId: "c2",
          dependencies: [],
        },
        {
          id: "c2",
          name: "Cycle 2",
          start: "2026-01-02",
          end: "2026-01-05",
          progress: 100,
          parentId: "c1",
          dependencies: [],
        },
      ],
      order: ["c1", "c2"],
    });

    const csv = buildCSV(data);
    const lines = csv.trimEnd().split("\r\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain("c1,Cycle 1,c2,group,");
    expect(lines[2]).toContain("c2,Cycle 2,c1,group,");
    // Budget column (index 8) is empty for both
    expect(lines[1].split(",")[8]).toBe("");
    expect(lines[2].split(",")[8]).toBe("");
  });
});
