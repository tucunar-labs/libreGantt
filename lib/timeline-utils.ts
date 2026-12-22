import { addDays } from "date-fns";
import { buildRange, daysBetween, fromISO, isWeekend, todayISO } from "./date-utils";
import type { Task, TimeScale } from "./types";

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 2;
export const ZOOM_STEP = 0.05;
export const DEFAULT_ZOOM = 1;

export const BASE_DAY_WIDTH: Record<TimeScale, number> = {
  day: 40,
  week: 18,
  month: 8,
};

export function clampZoom(
  zoom: number,
  minZoom = MIN_ZOOM,
  maxZoom = MAX_ZOOM,
): number {
  const low = Math.min(minZoom, maxZoom);
  const high = Math.max(minZoom, maxZoom);
  if (!Number.isFinite(zoom)) return clampZoom(DEFAULT_ZOOM, low, high);
  return Math.max(low, Math.min(high, zoom));
}

export function getDayWidth(scale: TimeScale, zoom: number): number {
  return Math.max(1, BASE_DAY_WIDTH[scale] * zoom);
}

/**
 * Counts visible days within the inclusive range [startISO, endISO].
 * Returns 0 if endISO is earlier than startISO.
 */
export function countVisibleDays(
  startISO: string,
  endISO: string,
  hideWeekends: boolean,
): number {
  const span = daysBetween(startISO, endISO);
  if (!Number.isFinite(span) || span < 0) return 0;
  if (!hideWeekends) return span + 1;

  const start = fromISO(startISO);
  let count = 0;
  for (let i = 0; i <= span; i++) {
    if (!isWeekend(addDays(start, i))) count++;
  }
  return count;
}

export interface AutoFitZoomOptions {
  /** Tasks to fit within the viewport. */
  tasks: readonly Pick<Task, "start" | "end">[];
  /** Available horizontal viewport width in pixels for the chart area. */
  viewportWidth: number;
  /** Active timeline scale. */
  scale: TimeScale;
  /** When true, weekends collapse to zero width and are excluded from span math. */
  hideWeekends?: boolean;
  /** Minimum allowed zoom factor (defaults to MIN_ZOOM = 0.25). */
  minZoom?: number;
  /** Maximum allowed zoom factor (defaults to MAX_ZOOM = 2). */
  maxZoom?: number;
  /** Horizontal inner padding to reserve in pixels (defaults to 0). */
  paddingPx?: number;
  /** Match GanttChart's buildRange padding and minimum days (defaults to true). */
  includeRangePadding?: boolean;
  /** Zoom returned when tasks are empty, zero-duration, or viewport is invalid. */
  fallbackZoom?: number;
  /** Optional step size for flooring the computed zoom (defaults to ZOOM_STEP = 0.05). Use 0 for continuous. */
  step?: number;
}

/**
 * Computes a zoom factor that fits the tasks' visible timeline inside `viewportWidth`.
 *
 * Boundary guards:
 * - Empty task list -> clamped `fallbackZoom` (default 1)
 * - Invalid / non-positive viewport width -> clamped `fallbackZoom`
 * - Zero visible days (e.g. reversed dates or weekend-only span with weekends hidden) -> clamped `fallbackZoom`
 * - Floors to `step` when `step > 0` so content does not slightly overflow
 * - Clamps to `[minZoom, maxZoom]`
 */
export function computeAutoFitZoom({
  tasks,
  viewportWidth,
  scale,
  hideWeekends = false,
  minZoom = MIN_ZOOM,
  maxZoom = MAX_ZOOM,
  paddingPx = 0,
  includeRangePadding = true,
  fallbackZoom = DEFAULT_ZOOM,
  step = ZOOM_STEP,
}: AutoFitZoomOptions): number {
  const safeFallback = clampZoom(fallbackZoom, minZoom, maxZoom);
  if (tasks.length === 0) return safeFallback;
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) return safeFallback;

  const usableWidth = viewportWidth - Math.max(0, paddingPx);
  if (usableWidth <= 0) return clampZoom(minZoom, minZoom, maxZoom);

  let visibleDays = 0;
  if (includeRangePadding) {
    const starts = tasks.map((t) => t.start);
    const ends = tasks.map((t) => t.end);
    const range = buildRange(starts, ends, starts[0]);
    if (!hideWeekends) {
      visibleDays = range.totalDays;
    } else {
      for (let i = 0; i < range.totalDays; i++) {
        if (!isWeekend(addDays(range.start, i))) visibleDays++;
      }
    }
  } else {
    let minStart = tasks[0].start;
    let maxEnd = tasks[0].end;
    for (const t of tasks) {
      if (t.start < minStart) minStart = t.start;
      if (t.end > maxEnd) maxEnd = t.end;
    }
    visibleDays = countVisibleDays(minStart, maxEnd, hideWeekends);
  }

  if (visibleDays <= 0) return safeFallback;

  const baseDayWidth = BASE_DAY_WIDTH[scale];
  const rawZoom = usableWidth / (visibleDays * baseDayWidth);
  if (!Number.isFinite(rawZoom) || rawZoom <= 0) return safeFallback;

  const rounded =
    step > 0 ? Number((Math.floor((rawZoom + 1e-9) / step) * step).toFixed(4)) : rawZoom;

  return clampZoom(rounded, minZoom, maxZoom);
}

export interface TodayScrollOptions {
  /** Timeline start date in YYYY-MM-DD (typically toISODate(range.start)). */
  rangeStartISO: string;
  /** Total calendar days in the rendered timeline range. */
  totalDays: number;
  /** When true, weekends are collapsed to zero width. */
  hideWeekends: boolean;
  /** Rendered width of one visible day column in pixels. */
  dayWidth: number;
  /** Horizontal offset inside the scroll container where the chart starts (task list panel width). */
  timelineOffsetX: number;
  /** Visible width of the horizontal scroll container (clientWidth). */
  viewportWidth: number;
  /** Total scrollable width of the horizontal scroll container (scrollWidth). */
  contentWidth: number;
  /** Override for today's ISO date YYYY-MM-DD (defaults to todayISO()). */
  today?: string;
}

/**
 * Computes the horizontal `scrollLeft` that centers `today` within the scroll container.
 * Clamps cleanly to `[0, max(0, contentWidth - viewportWidth)]`.
 */
export function computeTodayScrollLeft({
  rangeStartISO,
  totalDays,
  hideWeekends,
  dayWidth,
  timelineOffsetX,
  viewportWidth,
  contentWidth,
  today = todayISO(),
}: TodayScrollOptions): number {
  if (
    totalDays <= 0 ||
    !Number.isFinite(dayWidth) ||
    dayWidth <= 0 ||
    !Number.isFinite(viewportWidth) ||
    viewportWidth <= 0 ||
    !Number.isFinite(contentWidth)
  ) {
    return 0;
  }

  const maxScroll = Math.max(0, contentWidth - viewportWidth);
  if (maxScroll === 0) return 0;

  const todayIdx = daysBetween(rangeStartISO, today);
  if (todayIdx < 0) return 0;
  if (todayIdx >= totalDays) return maxScroll;

  const rangeStart = fromISO(rangeStartISO);
  let visibleBefore = 0;
  for (let i = 0; i < todayIdx; i++) {
    if (!hideWeekends || !isWeekend(addDays(rangeStart, i))) {
      visibleBefore++;
    }
  }
  const todayVisible = !hideWeekends || !isWeekend(addDays(rangeStart, todayIdx));
  const todayCenterOffset =
    visibleBefore * dayWidth + (todayVisible ? dayWidth / 2 : 0);
  const absoluteCenterX = timelineOffsetX + todayCenterOffset;
  const rawScroll = absoluteCenterX - viewportWidth / 2;

  return Math.max(0, Math.min(maxScroll, Math.round(rawScroll)));
}
