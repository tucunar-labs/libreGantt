"use client";

import { create } from "zustand";
import { persist, createJSONStorage, type StateStorage } from "zustand/middleware";
import type { GanttData, Task, TaskId, Project, TimeScale } from "./types";
import { TASK_COLORS } from "./types";
import { createSampleData } from "./sample-data";
import { todayISO } from "./date-utils";
import { clampZoom } from "./timeline-utils";
import {
  createHistoryState,
  pushHistory,
  redoHistory,
  undoHistory,
  type HistoryState,
} from "./history";
import {
  filterTaskOrder,
  isFilterActive,
  type StatusFilter,
} from "./filter-tasks";
import { wouldCreateDependencyCycle } from "./dependency-graph";
import { duplicateTaskTree, shiftTaskDates } from "./date-shift";
import type { ProjectSettings } from "./json-io";

export type AddDependencyResult =
  | { ok: true }
  | { ok: false; reason: "self" | "missing" | "duplicate" | "cycle" };

let persistSuppressed = false;

/** Temporarily block writes to localStorage (used while viewing a shared read-only link). */
export function setPersistSuppressed(suppressed: boolean): void {
  persistSuppressed = suppressed;
}

const safeStorage: StateStorage = {
  getItem: (name) => localStorage.getItem(name),
  setItem: (name, value) => {
    if (persistSuppressed) return;
    localStorage.setItem(name, value);
  },
  removeItem: (name) => {
    if (persistSuppressed) return;
    localStorage.removeItem(name);
  },
};

interface State extends GanttData {
  selectedId: TaskId | null;
  readOnly: boolean;
  scale: TimeScale;
  showDependencies: boolean;
  showWeekends: boolean;
  showToday: boolean;
  showCriticalPath: boolean;
  labelMode: "in" | "out" | "off";
  columnWidths: { date: number; dur: number; budget: number; pct: number };
  fontScale: number;
  zoom: number;
  searchQuery: string;
  statusFilter: StatusFilter;
  history: HistoryState;
}

interface Actions {
  setProject: (patch: Partial<Project>) => void;
  addTask: (parentId?: TaskId | null) => TaskId;
  updateTask: (id: TaskId, patch: Partial<Task>) => void;
  deleteTask: (id: TaskId) => void;
  duplicateTask: (id: TaskId) => TaskId | null;
  shiftTask: (id: TaskId, deltaDays: number, includeDescendants?: boolean) => void;
  moveRow: (id: TaskId, dir: -1 | 1) => void;
  indent: (id: TaskId) => void;
  outdent: (id: TaskId) => void;
  toggleCollapse: (id: TaskId) => void;
  select: (id: TaskId | null) => void;
  setScale: (s: TimeScale) => void;
  setShowDependencies: (v: boolean) => void;
  setShowWeekends: (v: boolean) => void;
  setShowToday: (v: boolean) => void;
  setShowCriticalPath: (v: boolean) => void;
  cycleLabelMode: () => void;
  setColumnWidth: (col: "date" | "dur" | "budget" | "pct", w: number) => void;
  setFontScale: (n: number) => void;
  setZoom: (n: number) => void;
  setSearchQuery: (q: string) => void;
  setStatusFilter: (f: StatusFilter) => void;
  clearFilters: () => void;
  addDependency: (from: TaskId, to: TaskId) => AddDependencyResult;
  removeDependency: (from: TaskId, to: TaskId) => void;
  loadData: (data: GanttData, settings?: ProjectSettings) => void;
  reset: () => void;
  /** Wipe everything and start fresh from a chosen date. */
  restartFromDate: (startDate: string, projectName?: string) => void;
  undo: () => void;
  redo: () => void;
}

const initial: GanttData = createSampleData();

function uid(): string {
  return "t-" + Math.random().toString(36).slice(2, 9);
}

function recordHistory(s: State): HistoryState {
  return pushHistory(s.history, {
    project: s.project,
    tasks: s.tasks,
    order: s.order,
  });
}

function hasObjectChanges<T extends object>(prev: T, patch: Partial<T>): boolean {
  for (const key of Object.keys(patch) as (keyof T)[]) {
    const nextVal = patch[key];
    const prevVal = prev[key];
    if (Array.isArray(prevVal) && Array.isArray(nextVal)) {
      if (
        prevVal.length !== nextVal.length ||
        prevVal.some((v, i) => !Object.is(v, nextVal[i]))
      ) {
        return true;
      }
    } else if (!Object.is(prevVal, nextVal)) {
      return true;
    }
  }
  return false;
}

export const useStore = create<State & Actions>()(
  persist(
    (set, get) => ({
      ...initial,
      selectedId: null,
      readOnly: false,
      scale: "day",
      showDependencies: true,
      showWeekends: true,
      showToday: true,
      showCriticalPath: false,
      labelMode: "in",
      columnWidths: { date: 42, dur: 32, budget: 96, pct: 36 },
      fontScale: 1,
      zoom: 1,
      searchQuery: "",
      statusFilter: "all",
      history: createHistoryState(),

      setProject: (patch) =>
        set((s) => {
          if (!hasObjectChanges(s.project, patch)) return {};
          return {
            project: { ...s.project, ...patch },
            history: recordHistory(s),
          };
        }),

      addTask: (parentId = null) => {
        const id = uid();
        const t = todayISO();
        const existingCount = get().tasks.length;
        const color = TASK_COLORS[existingCount % TASK_COLORS.length];
        const newTask: Task = {
          id,
          name: "Nueva tarea",
          start: t,
          end: t,
          progress: 0,
          parentId: parentId ?? null,
          dependencies: [],
          color,
        };
        set((s) => {
          // Insert after parent (or its last descendant), else at end
          let insertIdx = s.order.length;
          if (parentId) {
            const parentIdx = s.order.indexOf(parentId);
            if (parentIdx !== -1) {
              insertIdx = parentIdx + 1;
              // skip past existing children
              while (
                insertIdx < s.order.length &&
                isDescendantOf(s.tasks, s.order[insertIdx], parentId)
              ) {
                insertIdx++;
              }
            }
          }
          const order = [...s.order];
          order.splice(insertIdx, 0, id);
          return {
            tasks: [...s.tasks, newTask],
            order,
            selectedId: id,
            history: recordHistory(s),
          };
        });
        return id;
      },

      updateTask: (id, patch) =>
        set((s) => {
          const target = s.tasks.find((t) => t.id === id);
          if (!target) return {};
          let nextPatch = patch;
          if (patch.dependencies !== undefined) {
            const prevDeps = new Set(target.dependencies);
            const seenNew = new Set<TaskId>();
            const safeDeps: TaskId[] = [];
            let rejected = false;
            for (const depId of patch.dependencies) {
              if (prevDeps.has(depId)) {
                safeDeps.push(depId);
                continue;
              }
              if (seenNew.has(depId)) {
                rejected = true;
                continue;
              }
              if (wouldCreateDependencyCycle(s.tasks, id, depId)) {
                rejected = true;
                continue;
              }
              seenNew.add(depId);
              safeDeps.push(depId);
            }
            if (rejected) {
              nextPatch = { ...patch, dependencies: safeDeps };
            }
          }
          if (!hasObjectChanges(target, nextPatch)) return {};
          return {
            tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...nextPatch } : t)),
            history: recordHistory(s),
          };
        }),

      deleteTask: (id) =>
        set((s) => {
          if (!s.tasks.some((t) => t.id === id)) return {};
          const toRemove = new Set<TaskId>([id]);
          // cascade descendants
          let changed = true;
          while (changed) {
            changed = false;
            for (const t of s.tasks) {
              if (t.parentId && toRemove.has(t.parentId) && !toRemove.has(t.id)) {
                toRemove.add(t.id);
                changed = true;
              }
            }
          }
          return {
            tasks: s.tasks
              .filter((t) => !toRemove.has(t.id))
              .map((t) => ({
                ...t,
                dependencies: t.dependencies.filter((d) => !toRemove.has(d)),
              })),
            order: s.order.filter((x) => !toRemove.has(x)),
            selectedId: s.selectedId && toRemove.has(s.selectedId) ? null : s.selectedId,
            history: recordHistory(s),
          };
        }),

      duplicateTask: (id) => {
        let createdRootId: TaskId | null = null;
        set((s) => {
          if (!s.tasks.some((t) => t.id === id)) return {};
          const cloned = duplicateTaskTree(s.tasks, id, uid);
          if (!cloned.rootId || cloned.tasks.length === 0) return {};
          createdRootId = cloned.rootId;

          const copies = cloned.tasks.map((t) =>
            t.id === cloned.rootId ? { ...t, name: `${t.name} (copia)` } : t,
          );
          const subtreeSourceIds = new Set<TaskId>(cloned.idMap.keys());

          // Preserve original visual row order from s.order for cloned tasks
          const orderedCloneIds: TaskId[] = [];
          const placed = new Set<TaskId>();
          for (const origId of s.order) {
            if (subtreeSourceIds.has(origId)) {
              const mapped = cloned.idMap.get(origId)!;
              orderedCloneIds.push(mapped);
              placed.add(mapped);
            }
          }
          for (const copy of copies) {
            if (!placed.has(copy.id)) orderedCloneIds.push(copy.id);
          }

          // Insert immediately after the original task and its contiguous descendants
          let insertIdx = s.order.length;
          const srcIdx = s.order.indexOf(id);
          if (srcIdx !== -1) {
            insertIdx = srcIdx + 1;
            while (
              insertIdx < s.order.length &&
              subtreeSourceIds.has(s.order[insertIdx])
            ) {
              insertIdx++;
            }
          }

          const order = [...s.order];
          order.splice(insertIdx, 0, ...orderedCloneIds);
          return {
            tasks: [...s.tasks, ...copies],
            order,
            history: recordHistory(s),
          };
        });
        return createdRootId;
      },

      shiftTask: (id, deltaDays, includeDescendants = true) =>
        set((s) => {
          if (!Number.isFinite(deltaDays) || Math.trunc(deltaDays) === 0) {
            return {};
          }
          if (!s.tasks.some((t) => t.id === id)) return {};
          const tasks = shiftTaskDates(s.tasks, id, deltaDays, includeDescendants);
          if (tasks.every((t, i) => t === s.tasks[i])) return {};
          return {
            tasks,
            history: recordHistory(s),
          };
        }),

      moveRow: (id, dir) =>
        set((s) => {
          const idx = s.order.indexOf(id);
          if (idx === -1) return {};
          const target = idx + dir;
          if (target < 0 || target >= s.order.length) return {};
          const order = [...s.order];
          [order[idx], order[target]] = [order[target], order[idx]];
          return { order, history: recordHistory(s) };
        }),

      indent: (id) =>
        set((s) => {
          const idx = s.order.indexOf(id);
          if (idx <= 0) return {};
          const prevId = s.order[idx - 1];
          // can only indent under a sibling at same parent
          const me = s.tasks.find((t) => t.id === id);
          const prev = s.tasks.find((t) => t.id === prevId);
          if (!me || !prev) return {};
          if (me.parentId !== prev.parentId) return {};
          return {
            tasks: s.tasks.map((t) =>
              t.id === id ? { ...t, parentId: prevId } : t,
            ),
            history: recordHistory(s),
          };
        }),

      outdent: (id) =>
        set((s) => {
          const me = s.tasks.find((t) => t.id === id);
          if (!me || !me.parentId) return {};
          const parent = s.tasks.find((t) => t.id === me.parentId);
          if (!parent) return {};
          return {
            tasks: s.tasks.map((t) =>
              t.id === id ? { ...t, parentId: parent.parentId } : t,
            ),
            history: recordHistory(s),
          };
        }),

      toggleCollapse: (id) =>
        set((s) => ({
          tasks: s.tasks.map((t) =>
            t.id === id ? { ...t, collapsed: !t.collapsed } : t,
          ),
        })),

      select: (id) => set({ selectedId: id }),
      setScale: (s) => set({ scale: s }),
      setShowDependencies: (v) => set({ showDependencies: v }),
      setShowWeekends: (v) => set({ showWeekends: v }),
      setShowToday: (v) => set({ showToday: v }),
      setShowCriticalPath: (v) => set({ showCriticalPath: v }),
      cycleLabelMode: () =>
        set((s) => ({
          labelMode:
            s.labelMode === "in" ? "out" : s.labelMode === "out" ? "off" : "in",
        })),
      setColumnWidth: (col, w) =>
        set((s) => ({
          columnWidths: {
            ...s.columnWidths,
            [col]: Math.max(20, Math.min(240, Math.round(w))),
          },
        })),
      setFontScale: (n) => set({ fontScale: Math.min(1.5, Math.max(0.8, n)) }),
      setZoom: (n) => set({ zoom: clampZoom(n) }),
      setSearchQuery: (q) => set({ searchQuery: q }),
      setStatusFilter: (f) => set({ statusFilter: f }),
      clearFilters: () => set({ searchQuery: "", statusFilter: "all" }),

      addDependency: (from, to) => {
        let result: AddDependencyResult = { ok: true };
        set((s) => {
          if (from === to) {
            result = { ok: false, reason: "self" };
            return {};
          }
          const target = s.tasks.find((t) => t.id === to);
          const source = s.tasks.find((t) => t.id === from);
          if (!target || !source) {
            result = { ok: false, reason: "missing" };
            return {};
          }
          if (target.dependencies.includes(from)) {
            result = { ok: false, reason: "duplicate" };
            return {};
          }
          if (wouldCreateDependencyCycle(s.tasks, to, from)) {
            result = { ok: false, reason: "cycle" };
            return {};
          }
          return {
            tasks: s.tasks.map((t) =>
              t.id === to
                ? { ...t, dependencies: [...t.dependencies, from] }
                : t,
            ),
            history: recordHistory(s),
          };
        });
        return result;
      },

      removeDependency: (from, to) =>
        set((s) => {
          const target = s.tasks.find((t) => t.id === to);
          if (!target || !target.dependencies.includes(from)) return {};
          return {
            tasks: s.tasks.map((t) =>
              t.id === to
                ? { ...t, dependencies: t.dependencies.filter((d) => d !== from) }
                : t,
            ),
            history: recordHistory(s),
          };
        }),

      loadData: (data, settings) =>
        set((s) => ({
          project: data.project,
          tasks: data.tasks,
          order: data.order ?? data.tasks.map((t) => t.id),
          selectedId: null,
          searchQuery: "",
          statusFilter: "all",
          history: recordHistory(s),
          ...(settings?.scale !== undefined ? { scale: settings.scale } : {}),
          ...(settings?.showDependencies !== undefined
            ? { showDependencies: settings.showDependencies }
            : {}),
          ...(settings?.showWeekends !== undefined
            ? { showWeekends: settings.showWeekends }
            : {}),
          ...(settings?.showToday !== undefined ? { showToday: settings.showToday } : {}),
          ...(settings?.showCriticalPath !== undefined
            ? { showCriticalPath: settings.showCriticalPath }
            : {}),
          ...(settings?.labelMode !== undefined ? { labelMode: settings.labelMode } : {}),
          ...(settings?.columnWidths !== undefined
            ? {
                columnWidths: {
                  date: clampColumnWidth(settings.columnWidths.date),
                  dur: clampColumnWidth(settings.columnWidths.dur),
                  budget: clampColumnWidth(settings.columnWidths.budget),
                  pct: clampColumnWidth(settings.columnWidths.pct),
                },
              }
            : {}),
          ...(settings?.fontScale !== undefined
            ? { fontScale: Math.min(1.5, Math.max(0.8, settings.fontScale)) }
            : {}),
          ...(settings?.zoom !== undefined ? { zoom: clampZoom(settings.zoom) } : {}),
        })),

      reset: () => {
        const fresh = createSampleData();
        set((s) => ({
          project: fresh.project,
          tasks: fresh.tasks,
          order: fresh.order,
          selectedId: null,
          searchQuery: "",
          statusFilter: "all",
          history: recordHistory(s),
        }));
      },

      restartFromDate: (startDate, projectName) => {
        const seedId = "t-" + Math.random().toString(36).slice(2, 9);
        set((s) => ({
          project: {
            name: projectName ?? s.project.name,
            description: s.project.description,
            startDate,
          },
          tasks: [
            {
              id: seedId,
              name: "Primera tarea",
              start: startDate,
              end: startDate,
              progress: 0,
              parentId: null,
              dependencies: [],
            },
          ],
          order: [seedId],
          selectedId: null,
          searchQuery: "",
          statusFilter: "all",
          history: recordHistory(s),
        }));
      },

      undo: () =>
        set((s) => {
          if (s.readOnly) return {};
          const res = undoHistory(s.history, {
            project: s.project,
            tasks: s.tasks,
            order: s.order,
          });
          if (!res) return {};
          const selectedExists =
            s.selectedId !== null &&
            res.snapshot.tasks.some((t) => t.id === s.selectedId);
          return {
            project: res.snapshot.project,
            tasks: res.snapshot.tasks,
            order: res.snapshot.order,
            history: res.history,
            selectedId: selectedExists ? s.selectedId : null,
          };
        }),

      redo: () =>
        set((s) => {
          if (s.readOnly) return {};
          const res = redoHistory(s.history, {
            project: s.project,
            tasks: s.tasks,
            order: s.order,
          });
          if (!res) return {};
          const selectedExists =
            s.selectedId !== null &&
            res.snapshot.tasks.some((t) => t.id === s.selectedId);
          return {
            project: res.snapshot.project,
            tasks: res.snapshot.tasks,
            order: res.snapshot.order,
            history: res.history,
            selectedId: selectedExists ? s.selectedId : null,
          };
        }),
    }),
    {
      name: "gantt-app-v1",
      storage: createJSONStorage(() => safeStorage),
      partialize: (s) => ({
        project: s.project,
        tasks: s.tasks,
        order: s.order,
        scale: s.scale,
        showDependencies: s.showDependencies,
        showWeekends: s.showWeekends,
        showToday: s.showToday,
        showCriticalPath: s.showCriticalPath,
        labelMode: s.labelMode,
        columnWidths: s.columnWidths,
        fontScale: s.fontScale,
        zoom: s.zoom,
      }),
    },
  ),
);

function isDescendantOf(tasks: Task[], id: TaskId, ancestor: TaskId): boolean {
  let cur = tasks.find((t) => t.id === id);
  while (cur && cur.parentId) {
    if (cur.parentId === ancestor) return true;
    cur = tasks.find((t) => t.id === cur!.parentId);
  }
  return false;
}

/** Visible tasks honoring active search/status filters (or collapsed parents when unfiltered) */
export function selectVisibleOrder(state: State): TaskId[] {
  if (isFilterActive(state.searchQuery, state.statusFilter)) {
    return filterTaskOrder(
      state.tasks,
      state.order,
      state.searchQuery,
      state.statusFilter,
    );
  }
  const collapsed = new Set(
    state.tasks.filter((t) => t.collapsed).map((t) => t.id),
  );
  const out: TaskId[] = [];
  for (const id of state.order) {
    const t = state.tasks.find((x) => x.id === id);
    if (!t) continue;
    let cur: Task | undefined = t;
    let hidden = false;
    while (cur && cur.parentId) {
      if (collapsed.has(cur.parentId)) {
        hidden = true;
        break;
      }
      cur = state.tasks.find((x) => x.id === cur!.parentId);
    }
    if (!hidden) out.push(id);
  }
  return out;
}

/** Get depth of a task in the hierarchy (0-based) */
export function getDepth(tasks: Task[], id: TaskId): number {
  let depth = 0;
  let cur = tasks.find((t) => t.id === id);
  while (cur && cur.parentId) {
    depth++;
    cur = tasks.find((t) => t.id === cur!.parentId);
  }
  return depth;
}

export function hasChildren(tasks: Task[], id: TaskId): boolean {
  return tasks.some((t) => t.parentId === id);
}

/** Recompute group bounds from children (returns possibly-modified task list) */
export function computeGroupBounds(tasks: Task[]): Task[] {
  const childMap = new Map<TaskId, Task[]>();
  for (const t of tasks) {
    if (t.parentId) {
      const list = childMap.get(t.parentId) ?? [];
      list.push(t);
      childMap.set(t.parentId, list);
    }
  }
  // For groups, derive start/end/progress from children
  return tasks.map((t) => {
    const children = childMap.get(t.id);
    if (!children || children.length === 0) return t;
    const start = children.reduce((m, c) => (c.start < m ? c.start : m), children[0].start);
    const end = children.reduce((m, c) => (c.end > m ? c.end : m), children[0].end);
    // weighted progress by duration
    const totalDays = children.reduce((s, c) => s + Math.max(1, daysBetween(c.start, c.end) + 1), 0);
    const done = children.reduce(
      (s, c) => s + (Math.max(1, daysBetween(c.start, c.end) + 1) * c.progress) / 100,
      0,
    );
    const progress = totalDays > 0 ? Math.round((done / totalDays) * 100) : 0;
    return { ...t, start, end, progress };
  });
}

/** Sum of all descendants' budgets (recursive). Returns undefined if no descendant has a budget. */
export function rolledUpBudget(tasks: Task[], id: TaskId): number | undefined {
  const childMap = new Map<TaskId, Task[]>();
  for (const t of tasks) {
    if (t.parentId) {
      const list = childMap.get(t.parentId) ?? [];
      list.push(t);
      childMap.set(t.parentId, list);
    }
  }
  let total = 0;
  let found = false;
  const walk = (taskId: TaskId) => {
    const kids = childMap.get(taskId);
    if (!kids || kids.length === 0) return;
    for (const k of kids) {
      const grand = childMap.get(k.id);
      if (grand && grand.length > 0) {
        walk(k.id);
      } else if (typeof k.budget === "number") {
        total += k.budget;
        found = true;
      }
    }
  };
  walk(id);
  return found ? total : undefined;
}

function clampColumnWidth(w: number): number {
  return Math.max(20, Math.min(240, Math.round(w)));
}

function daysBetween(a: string, b: string): number {
  // local helper to avoid circular import
  const da = new Date(a + "T00:00:00");
  const db = new Date(b + "T00:00:00");
  return Math.round((db.getTime() - da.getTime()) / 86400000);
}
