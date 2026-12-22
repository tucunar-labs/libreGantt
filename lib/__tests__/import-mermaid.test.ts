import { describe, expect, it } from "vitest";
import { buildMermaidGantt } from "../export-formats";
import { parseMermaidGantt } from "../import-mermaid";
import { createSampleData } from "../sample-data";
import type { GanttData } from "../types";

describe("parseMermaidGantt", () => {
  it("round-trips buildMermaidGantt output (default explicit dates + comments)", () => {
    const original: GanttData = {
      project: {
        name: "Q1 Core Release",
        startDate: "2026-01-01",
      },
      tasks: [
        {
          id: "phase_1",
          name: "Phase 1",
          start: "2026-01-01",
          end: "2026-01-10",
          progress: 0,
          parentId: null,
          dependencies: [],
        },
        {
          id: "t_done",
          name: "Spec API",
          start: "2026-01-01",
          end: "2026-01-05",
          progress: 100,
          parentId: "phase_1",
          dependencies: [],
        },
        {
          id: "t_active",
          name: "Build Core",
          start: "2026-01-06",
          end: "2026-01-08",
          progress: 40,
          parentId: "phase_1",
          dependencies: ["t_done"],
        },
        {
          id: "t_pending",
          name: "QA Signoff",
          start: "2026-01-09",
          end: "2026-01-10",
          progress: 0,
          parentId: "phase_1",
          dependencies: ["t_active"],
        },
        {
          id: "t_launch",
          name: "Launch",
          start: "2026-01-11",
          end: "2026-01-11",
          progress: 0,
          parentId: null,
          dependencies: ["t_pending"],
        },
      ],
      order: ["phase_1", "t_done", "t_active", "t_pending", "t_launch"],
    };

    const mermaid = buildMermaidGantt(original);
    const result = parseMermaidGantt(mermaid);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.project).toEqual({
      name: "Q1 Core Release",
      startDate: "2026-01-01",
    });

    const phase = result.data.tasks.find((t) => t.name === "Phase 1");
    expect(phase).toBeDefined();
    expect(phase?.start).toBe("2026-01-01");
    expect(phase?.end).toBe("2026-01-10");
    expect(phase?.parentId).toBeNull();

    const general = result.data.tasks.find((t) => t.name === "General");
    expect(general).toBeDefined();

    const done = result.data.tasks.find((t) => t.id === "t_done");
    expect(done).toMatchObject({
      name: "Spec API",
      start: "2026-01-01",
      end: "2026-01-05",
      progress: 100,
      parentId: phase?.id,
    });

    const active = result.data.tasks.find((t) => t.id === "t_active");
    expect(active).toMatchObject({
      name: "Build Core",
      start: "2026-01-06",
      end: "2026-01-08",
      progress: 50,
      parentId: phase?.id,
    });

    const pending = result.data.tasks.find((t) => t.id === "t_pending");
    expect(pending).toMatchObject({
      name: "QA Signoff",
      start: "2026-01-09",
      end: "2026-01-10",
      progress: 0,
      parentId: phase?.id,
    });

    const launch = result.data.tasks.find((t) => t.id === "t_launch");
    expect(launch).toMatchObject({
      name: "Launch",
      start: "2026-01-11",
      end: "2026-01-11",
      progress: 0,
      parentId: general?.id,
    });
  });

  it("round-trips buildMermaidGantt with useAfterDependencies=true and includeSections=false", () => {
    const original: GanttData = {
      project: { name: "Dep Chain", startDate: "2026-02-01" },
      tasks: [
        {
          id: "a",
          name: "Alpha",
          start: "2026-02-01",
          end: "2026-02-03",
          progress: 100,
          parentId: null,
          dependencies: [],
        },
        {
          id: "b",
          name: "Beta",
          start: "2026-02-04",
          end: "2026-02-05",
          progress: 60,
          parentId: null,
          dependencies: ["a"],
        },
        {
          id: "c",
          name: "Gamma",
          start: "2026-02-06",
          end: "2026-02-06",
          progress: 0,
          parentId: null,
          dependencies: ["b"],
        },
        {
          id: "d",
          name: "Delta",
          start: "2026-02-07",
          end: "2026-02-08",
          progress: 0,
          parentId: null,
          dependencies: ["a", "c"],
        },
      ],
      order: ["a", "b", "c", "d"],
    };

    const mermaid = buildMermaidGantt(original, {
      includeSections: false,
      useAfterDependencies: true,
    });
    const result = parseMermaidGantt(mermaid);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.order).toEqual(["a", "b", "c", "d"]);
    expect(result.data.tasks).toEqual([
      {
        id: "a",
        name: "Alpha",
        start: "2026-02-01",
        end: "2026-02-03",
        progress: 100,
        parentId: null,
        dependencies: [],
      },
      {
        id: "b",
        name: "Beta",
        start: "2026-02-04",
        end: "2026-02-05",
        progress: 50,
        parentId: null,
        dependencies: ["a"],
      },
      {
        id: "c",
        name: "Gamma",
        start: "2026-02-06",
        end: "2026-02-06",
        progress: 0,
        parentId: null,
        dependencies: ["b"],
      },
      {
        id: "d",
        name: "Delta",
        start: "2026-02-07",
        end: "2026-02-08",
        progress: 0,
        parentId: null,
        dependencies: ["a", "c"],
      },
    ]);
  });

  it("round-trips createSampleData() cleanly", () => {
    const sample = createSampleData();
    const mermaid = buildMermaidGantt(sample);
    const result = parseMermaidGantt(mermaid);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.project.name).toBe(sample.project.name);
    const originalGroupIds = new Set(
      sample.tasks.map((t) => t.parentId).filter(Boolean),
    );
    const originalLeaves = sample.tasks.filter((t) => !originalGroupIds.has(t.id));
    const importedGroupIds = new Set(
      result.data.tasks.map((t) => t.parentId).filter(Boolean),
    );
    const importedLeaves = result.data.tasks.filter((t) => !importedGroupIds.has(t.id));
    expect(importedLeaves).toHaveLength(originalLeaves.length);
  });

  it("round-trips an empty Mermaid chart", () => {
    const empty: GanttData = {
      project: { name: "Empty Chart", startDate: "2026-05-01" },
      tasks: [],
      order: [],
    };
    const result = parseMermaidGantt(buildMermaidGantt(empty));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.project.name).toBe("Empty Chart");
    expect(result.data.tasks).toEqual([]);
    expect(result.data.order).toEqual([]);
  });

  it("supports BOM, CRLF, CR, comments, ignored directives, week durations, explicit end dates, and colons in title/section", () => {
    const text = [
      "\uFEFF%%{init: {'theme': 'neutral'}}%%",
      "gantt",
      "    title Roadmap: Q2 2026",
      "    dateFormat YYYY-MM-DD",
      "    axisFormat %b %d",
      "    tickInterval 1week",
      "    excludes weekends",
      "    todayMarker off",
      "    accTitle: Q2 Gantt",
      "    accDescr: Overview of Q2",
      "    section Phase 1: Core",
      "    Kickoff :crit, done, k1, 2026-04-01, 2026-04-03",
      "    Sprint 1 :active, 2026-04-04, 1w",
      "    click k1 href \"https://example.com\"",
      "    %% inline standalone comment",
      "    Release :done, milestone, rel, after k1, 0d",
      "    Follow-up :2d",
      "    section Empty Section",
    ].join("\r\n");

    const result = parseMermaidGantt(text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.project.name).toBe("Roadmap: Q2 2026");
    // Empty Section should be omitted
    expect(result.data.tasks.find((t) => t.name === "Empty Section")).toBeUndefined();

    const sec = result.data.tasks.find((t) => t.name === "Phase 1: Core");
    expect(sec).toBeDefined();

    const kickoff = result.data.tasks.find((t) => t.id === "k1");
    expect(kickoff).toMatchObject({
      start: "2026-04-01",
      end: "2026-04-03",
      progress: 100,
      parentId: sec?.id,
    });

    const sprint = result.data.tasks.find((t) => t.name === "Sprint 1");
    expect(sprint).toMatchObject({
      start: "2026-04-04",
      end: "2026-04-10",
      progress: 50,
      parentId: sec?.id,
    });

    const release = result.data.tasks.find((t) => t.id === "rel");
    expect(release).toMatchObject({
      start: "2026-04-04",
      end: "2026-04-04",
      progress: 100,
      dependencies: ["k1"],
    });

    const followup = result.data.tasks.find((t) => t.name === "Follow-up");
    expect(followup).toMatchObject({
      start: "2026-04-05",
      end: "2026-04-06",
      progress: 0,
    });
  });

  it("supports forward 'after' references, deduplicates dependency lists, and avoids auto-ID collisions", () => {
    const text = [
      "gantt",
      "    Auto One :2026-01-01, 2d",
      "    Second :t2, after task_1 task_1, 3d",
      "    Explicit task_1 :task_1, 2026-01-10, 2d",
      "    Chained :t4, 2d",
    ].join("\n");

    const result = parseMermaidGantt(text, "Fallback Name");
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.project.name).toBe("Fallback Name");
    const autoOne = result.data.tasks.find((t) => t.name === "Auto One");
    expect(autoOne?.id).toBe("task_2");

    const explicitOne = result.data.tasks.find((t) => t.name === "Explicit task_1");
    expect(explicitOne?.id).toBe("task_1");

    const second = result.data.tasks.find((t) => t.id === "t2");
    expect(second).toMatchObject({
      start: "2026-01-12",
      end: "2026-01-14",
      dependencies: ["task_1"],
    });

    const chained = result.data.tasks.find((t) => t.id === "t4");
    expect(chained).toMatchObject({
      start: "2026-01-12",
      end: "2026-01-13",
    });
  });

  it("allows tasks literally named Section or Title when followed by colon", () => {
    const text = [
      "gantt",
      "    Title :t1, 2026-01-01, 1d",
      "    Section :t2, 2026-01-02, 2d",
    ].join("\r");

    const result = parseMermaidGantt(text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.tasks.map((t) => t.name)).toEqual(["Title", "Section"]);
    expect(result.data.project.name).toBe("Imported project");
  });

  describe("validation errors", () => {
    it("rejects empty input or missing gantt header", () => {
      expect(parseMermaidGantt("")).toEqual({
        ok: false,
        error: "Mermaid diagram is empty",
      });
      expect(parseMermaidGantt("%% only comments\n  ")).toEqual({
        ok: false,
        error: "Mermaid diagram is empty",
      });
      const wrongHeader = parseMermaidGantt("flowchart TD\n  A --> B");
      expect(wrongHeader.ok).toBe(false);
      if (!wrongHeader.ok) expect(wrongHeader.error).toContain('expected "gantt" header');
    });

    it("rejects unsupported dateFormat and empty section names", () => {
      const badFmt = parseMermaidGantt("gantt\n    dateFormat DD/MM/YYYY");
      expect(badFmt.ok).toBe(false);
      if (!badFmt.ok) expect(badFmt.error).toContain("unsupported dateFormat");

      const emptySec = parseMermaidGantt("gantt\n    section");
      expect(emptySec.ok).toBe(false);
      if (!emptySec.ok) expect(emptySec.error).toContain("section name cannot be empty");
    });

    it("rejects malformed task lines and invalid schedules", () => {
      const noColon = parseMermaidGantt("gantt\n    Task without colon");
      expect(noColon.ok).toBe(false);
      if (!noColon.ok) expect(noColon.error).toContain('missing ":"');

      const noName = parseMermaidGantt("gantt\n    :t1, 2026-01-01, 2d");
      expect(noName.ok).toBe(false);
      if (!noName.ok) expect(noName.error).toContain("task name cannot be empty");

      const noMeta = parseMermaidGantt("gantt\n    Task A :");
      expect(noMeta.ok).toBe(false);
      if (!noMeta.ok) expect(noMeta.error).toContain("missing task schedule");

      const tagsOnly = parseMermaidGantt("gantt\n    Task A :done, active");
      expect(tagsOnly.ok).toBe(false);
      if (!tagsOnly.ok) expect(tagsOnly.error).toContain("expected [id,] start|after <id>, duration|end");

      const badStart = parseMermaidGantt("gantt\n    Task A :t1, someday, 2d");
      expect(badStart.ok).toBe(false);
      if (!badStart.ok) expect(badStart.error).toContain("invalid start");

      const badEnd = parseMermaidGantt("gantt\n    Task A :t1, 2026-01-01, 2months");
      expect(badEnd.ok).toBe(false);
      if (!badEnd.ok) expect(badEnd.error).toContain("invalid duration or end date");
    });

    it("rejects invalid calendar dates and start > end", () => {
      const badDate = parseMermaidGantt("gantt\n    Task A :t1, 2026-02-30, 2d");
      expect(badDate.ok).toBe(false);
      if (!badDate.ok) expect(badDate.error).toContain("invalid start date");

      const badEndDate = parseMermaidGantt("gantt\n    Task A :t1, 2025-02-28, 2025-02-29");
      expect(badEndDate.ok).toBe(false);
      if (!badEndDate.ok) expect(badEndDate.error).toContain("invalid end date");

      const inverted = parseMermaidGantt("gantt\n    Task A :t1, 2026-01-10, 2026-01-05");
      expect(inverted.ok).toBe(false);
      if (!inverted.ok) expect(inverted.error).toContain("after end date");
    });

    it("rejects duplicate IDs, self-dependencies, unknown dependencies, and circular dependencies", () => {
      const dup = parseMermaidGantt(
        "gantt\n    A :t1, 2026-01-01, 2d\n    B :t1, 2026-01-03, 2d",
      );
      expect(dup.ok).toBe(false);
      if (!dup.ok) expect(dup.error).toContain('duplicate task id "t1"');

      const selfDep = parseMermaidGantt("gantt\n    A :t1, after t1, 2d");
      expect(selfDep.ok).toBe(false);
      if (!selfDep.ok) expect(selfDep.error).toContain("cannot depend on itself");

      const unknownDep = parseMermaidGantt("gantt\n    A :t1, after ghost, 2d");
      expect(unknownDep.ok).toBe(false);
      if (!unknownDep.ok) expect(unknownDep.error).toContain('unknown dependency "ghost"');

      const cycle = parseMermaidGantt(
        "gantt\n    A :a, after b, 2d\n    B :b, after a, 2d",
      );
      expect(cycle.ok).toBe(false);
      if (!cycle.ok) expect(cycle.error).toContain("circular dependency");
    });
  });
});
