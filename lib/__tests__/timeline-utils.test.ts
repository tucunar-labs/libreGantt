import { describe, expect, it } from "vitest";
import { buildRange, toISODate } from "../date-utils";
import {
  BASE_DAY_WIDTH,
  DEFAULT_ZOOM,
  MAX_ZOOM,
  MIN_ZOOM,
  clampZoom,
  computeAutoFitZoom,
  computeTodayScrollLeft,
  countVisibleDays,
  getDayWidth,
} from "../timeline-utils";

describe("clampZoom", () => {
  it("keeps values inside [MIN_ZOOM, MAX_ZOOM]", () => {
    expect(clampZoom(1)).toBe(1);
    expect(clampZoom(0.5)).toBe(0.5);
    expect(clampZoom(MIN_ZOOM)).toBe(MIN_ZOOM);
    expect(clampZoom(MAX_ZOOM)).toBe(MAX_ZOOM);
  });

  it("clamps below min and above max", () => {
    expect(clampZoom(0.01)).toBe(MIN_ZOOM);
    expect(clampZoom(-5)).toBe(MIN_ZOOM);
    expect(clampZoom(10)).toBe(MAX_ZOOM);
  });

  it("falls back to default zoom for non-finite values", () => {
    expect(clampZoom(Number.NaN)).toBe(DEFAULT_ZOOM);
    expect(clampZoom(Number.POSITIVE_INFINITY)).toBe(DEFAULT_ZOOM);
    expect(clampZoom(Number.NEGATIVE_INFINITY)).toBe(DEFAULT_ZOOM);
  });

  it("handles custom and reversed bounds safely", () => {
    expect(clampZoom(0.1, 0.5, 1.5)).toBe(0.5);
    expect(clampZoom(2, 0.5, 1.5)).toBe(1.5);
    expect(clampZoom(2, 1.5, 0.5)).toBe(1.5);
  });
});

describe("getDayWidth", () => {
  it("scales day width according to active scale and zoom", () => {
    expect(getDayWidth("day", 1)).toBe(BASE_DAY_WIDTH.day);
    expect(getDayWidth("week", 1)).toBe(BASE_DAY_WIDTH.week);
    expect(getDayWidth("month", 1)).toBe(BASE_DAY_WIDTH.month);
    expect(getDayWidth("day", 0.5)).toBe(20);
  });

  it("enforces a minimum width of 1px", () => {
    expect(getDayWidth("month", 0.01)).toBe(1);
    expect(getDayWidth("day", 0)).toBe(1);
  });
});

describe("countVisibleDays", () => {
  it("counts inclusive calendar days when weekends are shown", () => {
    expect(countVisibleDays("2026-06-01", "2026-06-01", false)).toBe(1);
    expect(countVisibleDays("2026-06-01", "2026-06-07", false)).toBe(7);
  });

  it("excludes Saturday and Sunday when hideWeekends is true", () => {
    // 2026-06-01 (Mon) through 2026-06-07 (Sun) -> 5 weekdays
    expect(countVisibleDays("2026-06-01", "2026-06-07", true)).toBe(5);
    // Single Saturday -> 0 visible days
    expect(countVisibleDays("2026-06-06", "2026-06-06", true)).toBe(0);
  });

  it("returns 0 for reversed date ranges", () => {
    expect(countVisibleDays("2026-06-10", "2026-06-05", false)).toBe(0);
    expect(countVisibleDays("2026-06-10", "2026-06-05", true)).toBe(0);
  });
});

describe("computeAutoFitZoom", () => {
  it("returns fallback zoom when tasks list is empty", () => {
    expect(
      computeAutoFitZoom({ tasks: [], viewportWidth: 800, scale: "day" }),
    ).toBe(DEFAULT_ZOOM);
    expect(
      computeAutoFitZoom({
        tasks: [],
        viewportWidth: 800,
        scale: "day",
        fallbackZoom: 0.75,
      }),
    ).toBe(0.75);
  });

  it("returns fallback zoom for invalid or non-positive viewport widths", () => {
    const tasks = [{ start: "2026-06-01", end: "2026-06-10" }];
    expect(computeAutoFitZoom({ tasks, viewportWidth: 0, scale: "day" })).toBe(1);
    expect(computeAutoFitZoom({ tasks, viewportWidth: -400, scale: "day" })).toBe(1);
    expect(
      computeAutoFitZoom({ tasks, viewportWidth: Number.NaN, scale: "day" }),
    ).toBe(1);
  });

  it("returns fallback zoom when duration resolves to zero visible days", () => {
    // Reversed dates without buildRange padding
    expect(
      computeAutoFitZoom({
        tasks: [{ start: "2026-06-10", end: "2026-06-05" }],
        viewportWidth: 800,
        scale: "day",
        includeRangePadding: false,
      }),
    ).toBe(1);

    // Single Saturday milestone with weekends hidden and no range padding
    expect(
      computeAutoFitZoom({
        tasks: [{ start: "2026-06-06", end: "2026-06-06" }],
        viewportWidth: 800,
        scale: "day",
        hideWeekends: true,
        includeRangePadding: false,
      }),
    ).toBe(1);
  });

  it("clamps to MAX_ZOOM for short spans", () => {
    const tasks = [{ start: "2026-06-01", end: "2026-06-01" }];
    expect(
      computeAutoFitZoom({
        tasks,
        viewportWidth: 1000,
        scale: "day",
        includeRangePadding: false,
      }),
    ).toBe(MAX_ZOOM);
    expect(
      computeAutoFitZoom({
        tasks: [{ start: "2026-06-01", end: "2026-06-20" }],
        viewportWidth: 1200,
        scale: "month",
      }),
    ).toBe(MAX_ZOOM);
  });

  it("clamps to MIN_ZOOM for very long spans", () => {
    const tasks = [{ start: "2026-01-01", end: "2027-06-30" }];
    expect(
      computeAutoFitZoom({
        tasks,
        viewportWidth: 800,
        scale: "day",
      }),
    ).toBe(MIN_ZOOM);
  });

  it("fits the full rendered buildRange inside the viewport without overflowing", () => {
    const tasks = [
      { start: "2026-06-01", end: "2026-06-10" },
      { start: "2026-06-11", end: "2026-07-01" },
    ];
    const viewportWidth = 860;
    const paddingPx = 24;
    const zoom = computeAutoFitZoom({
      tasks,
      viewportWidth,
      scale: "day",
      paddingPx,
    });

    const range = buildRange(
      tasks.map((t) => t.start),
      tasks.map((t) => t.end),
      tasks[0].start,
    );
    const renderedWidth = range.totalDays * getDayWidth("day", zoom);
    expect(zoom).toBeGreaterThanOrEqual(MIN_ZOOM);
    expect(zoom).toBeLessThanOrEqual(MAX_ZOOM);
    expect(renderedWidth).toBeLessThanOrEqual(viewportWidth - paddingPx);
  });

  it("floors zoom to 0.05 increments by default and supports continuous mode", () => {
    const tasks = [{ start: "2026-06-01", end: "2026-06-30" }]; // 30 days
    // Usable width = 700, scale=day (40px/day), 30 days -> raw = 700/1200 = 0.58333...
    expect(
      computeAutoFitZoom({
        tasks,
        viewportWidth: 700,
        scale: "day",
        includeRangePadding: false,
      }),
    ).toBe(0.55);

    const continuous = computeAutoFitZoom({
      tasks,
      viewportWidth: 700,
      scale: "day",
      includeRangePadding: false,
      step: 0,
    });
    expect(continuous).toBeCloseTo(700 / 1200, 6);
  });

  it("produces equal or higher zoom when weekends are hidden across multi-week spans", () => {
    const tasks = [{ start: "2026-06-01", end: "2026-07-15" }];
    const withWeekends = computeAutoFitZoom({
      tasks,
      viewportWidth: 900,
      scale: "day",
      hideWeekends: false,
    });
    const withoutWeekends = computeAutoFitZoom({
      tasks,
      viewportWidth: 900,
      scale: "day",
      hideWeekends: true,
    });
    expect(withoutWeekends).toBeGreaterThanOrEqual(withWeekends);
  });

  it("clamps to minZoom when padding consumes the entire viewport", () => {
    const tasks = [{ start: "2026-06-01", end: "2026-06-15" }];
    expect(
      computeAutoFitZoom({
        tasks,
        viewportWidth: 100,
        paddingPx: 120,
        scale: "day",
      }),
    ).toBe(MIN_ZOOM);
  });

  it("uses buildRange minimum 30 days for a single milestone when padding is included", () => {
    const tasks = [{ start: "2026-06-10", end: "2026-06-10" }];
    // buildRange returns totalDays=30 -> 30 * 40 = 1200px at zoom 1
    // viewportWidth=900 -> raw = 0.75 -> floored to 0.75
    expect(
      computeAutoFitZoom({
        tasks,
        viewportWidth: 900,
        scale: "day",
        includeRangePadding: true,
      }),
    ).toBe(0.75);
  });

  it("does not mutate the input tasks array", () => {
    const tasks = [
      { start: "2026-06-10", end: "2026-06-20" },
      { start: "2026-06-01", end: "2026-06-05" },
    ];
    const snapshot = tasks.map((t) => ({ ...t }));
    computeAutoFitZoom({ tasks, viewportWidth: 800, scale: "week" });
    expect(tasks).toEqual(snapshot);
  });
});

describe("computeTodayScrollLeft", () => {
  it("returns 0 for invalid dimensions or when content already fits", () => {
    expect(
      computeTodayScrollLeft({
        rangeStartISO: "2026-06-01",
        totalDays: 0,
        hideWeekends: false,
        dayWidth: 40,
        timelineOffsetX: 420,
        viewportWidth: 1000,
        contentWidth: 2000,
        today: "2026-06-10",
      }),
    ).toBe(0);

    expect(
      computeTodayScrollLeft({
        rangeStartISO: "2026-06-01",
        totalDays: 30,
        hideWeekends: false,
        dayWidth: 20,
        timelineOffsetX: 420,
        viewportWidth: 1200,
        contentWidth: 1020,
        today: "2026-06-10",
      }),
    ).toBe(0);
  });

  it("centers today inside the scroll viewport", () => {
    // rangeStart = 2026-06-01, today = 2026-06-11 (index 10)
    // dayWidth = 40, offset = 420
    // today center = 420 + 10*40 + 20 = 840
    // viewport = 600 -> scrollLeft = 840 - 300 = 540
    expect(
      computeTodayScrollLeft({
        rangeStartISO: "2026-06-01",
        totalDays: 60,
        hideWeekends: false,
        dayWidth: 40,
        timelineOffsetX: 420,
        viewportWidth: 600,
        contentWidth: 2820,
        today: "2026-06-11",
      }),
    ).toBe(540);
  });

  it("clamps to 0 when today is before the range or near the start", () => {
    expect(
      computeTodayScrollLeft({
        rangeStartISO: "2026-06-01",
        totalDays: 60,
        hideWeekends: false,
        dayWidth: 40,
        timelineOffsetX: 420,
        viewportWidth: 1000,
        contentWidth: 2820,
        today: "2026-05-01",
      }),
    ).toBe(0);

    expect(
      computeTodayScrollLeft({
        rangeStartISO: "2026-06-01",
        totalDays: 60,
        hideWeekends: false,
        dayWidth: 40,
        timelineOffsetX: 100,
        viewportWidth: 1000,
        contentWidth: 2500,
        today: "2026-06-02",
      }),
    ).toBe(0);
  });

  it("clamps to maxScroll when today is past the range end", () => {
    // maxScroll = 2820 - 1000 = 1820
    expect(
      computeTodayScrollLeft({
        rangeStartISO: "2026-06-01",
        totalDays: 60,
        hideWeekends: false,
        dayWidth: 40,
        timelineOffsetX: 420,
        viewportWidth: 1000,
        contentWidth: 2820,
        today: "2026-12-31",
      }),
    ).toBe(1820);
  });

  it("handles hidden weekends when today is a weekday or falls on a weekend", () => {
    const start = toISODate(new Date(2026, 5, 1)); // Mon 2026-06-01
    // Sat 2026-06-06 -> 5 visible weekdays before (Mon-Fri), today not visible -> boundary 5*40=200
    // absoluteCenter = 420 + 200 = 620, viewport = 400 -> scrollLeft = 420
    expect(
      computeTodayScrollLeft({
        rangeStartISO: start,
        totalDays: 30,
        hideWeekends: true,
        dayWidth: 40,
        timelineOffsetX: 420,
        viewportWidth: 400,
        contentWidth: 1400,
        today: "2026-06-06",
      }),
    ).toBe(420);

    // Mon 2026-06-08 -> 5 visible weekdays before, today visible (+20) -> 220
    // absoluteCenter = 420 + 220 = 640, viewport = 400 -> scrollLeft = 440
    expect(
      computeTodayScrollLeft({
        rangeStartISO: start,
        totalDays: 30,
        hideWeekends: true,
        dayWidth: 40,
        timelineOffsetX: 420,
        viewportWidth: 400,
        contentWidth: 1400,
        today: "2026-06-08",
      }),
    ).toBe(440);
  });
});
