import { describe, expect, it } from "vitest";
import { buildCSV, CSV_HEADERS } from "../export-formats";
import { parseCSVToGanttData } from "../import-csv";
import { createSampleData } from "../sample-data";
import type { GanttData } from "../types";

describe("parseCSVToGanttData", () => {
  it("round-trips rich GanttData through buildCSV (including UTF-8 BOM, commas, quotes, newlines, milestones, groups, dependencies, colors, and notes)", () => {
    const original: GanttData = {
      project: {
        name: "Q1 Release",
        startDate: "2026-01-10",
      },
      tasks: [
        {
          id: "root",
          name: "Phase 1, Discovery",
          start: "2026-01-10",
          end: "2026-01-19",
          progress: 40,
          parentId: null,
          dependencies: [],
          color: "#1E3A5F",
          notes: "Root phase notes",
        },
        {
          id: "a",
          name: 'Spec "API" v1',
          start: "2026-01-10",
          end: "2026-01-11",
          progress: 100,
          parentId: "root",
          dependencies: [],
          budget: 1000,
          color: "#112233",
          notes: "Line 1\r\nLine 2\nLine 3, with \"quotes\"",
        },
        {
          id: "b",
          name: "Build core",
          start: "2026-01-12",
          end: "2026-01-19",
          progress: 25,
          parentId: "root",
          dependencies: ["a"],
          budget: 500,
        },
        {
          id: "ms",
          name: "Ship 🚀",
          start: "2026-01-20",
          end: "2026-01-20",
          progress: 0,
          parentId: null,
          dependencies: ["b", "root"],
        },
      ],
      order: ["root", "a", "b", "ms"],
    };

    const csvWithBOM = "\uFEFF" + buildCSV(original);
    const result = parseCSVToGanttData(csvWithBOM, "Q1 Release");

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.project).toEqual({
      name: "Q1 Release",
      startDate: "2026-01-10",
    });
    expect(result.data.order).toEqual(["root", "a", "b", "ms"]);
    expect(result.data.tasks).toEqual(original.tasks);
  });

  it("round-trips createSampleData() cleanly without keeping stale rolled-up group budgets", () => {
    const sample = createSampleData();
    const csv = buildCSV(sample);
    const result = parseCSVToGanttData(csv, sample.project.name);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.order).toEqual(sample.order);
    expect(result.data.tasks).toHaveLength(sample.tasks.length);

    const discovery = result.data.tasks.find((t) => t.id === "t-discovery");
    const design = result.data.tasks.find((t) => t.id === "t-design");
    const interviews = result.data.tasks.find((t) => t.id === "t-interviews");
    expect(discovery?.budget).toBeUndefined();
    expect(design?.budget).toBeUndefined();
    expect(interviews?.budget).toBe(800000);
  });

  it("round-trips a header-only CSV (empty project)", () => {
    const empty: GanttData = {
      project: { name: "Empty", startDate: "2026-05-01" },
      tasks: [],
      order: [],
    };
    const result = parseCSVToGanttData(buildCSV(empty), "Empty");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.project.name).toBe("Empty");
    expect(result.data.tasks).toEqual([]);
    expect(result.data.order).toEqual([]);
  });

  it("supports LF line endings, reordered headers, minimal required columns, and deduplicates dependencies", () => {
    const csv = [
      "end,dependencies,id,start,name,progress,budget",
      '2026-03-05,,t1,2026-03-01,"Alpha, 1",50,1200.5',
      "2026-03-10,t1; t1;,t2,2026-03-06,Beta,,0",
    ].join("\n");

    const result = parseCSVToGanttData(csv, "  Custom Name  ");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.project.name).toBe("Custom Name");
    expect(result.data.project.startDate).toBe("2026-03-01");
    expect(result.data.tasks).toEqual([
      {
        id: "t1",
        name: "Alpha, 1",
        start: "2026-03-01",
        end: "2026-03-05",
        progress: 50,
        parentId: null,
        dependencies: [],
        budget: 1200.5,
      },
      {
        id: "t2",
        name: "Beta",
        start: "2026-03-06",
        end: "2026-03-10",
        progress: 0,
        parentId: null,
        dependencies: ["t1"],
        budget: 0,
      },
    ]);
  });

  it("ignores trailing blank lines and defaults project name when omitted", () => {
    const csv = [
      CSV_HEADERS.join(","),
      "t1,Only task,,task,2024-02-29,2024-02-29,1,0,,,,",
      "",
      "",
    ].join("\r\n");

    const result = parseCSVToGanttData(csv);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.project.name).toBe("Imported project");
    expect(result.data.tasks[0].start).toBe("2024-02-29");
  });

  it("supports CR-only line endings", () => {
    const csv = "id,name,start,end\rt1,Task 1,2026-01-01,2026-01-03\r";
    const result = parseCSVToGanttData(csv, "CR Test");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.tasks).toHaveLength(1);
    expect(result.data.tasks[0].name).toBe("Task 1");
  });

  describe("validation errors", () => {
    it("rejects empty or whitespace-only CSV", () => {
      expect(parseCSVToGanttData("")).toEqual({ ok: false, error: "CSV is empty" });
      expect(parseCSVToGanttData("\uFEFF\r\n\r\n")).toEqual({
        ok: false,
        error: "CSV is empty",
      });
    });

    it("rejects missing required headers and duplicate headers", () => {
      const missing = parseCSVToGanttData("id,name,start\nt1,A,2026-01-01");
      expect(missing.ok).toBe(false);
      if (!missing.ok) expect(missing.error).toContain("end");

      const dup = parseCSVToGanttData("id,name,start,end,name\nt1,A,2026-01-01,2026-01-02,B");
      expect(dup.ok).toBe(false);
      if (!dup.ok) expect(dup.error).toContain('Duplicate column header "name"');

      const emptyHeader = parseCSVToGanttData("id,,start,end\nt1,A,2026-01-01,2026-01-02");
      expect(emptyHeader.ok).toBe(false);
      if (!emptyHeader.ok) expect(emptyHeader.error).toContain("Empty column header");
    });

    it("rejects malformed RFC 4180 quotes and column count mismatches", () => {
      const unterminated = parseCSVToGanttData('id,name,start,end\nt1,"unterminated,2026-01-01,2026-01-02');
      expect(unterminated.ok).toBe(false);
      if (!unterminated.ok) expect(unterminated.error).toContain("Unterminated quoted field");

      const trailingChar = parseCSVToGanttData('id,name,start,end\nt1,"bad"x,2026-01-01,2026-01-02');
      expect(trailingChar.ok).toBe(false);
      if (!trailingChar.ok) expect(trailingChar.error).toContain("Unexpected character after closing quote");

      const innerQuote = parseCSVToGanttData('id,name,start,end\nt1,a"b,2026-01-01,2026-01-02');
      expect(innerQuote.ok).toBe(false);
      if (!innerQuote.ok) expect(innerQuote.error).toContain("Unexpected quote in unquoted field");

      const mismatch = parseCSVToGanttData("id,name,start,end\nt1,A,2026-01-01");
      expect(mismatch.ok).toBe(false);
      if (!mismatch.ok) expect(mismatch.error).toContain("expected 4 columns, got 3");
    });

    it("rejects missing or duplicate task IDs", () => {
      const missingId = parseCSVToGanttData("id,name,start,end\n ,A,2026-01-01,2026-01-02");
      expect(missingId.ok).toBe(false);
      if (!missingId.ok) expect(missingId.error).toContain("missing task id");

      const dupId = parseCSVToGanttData(
        "id,name,start,end\nt1,A,2026-01-01,2026-01-02\nt1,B,2026-01-03,2026-01-04",
      );
      expect(dupId.ok).toBe(false);
      if (!dupId.ok) expect(dupId.error).toContain('duplicate task id "t1"');
    });

    it("rejects invalid ISO dates, non-existent calendar dates, and start > end", () => {
      const badStart = parseCSVToGanttData("id,name,start,end\nt1,A,01/01/2026,2026-01-02");
      expect(badStart.ok).toBe(false);
      if (!badStart.ok) expect(badStart.error).toContain("invalid start date");

      const badCalendar = parseCSVToGanttData("id,name,start,end\nt1,A,2026-02-30,2026-03-01");
      expect(badCalendar.ok).toBe(false);
      if (!badCalendar.ok) expect(badCalendar.error).toContain("invalid start date");

      const badNonLeap = parseCSVToGanttData("id,name,start,end\nt1,A,2025-02-28,2025-02-29");
      expect(badNonLeap.ok).toBe(false);
      if (!badNonLeap.ok) expect(badNonLeap.error).toContain("invalid end date");

      const inverted = parseCSVToGanttData("id,name,start,end\nt1,A,2026-01-10,2026-01-05");
      expect(inverted.ok).toBe(false);
      if (!inverted.ok) expect(inverted.error).toContain("after end date");
    });

    it("rejects invalid progress and budget values", () => {
      const negProgress = parseCSVToGanttData("id,name,start,end,progress\nt1,A,2026-01-01,2026-01-02,-1");
      expect(negProgress.ok).toBe(false);
      if (!negProgress.ok) expect(negProgress.error).toContain("invalid progress");

      const overProgress = parseCSVToGanttData("id,name,start,end,progress\nt1,A,2026-01-01,2026-01-02,101");
      expect(overProgress.ok).toBe(false);
      if (!overProgress.ok) expect(overProgress.error).toContain("invalid progress");

      const nanProgress = parseCSVToGanttData("id,name,start,end,progress\nt1,A,2026-01-01,2026-01-02,abc");
      expect(nanProgress.ok).toBe(false);
      if (!nanProgress.ok) expect(nanProgress.error).toContain("invalid progress");

      const negBudget = parseCSVToGanttData("id,name,start,end,budget\nt1,A,2026-01-01,2026-01-02,-50");
      expect(negBudget.ok).toBe(false);
      if (!negBudget.ok) expect(negBudget.error).toContain("invalid budget");

      const nanBudget = parseCSVToGanttData("id,name,start,end,budget\nt1,A,2026-01-01,2026-01-02,1k");
      expect(nanBudget.ok).toBe(false);
      if (!nanBudget.ok) expect(nanBudget.error).toContain("invalid budget");
    });

    it("rejects invalid parent_id and dependency references", () => {
      const selfParent = parseCSVToGanttData(
        "id,name,parent_id,start,end\nt1,A,t1,2026-01-01,2026-01-02",
      );
      expect(selfParent.ok).toBe(false);
      if (!selfParent.ok) expect(selfParent.error).toContain("cannot be its own parent");

      const unknownParent = parseCSVToGanttData(
        "id,name,parent_id,start,end\nt1,A,ghost,2026-01-01,2026-01-02",
      );
      expect(unknownParent.ok).toBe(false);
      if (!unknownParent.ok) expect(unknownParent.error).toContain('unknown parent_id "ghost"');

      const selfDep = parseCSVToGanttData(
        "id,name,start,end,dependencies\nt1,A,2026-01-01,2026-01-02,t1",
      );
      expect(selfDep.ok).toBe(false);
      if (!selfDep.ok) expect(selfDep.error).toContain("cannot depend on itself");

      const unknownDep = parseCSVToGanttData(
        "id,name,start,end,dependencies\nt1,A,2026-01-01,2026-01-02,missing",
      );
      expect(unknownDep.ok).toBe(false);
      if (!unknownDep.ok) expect(unknownDep.error).toContain('unknown dependency "missing"');
    });
  });
});
