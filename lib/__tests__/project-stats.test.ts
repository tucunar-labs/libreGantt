import { describe, expect, it } from "vitest";
import { computeProjectStats } from "../project-stats";
import { createSampleData } from "../sample-data";
import type { Task } from "../types";

function makeTask(id: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    name: id,
    start: "2026-05-01",
    end: "2026-05-03",
    progress: 0,
    parentId: null,
    dependencies: [],
    ...overrides,
  };
}

describe("computeProjectStats", () => {
  it("returns zeroed stats for empty tasks and order", () => {
    expect(computeProjectStats([], [])).toEqual({
      leafCount: 0,
      groupCount: 0,
      totalCount: 0,
      milestoneCount: 0,
      doneCount: 0,
      activeCount: 0,
      pendingCount: 0,
      weightedProgress: 0,
      totalDurationDays: 0,
      start: null,
      end: null,
      spanDays: 0,
      totalBudget: 0,
      hasBudget: false,
    });
  });

  it("returns zeroed stats when order contains only dangling IDs", () => {
    const tasks = [makeTask("a", { progress: 100, budget: 500 })];
    expect(computeProjectStats(tasks, ["missing-1", "missing-2"])).toEqual({
      leafCount: 0,
      groupCount: 0,
      totalCount: 0,
      milestoneCount: 0,
      doneCount: 0,
      activeCount: 0,
      pendingCount: 0,
      weightedProgress: 0,
      totalDurationDays: 0,
      start: null,
      end: null,
      spanDays: 0,
      totalBudget: 0,
      hasBudget: false,
    });
  });

  it("computes counts, weighted progress, date span, and budget for flat leaf tasks", () => {
    const tasks = [
      makeTask("done", {
        start: "2026-05-01",
        end: "2026-05-02", // 2d at 100% = 200
        progress: 100,
        budget: 1000,
      }),
      makeTask("active", {
        start: "2026-05-03",
        end: "2026-05-08", // 6d at 50% = 300
        progress: 50,
        budget: 2500.5,
      }),
      makeTask("pending", {
        start: "2026-05-09",
        end: "2026-05-10", // 2d at 0% = 0
        progress: 0,
      }),
    ];
    const order = tasks.map((t) => t.id);

    expect(computeProjectStats(tasks, order)).toEqual({
      leafCount: 3,
      groupCount: 0,
      totalCount: 3,
      milestoneCount: 0,
      doneCount: 1,
      activeCount: 1,
      pendingCount: 1,
      weightedProgress: 50, // (200 + 300 + 0) / 10 = 50
      totalDurationDays: 10,
      start: "2026-05-01",
      end: "2026-05-10",
      spanDays: 10,
      totalBudget: 3500.5,
      hasBudget: true,
    });
  });

  it("counts milestones as leaf tasks and in their progress status bucket", () => {
    const tasks = [
      makeTask("ms-pending", { start: "2026-05-01", end: "2026-05-01", progress: 0 }),
      makeTask("ms-active", { start: "2026-05-05", end: "2026-05-05", progress: 40 }),
      makeTask("ms-done", { start: "2026-05-10", end: "2026-05-10", progress: 100 }),
    ];
    const stats = computeProjectStats(tasks, tasks.map((t) => t.id));

    expect(stats.leafCount).toBe(3);
    expect(stats.milestoneCount).toBe(3);
    expect(stats.pendingCount).toBe(1);
    expect(stats.activeCount).toBe(1);
    expect(stats.doneCount).toBe(1);
    expect(stats.totalDurationDays).toBe(3);
    expect(stats.weightedProgress).toBe(47); // round(140 / 3)
    expect(stats.start).toBe("2026-05-01");
    expect(stats.end).toBe("2026-05-10");
    expect(stats.spanDays).toBe(10);
  });

  it("excludes groups from leaf counts, milestones, progress, and budget while keeping them in date span", () => {
    const tasks = [
      makeTask("root", {
        start: "2026-04-28",
        end: "2026-04-28", // single-day group header should NOT count as milestone
        progress: 100,
        budget: 999999,
      }),
      makeTask("phase", {
        parentId: "root",
        start: "2026-05-01",
        end: "2026-05-20",
        progress: 100,
        budget: 500000,
      }),
      makeTask("leaf-a", {
        parentId: "phase",
        start: "2026-05-01",
        end: "2026-05-04", // 4d at 100%
        progress: 100,
        budget: 2000,
      }),
      makeTask("leaf-b", {
        parentId: "phase",
        start: "2026-05-05",
        end: "2026-05-10", // 6d at 0%
        progress: 0,
        budget: 3000,
      }),
    ];
    const order = ["root", "phase", "leaf-a", "leaf-b"];
    const stats = computeProjectStats(tasks, order);

    expect(stats).toEqual({
      leafCount: 2,
      groupCount: 2,
      totalCount: 4,
      milestoneCount: 0,
      doneCount: 1,
      activeCount: 0,
      pendingCount: 1,
      weightedProgress: 40, // (4*100 + 6*0) / 10
      totalDurationDays: 10,
      start: "2026-04-28",
      end: "2026-05-20",
      spanDays: 23,
      totalBudget: 5000,
      hasBudget: true,
    });
  });

  it("clamps out-of-range progress and treats NaN progress as pending (0%)", () => {
    const tasks = [
      makeTask("over", { start: "2026-05-01", end: "2026-05-01", progress: 150 }),
      makeTask("under", { start: "2026-05-02", end: "2026-05-02", progress: -20 }),
      makeTask("nan", { start: "2026-05-03", end: "2026-05-03", progress: Number.NaN }),
    ];
    const stats = computeProjectStats(tasks, tasks.map((t) => t.id));

    expect(stats.doneCount).toBe(1);
    expect(stats.pendingCount).toBe(2);
    expect(stats.activeCount).toBe(0);
    expect(stats.weightedProgress).toBe(33); // round((100 + 0 + 0) / 3)
  });

  it("handles inverted and invalid dates safely without producing NaN", () => {
    const tasks = [
      makeTask("inverted", { start: "2026-05-10", end: "2026-05-05", progress: 80 }),
      makeTask("invalid", { start: "not-a-date", end: "2026-05-20", progress: 50 }),
    ];
    const stats = computeProjectStats(tasks, tasks.map((t) => t.id));

    expect(stats.leafCount).toBe(2);
    expect(stats.activeCount).toBe(2);
    expect(stats.milestoneCount).toBe(0);
    expect(stats.totalDurationDays).toBe(0);
    expect(stats.weightedProgress).toBe(0);
    expect(stats.start).toBe("2026-05-10");
    expect(stats.end).toBe("2026-05-20");
    expect(stats.spanDays).toBe(11);
  });

  it("handles inverted overall span safely", () => {
    const tasks = [
      makeTask("only-inv", { start: "2026-05-10", end: "2026-05-05", progress: 0 }),
    ];
    const stats = computeProjectStats(tasks, ["only-inv"]);
    expect(stats.start).toBe("2026-05-10");
    expect(stats.end).toBe("2026-05-05");
    expect(stats.spanDays).toBe(0);
  });

  it("treats budget=0 as hasBudget=true and ignores non-finite budgets", () => {
    const tasks = [
      makeTask("zero", { budget: 0 }),
      makeTask("nan", { budget: Number.NaN }),
      makeTask("inf", { budget: Number.POSITIVE_INFINITY }),
      makeTask("none"),
    ];
    const stats = computeProjectStats(tasks, tasks.map((t) => t.id));

    expect(stats.hasBudget).toBe(true);
    expect(stats.totalBudget).toBe(0);
  });

  it("deduplicates order IDs and scopes stats strictly to included order", () => {
    const tasks = [
      makeTask("a", { start: "2026-05-01", end: "2026-05-02", progress: 100, budget: 100 }),
      makeTask("b", { start: "2026-05-03", end: "2026-05-05", progress: 0, budget: 200 }),
    ];
    const stats = computeProjectStats(tasks, ["a", "missing", "a"]);

    expect(stats.leafCount).toBe(1);
    expect(stats.doneCount).toBe(1);
    expect(stats.pendingCount).toBe(0);
    expect(stats.totalDurationDays).toBe(2);
    expect(stats.totalBudget).toBe(100);
    expect(stats.start).toBe("2026-05-01");
    expect(stats.end).toBe("2026-05-02");
    expect(stats.spanDays).toBe(2);
  });

  it("does not mutate input tasks or order arrays", () => {
    const tasks = [
      makeTask("g"),
      makeTask("c", { parentId: "g", progress: 50, budget: 1000 }),
    ];
    const order = ["g", "c"];
    const tasksSnap = structuredClone(tasks);
    const orderSnap = [...order];

    computeProjectStats(tasks, order);

    expect(tasks).toEqual(tasksSnap);
    expect(order).toEqual(orderSnap);
  });

  it("computes accurate stats on sample data", () => {
    const sample = createSampleData();
    const stats = computeProjectStats(sample.tasks, sample.order);

    // Sample data has 2 groups (t-discovery, t-design) and 6 leaf tasks:
    // t-interviews (3d, 100%, 800k)
    // t-requirements (3d, 80%, 600k)
    // t-wireframes (4d, 60%, 1.2M)
    // t-mockups (5d, 20%, 1.8M)
    // t-build (16d, 0%, 6.5M)
    // t-launch (1d milestone, 0%, 500k)
    // Total leaf duration: 3 + 3 + 4 + 5 + 16 + 1 = 32d
    // Weighted sum: 300 + 240 + 240 + 100 + 0 + 0 = 880 => round(880 / 32) = 28%
    expect(stats.groupCount).toBe(2);
    expect(stats.leafCount).toBe(6);
    expect(stats.totalCount).toBe(8);
    expect(stats.milestoneCount).toBe(1);
    expect(stats.doneCount).toBe(1);
    expect(stats.activeCount).toBe(3);
    expect(stats.pendingCount).toBe(2);
    expect(stats.totalDurationDays).toBe(32);
    expect(stats.weightedProgress).toBe(28);
    expect(stats.spanDays).toBe(31);
    expect(stats.totalBudget).toBe(11_400_000);
    expect(stats.hasBudget).toBe(true);
  });
});
