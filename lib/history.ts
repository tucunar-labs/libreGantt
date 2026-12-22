import type { GanttData } from "./types";

export const MAX_HISTORY = 50;

export type HistorySnapshot = GanttData;

export interface HistoryState {
  past: HistorySnapshot[];
  future: HistorySnapshot[];
}

export interface HistoryTransition {
  history: HistoryState;
  snapshot: HistorySnapshot;
}

export function createHistoryState(): HistoryState {
  return { past: [], future: [] };
}

export function cloneSnapshot(data: GanttData): HistorySnapshot {
  return {
    project: { ...data.project },
    tasks: data.tasks.map((t) => ({
      ...t,
      dependencies: [...t.dependencies],
    })),
    order: [...data.order],
  };
}

export function pushHistory(
  history: HistoryState,
  current: GanttData,
  max: number = MAX_HISTORY,
): HistoryState {
  if (max <= 0) {
    return { past: [], future: [] };
  }
  const past = [...history.past, cloneSnapshot(current)];
  const boundedPast = past.length > max ? past.slice(past.length - max) : past;
  return {
    past: boundedPast,
    future: [],
  };
}

export function undoHistory(
  history: HistoryState,
  current: GanttData,
  max: number = MAX_HISTORY,
): HistoryTransition | null {
  if (history.past.length === 0) return null;
  const previous = history.past[history.past.length - 1];
  const past = history.past.slice(0, -1);
  const rawFuture =
    max > 0 ? [...history.future, cloneSnapshot(current)] : [];
  const future =
    rawFuture.length > max ? rawFuture.slice(rawFuture.length - max) : rawFuture;
  return {
    history: { past, future },
    snapshot: cloneSnapshot(previous),
  };
}

export function redoHistory(
  history: HistoryState,
  current: GanttData,
  max: number = MAX_HISTORY,
): HistoryTransition | null {
  if (history.future.length === 0) return null;
  const next = history.future[history.future.length - 1];
  const future = history.future.slice(0, -1);
  const rawPast = max > 0 ? [...history.past, cloneSnapshot(current)] : [];
  const past =
    rawPast.length > max ? rawPast.slice(rawPast.length - max) : rawPast;
  return {
    history: { past, future },
    snapshot: cloneSnapshot(next),
  };
}

export function canUndo(history: HistoryState): boolean {
  return history.past.length > 0;
}

export function canRedo(history: HistoryState): boolean {
  return history.future.length > 0;
}
