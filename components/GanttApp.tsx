"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Resizable } from "re-resizable";
import { AlertTriangle, Calendar, CopyPlus, Eye, Search, Wallet, X } from "lucide-react";
import clsx from "clsx";
import { useShallow } from "zustand/react/shallow";
import { useStore, selectVisibleOrder, setPersistSuppressed, computeGroupBounds } from "@/lib/store";
import { createHistoryState } from "@/lib/history";
import { isFilterActive, type StatusFilter } from "@/lib/filter-tasks";
import { computeProjectStats } from "@/lib/project-stats";
import {
  getAdjacentTaskId,
  isEditableTarget,
  resolveTimelineShortcut,
} from "@/lib/keyboard-nav";
import {
  computeAutoFitZoom,
  computeTodayScrollLeft,
  getDayWidth,
} from "@/lib/timeline-utils";
import type { GanttData } from "@/lib/types";
import { decodeSharePayload, extractShareHash } from "@/lib/share";
import Toolbar from "./Toolbar";
import TaskTable from "./TaskTable";
import GanttChart from "./GanttChart";
import TaskDialog from "./TaskDialog";
import RestartDialog from "./RestartDialog";
import ExportMermaidDialog from "./ExportMermaidDialog";
import ImportMermaidDialog from "./ImportMermaidDialog";
import ShareDialog from "./ShareDialog";
import KeyboardShortcutsDialog from "./KeyboardShortcutsDialog";
import LanguageSwitch from "./LanguageSwitch";
import { buildRange, format, fromISO, toISODate } from "@/lib/date-utils";
import { useT } from "@/lib/i18n";

const TASK_LIST_DEFAULT = 420;
const TASK_LIST_MIN = 280;
const TASK_LIST_MAX = 900;
const TASK_LIST_W_KEY = "gantt-task-list-w";
const BASE_ROW_H = 36;
const BASE_FONT_PX = 14;

export default function GanttApp() {
  const fontScale = useStore((s) => s.fontScale);
  const readOnly = useStore((s) => s.readOnly);
  const t = useT();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [restartOpen, setRestartOpen] = useState(false);
  const [mermaidFile, setMermaidFile] = useState<string | null>(null);
  const [importMermaidOpen, setImportMermaidOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [shareError, setShareError] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [taskListW, setTaskListW] = useState(TASK_LIST_DEFAULT);
  const mainScrollRef = useRef<HTMLElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const localBackupRef = useRef<GanttData | null>(null);
  const taskListWRef = useRef(taskListW);
  taskListWRef.current = taskListW;

  const scrollTimelineTo = (left: number) => {
    const el = mainScrollRef.current;
    if (!el) return;
    if (typeof el.scrollTo === "function") {
      el.scrollTo({ left, behavior: "smooth" });
    } else {
      el.scrollLeft = left;
    }
  };

  const handleJumpToToday = () => {
    const el = mainScrollRef.current;
    if (!el) return;
    const state = useStore.getState();
    const tasks = computeGroupBounds(state.tasks);
    const range = buildRange(
      tasks.map((task) => task.start),
      tasks.map((task) => task.end),
      state.project.startDate,
    );
    const dayWidth = getDayWidth(state.scale, state.zoom);
    const targetLeft = computeTodayScrollLeft({
      rangeStartISO: toISODate(range.start),
      totalDays: range.totalDays,
      hideWeekends: !state.showWeekends,
      dayWidth,
      timelineOffsetX: taskListWRef.current,
      viewportWidth: el.clientWidth,
      contentWidth: el.scrollWidth,
    });
    scrollTimelineTo(targetLeft);
  };

  const handleAutoFit = () => {
    const el = mainScrollRef.current;
    if (!el) return;
    const state = useStore.getState();
    const tasks = computeGroupBounds(state.tasks);
    const availableWidth =
      el.clientWidth > taskListWRef.current
        ? el.clientWidth - taskListWRef.current
        : el.clientWidth;
    const nextZoom = computeAutoFitZoom({
      tasks,
      viewportWidth: availableWidth,
      scale: state.scale,
      hideWeekends: !state.showWeekends,
      paddingPx: 24,
    });
    state.setZoom(nextZoom);
    scrollTimelineTo(0);
  };

  const timelineActionsRef = useRef({ handleJumpToToday, handleAutoFit });
  timelineActionsRef.current = { handleJumpToToday, handleAutoFit };

  useEffect(() => {
    if (useStore.persist.hasHydrated()) {
      setHydrated(true);
      return;
    }
    const unsub = useStore.persist.onFinishHydration(() => setHydrated(true));
    return unsub;
  }, []);

  useEffect(() => {
    const saved = localStorage.getItem(TASK_LIST_W_KEY);
    if (saved) {
      const n = parseInt(saved, 10);
      if (!Number.isNaN(n)) setTaskListW(clampTaskListW(n));
    }
  }, []);

  useEffect(() => {
    if (!hydrated) return;

    const applyHash = async () => {
      const encoded = extractShareHash(window.location.hash);
      if (!encoded) return;
      const decoded = await decodeSharePayload(encoded);
      if (!decoded) {
        setShareError(true);
        return;
      }
      setShareError(false);
      if (!localBackupRef.current) {
        const cur = useStore.getState();
        localBackupRef.current = {
          project: cur.project,
          tasks: cur.tasks,
          order: cur.order,
        };
      }
      setPersistSuppressed(true);
      setEditingId(null);
      useStore.setState({
        project: decoded.project,
        tasks: decoded.tasks,
        order: decoded.order,
        selectedId: null,
        readOnly: true,
      });
    };

    applyHash();
    window.addEventListener("hashchange", applyHash);
    return () => {
      window.removeEventListener("hashchange", applyHash);
      setPersistSuppressed(false);
    };
  }, [hydrated]);

  const hasOtherModal = Boolean(
    editingId || restartOpen || mermaidFile || importMermaidOpen || shareOpen,
  );
  const modalStateRef = useRef({ hasOtherModal, shortcutsOpen });
  modalStateRef.current = { hasOtherModal, shortcutsOpen };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;

      const state = useStore.getState();

      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        if (state.readOnly) return;
        const key = e.key.toLowerCase();
        if (key === "z") {
          e.preventDefault();
          if (e.shiftKey) {
            state.redo();
          } else {
            state.undo();
          }
        } else if (key === "y" && !e.shiftKey) {
          e.preventDefault();
          state.redo();
        }
        return;
      }

      if (e.altKey) return;

      const { hasOtherModal: otherOpen, shortcutsOpen: helpOpen } =
        modalStateRef.current;

      if (e.key === "?") {
        if (otherOpen) return;
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
        return;
      }

      if (otherOpen || helpOpen) return;

      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        if (e.shiftKey) return;
        const visible = selectVisibleOrder(state);
        const nextId = getAdjacentTaskId(
          visible,
          state.selectedId,
          e.key === "ArrowUp" ? "up" : "down",
        );
        if (nextId !== null) {
          e.preventDefault();
          state.select(nextId);
        }
        return;
      }

      if (e.key === "Delete" || e.key === "Backspace") {
        if (!state.readOnly && state.selectedId !== null) {
          e.preventDefault();
          state.deleteTask(state.selectedId);
        }
        return;
      }

      if (e.key === "Escape") {
        if (state.selectedId !== null) {
          e.preventDefault();
          state.select(null);
        }
        return;
      }

      if (e.key === "/") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      const timelineAction = resolveTimelineShortcut(e, {
        modalOpen: otherOpen || helpOpen,
      });
      if (timelineAction === "jump-today") {
        e.preventDefault();
        timelineActionsRef.current.handleJumpToToday();
      } else if (timelineAction === "auto-fit") {
        e.preventDefault();
        timelineActionsRef.current.handleAutoFit();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const clearShareHash = () => {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  };

  const handleMakeEditableCopy = () => {
    const cur = useStore.getState();
    localBackupRef.current = null;
    setPersistSuppressed(false);
    useStore.setState({
      readOnly: false,
      project: cur.project,
      tasks: cur.tasks,
      order: cur.order,
      history: createHistoryState(),
    });
    clearShareHash();
  };

  const handleExitSharedView = () => {
    const backup = localBackupRef.current;
    localBackupRef.current = null;
    setPersistSuppressed(false);
    if (backup) {
      useStore.setState({
        project: backup.project,
        tasks: backup.tasks,
        order: backup.order,
        selectedId: null,
        readOnly: false,
      });
    } else {
      useStore.setState({ readOnly: false });
    }
    clearShareHash();
  };

  const handleEdit = (id: string) => {
    if (readOnly) return;
    setEditingId(id);
  };

  const updateTaskListW = (w: number) => {
    const next = clampTaskListW(w);
    setTaskListW(next);
    localStorage.setItem(TASK_LIST_W_KEY, String(next));
  };

  const rowHeight = Math.round(BASE_ROW_H * Math.max(1, fontScale));

  if (!hydrated) {
    return (
      <div className="min-h-screen flex items-center justify-center text-ink-muted text-sm font-mono">
        {t.loading}
      </div>
    );
  }

  return (
    <div
      className="min-h-screen flex flex-col"
      style={{ fontSize: `${BASE_FONT_PX * fontScale}px` }}
    >
      <Toolbar
        exportRef={exportRef}
        onRestartClick={() => setRestartOpen(true)}
        onMermaidClick={(filename) => setMermaidFile(filename)}
        onImportMermaidClick={() => setImportMermaidOpen(true)}
        onShareClick={() => setShareOpen(true)}
        onShortcutsClick={() => setShortcutsOpen(true)}
        onJumpToToday={handleJumpToToday}
        onAutoFit={handleAutoFit}
      />

      <TaskFilterBar searchInputRef={searchInputRef} />

      {readOnly && (
        <div
          className="px-5 py-2 bg-marine-soft/50 border-b border-marine/20 flex items-center justify-between gap-3 flex-wrap text-xs"
          data-no-export="true"
        >
          <div className="flex items-center gap-2 text-ink">
            <Eye size={14} className="text-marine shrink-0" />
            <span>{t.share_readonly_banner}</span>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={handleMakeEditableCopy} className="btn py-1 text-xs btn-primary">
              <CopyPlus size={13} />
              {t.share_make_copy}
            </button>
            <button onClick={handleExitSharedView} className="btn py-1 text-xs">
              {t.share_exit}
            </button>
          </div>
        </div>
      )}

      {shareError && (
        <div
          className="px-5 py-2 bg-accent/10 border-b border-accent/30 flex items-center justify-between gap-3 text-xs"
          data-no-export="true"
        >
          <div className="flex items-center gap-2 text-ink-soft">
            <AlertTriangle size={14} className="text-accent shrink-0" />
            <span>{t.share_invalid}</span>
          </div>
          <button
            onClick={() => {
              setShareError(false);
              clearShareHash();
            }}
            className="btn btn-icon btn-ghost"
            aria-label={t.dismiss}
          >
            <X size={14} />
          </button>
        </div>
      )}

      <main ref={mainScrollRef} className="flex-1 overflow-x-auto gantt-scroll">
        <div
          ref={exportRef}
          className="bg-paper relative"
          style={{ display: "inline-flex", flexDirection: "column", minWidth: "100%" }}
        >
          <ExportHeader />
          <div className="flex relative">
            <Resizable
              size={{ width: taskListW, height: "auto" }}
              minWidth={TASK_LIST_MIN}
              maxWidth={TASK_LIST_MAX}
              enable={{ right: true }}
              onResizeStop={(_e, _dir, _ref, d) => updateTaskListW(taskListW + d.width)}
              handleClasses={{ right: "gantt-resize-handle" }}
              handleStyles={{ right: { width: 6, right: -3, cursor: "col-resize" } }}
              className="shrink-0 gantt-task-list-panel"
            >
              <TaskTable rowHeight={rowHeight} width={taskListW} onEdit={handleEdit} />
            </Resizable>
            <GanttChart rowHeight={rowHeight} onEdit={handleEdit} />
          </div>
        </div>
      </main>

      {editingId && !readOnly && <TaskDialog id={editingId} onClose={() => setEditingId(null)} />}
      {restartOpen && !readOnly && <RestartDialog onClose={() => setRestartOpen(false)} />}
      {mermaidFile && (
        <ExportMermaidDialog filename={mermaidFile} onClose={() => setMermaidFile(null)} />
      )}
      {importMermaidOpen && !readOnly && (
        <ImportMermaidDialog onClose={() => setImportMermaidOpen(false)} />
      )}
      {shareOpen && <ShareDialog onClose={() => setShareOpen(false)} />}
      {shortcutsOpen && (
        <KeyboardShortcutsDialog onClose={() => setShortcutsOpen(false)} />
      )}

      <ProjectStatsBar />

      <LanguageSwitch />
    </div>
  );
}

function TaskFilterBar({
  searchInputRef,
}: {
  searchInputRef: React.RefObject<HTMLInputElement | null>;
}) {
  const t = useT();
  const tasks = useStore((s) => s.tasks);
  const visibleOrder = useStore(useShallow(selectVisibleOrder));
  const searchQuery = useStore((s) => s.searchQuery);
  const statusFilter = useStore((s) => s.statusFilter);
  const setSearchQuery = useStore((s) => s.setSearchQuery);
  const setStatusFilter = useStore((s) => s.setStatusFilter);
  const clearFilters = useStore((s) => s.clearFilters);

  const filterActive = isFilterActive(searchQuery, statusFilter);
  const totalCount = tasks.length;
  const shownCount = visibleOrder.length;

  const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
    { value: "all", label: t.filter_all },
    { value: "pending", label: t.filter_pending },
    { value: "active", label: t.filter_active },
    { value: "done", label: t.filter_done },
    { value: "milestone", label: t.filter_milestone },
  ];

  return (
    <div
      className="px-5 py-1.5 bg-paper/90 border-b border-paper-line flex items-center gap-2.5 flex-wrap text-xs"
      data-no-export="true"
    >
      <div className="relative flex items-center">
        <Search
          size={13}
          className="absolute left-2.5 text-ink-muted pointer-events-none"
        />
        <input
          ref={searchInputRef}
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              if (searchQuery) {
                e.preventDefault();
                setSearchQuery("");
              } else {
                e.currentTarget.blur();
              }
            }
          }}
          placeholder={t.search_placeholder}
          aria-label={t.search_label}
          className="h-7 w-52 sm:w-64 pl-7 pr-7 text-xs font-mono bg-paper border border-paper-line rounded-md text-ink placeholder:text-ink-muted/70 focus:outline-none focus:ring-2 focus:ring-ink/15 focus:border-ink/30 transition"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery("")}
            className="absolute right-1.5 p-0.5 rounded text-ink-muted hover:text-ink hover:bg-paper-warm transition"
            aria-label={t.clear_search}
            title={t.clear_search}
          >
            <X size={12} />
          </button>
        )}
      </div>

      <div
        role="group"
        aria-label={t.filter_status_group}
        className="flex items-center gap-0.5 p-0.5 bg-paper-warm rounded-md border border-paper-line overflow-x-auto max-w-full"
      >
        {STATUS_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => setStatusFilter(opt.value)}
            aria-pressed={statusFilter === opt.value}
            className={clsx(
              "px-2 py-0.5 rounded text-[11px] font-medium whitespace-nowrap transition",
              statusFilter === opt.value
                ? "bg-paper text-ink shadow-sm"
                : "text-ink-muted hover:text-ink",
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <div className="ml-auto flex items-center gap-2">
        <span
          className={clsx(
            "text-[11px] font-mono tabular-nums",
            filterActive ? "text-ink" : "text-ink-muted",
          )}
          aria-label={t.filter_count_label(shownCount, totalCount)}
          title={t.filter_count_label(shownCount, totalCount)}
        >
          {filterActive
            ? `${t.filter_count(shownCount, totalCount)} ${totalCount === 1 ? t.tasks_one : t.tasks_other}`
            : `${totalCount} ${totalCount === 1 ? t.tasks_one : t.tasks_other}`}
        </span>

        {filterActive && (
          <button
            type="button"
            onClick={clearFilters}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-accent/40 bg-accent/10 text-[11px] font-medium text-accent hover:bg-accent/15 transition"
          >
            <X size={11} />
            {t.clear_filters}
          </button>
        )}
      </div>
    </div>
  );
}

function ExportHeader() {
  const t = useT();
  const readOnly = useStore((s) => s.readOnly);
  const project = useStore((s) => s.project);
  const setProject = useStore((s) => s.setProject);
  const tasks = useStore((s) => s.tasks);
  if (tasks.length === 0) {
    return null;
  }
  const minStart = tasks.reduce(
    (m, t) => (t.start < m ? t.start : m),
    tasks[0].start,
  );
  const maxEnd = tasks.reduce((m, t) => (t.end > m ? t.end : m), tasks[0].end);

  return (
    <div className="px-6 py-4 border-b border-paper-line bg-paper sticky left-0">
      <div className="flex items-baseline gap-3 flex-wrap">
        <h1 className="font-display text-3xl italic leading-none">{project.name}</h1>
        <span className="text-[10px] uppercase tracking-[0.18em] text-ink-muted font-mono">
          {tasks.length} {tasks.length === 1 ? t.tasks_one : t.tasks_other}
        </span>
        <span className="text-xs font-mono text-ink-muted">
          {format(fromISO(minStart), "d MMM yyyy")} —{" "}
          {format(fromISO(maxEnd), "d MMM yyyy")}
        </span>
      </div>
      <input
        value={project.description ?? ""}
        onChange={(e) => setProject({ description: e.target.value })}
        readOnly={readOnly}
        placeholder={t.project_description_placeholder}
        className="mt-1 w-full max-w-2xl bg-transparent border-none focus:outline-none focus:ring-0 px-0 py-0 text-sm text-ink-soft placeholder:text-ink-muted/60"
      />
    </div>
  );
}

function ProjectStatsBar() {
  const t = useT();
  const tasks = useStore((s) => s.tasks);
  const order = useStore((s) => s.order);
  const statusFilter = useStore((s) => s.statusFilter);
  const setStatusFilter = useStore((s) => s.setStatusFilter);

  const stats = useMemo(() => computeProjectStats(tasks, order), [tasks, order]);

  if (stats.totalCount === 0) return null;

  const toggleFilter = (target: StatusFilter) => {
    setStatusFilter(statusFilter === target ? "all" : target);
  };

  const formatSpan = (start: string, end: string) => {
    const sameYear = start.slice(0, 4) === end.slice(0, 4);
    if (start === end) return format(fromISO(start), "d MMM yyyy");
    const left = format(fromISO(start), sameYear ? "d MMM" : "d MMM yyyy");
    const right = format(fromISO(end), "d MMM yyyy");
    return `${left} – ${right}`;
  };

  const statusPills: {
    status: Exclude<StatusFilter, "all">;
    count: number;
    label: string;
    dotClass: string;
    activeClass: string;
  }[] = [
    {
      status: "done",
      count: stats.doneCount,
      label: stats.doneCount === 1 ? t.stats_done_one : t.stats_done_other,
      dotClass: "bg-moss rounded-full",
      activeClass: "bg-moss-soft/70 border-moss/40 text-ink",
    },
    {
      status: "active",
      count: stats.activeCount,
      label: stats.activeCount === 1 ? t.stats_active_one : t.stats_active_other,
      dotClass: "bg-marine rounded-full",
      activeClass: "bg-marine-soft/60 border-marine/40 text-ink",
    },
    {
      status: "pending",
      count: stats.pendingCount,
      label: stats.pendingCount === 1 ? t.stats_pending_one : t.stats_pending_other,
      dotClass: "bg-ink-muted/60 rounded-full",
      activeClass: "bg-paper-warm border-ink/30 text-ink",
    },
    {
      status: "milestone",
      count: stats.milestoneCount,
      label:
        stats.milestoneCount === 1 ? t.stats_milestone_one : t.stats_milestone_other,
      dotClass: "bg-accent rotate-45 rounded-[1px]",
      activeClass: "bg-accent-soft/60 border-accent/40 text-ink",
    },
  ];

  return (
    <footer
      aria-label={t.stats_bar_label}
      data-no-export="true"
      className="shrink-0 sticky bottom-0 z-30 min-h-[40px] pl-24 pr-5 py-1.5 bg-paper/95 backdrop-blur-md border-t border-paper-line flex items-center gap-x-3 gap-y-1.5 flex-wrap text-[11px] font-mono text-ink-muted"
    >
      <div className="flex items-center gap-1.5 whitespace-nowrap tabular-nums text-ink-soft">
        <span className="font-medium text-ink">
          {stats.leafCount} {stats.leafCount === 1 ? t.tasks_one : t.tasks_other}
        </span>
        {stats.groupCount > 0 && (
          <>
            <span className="text-ink-muted/50" aria-hidden="true">
              ·
            </span>
            <span>
              {stats.groupCount}{" "}
              {stats.groupCount === 1 ? t.stats_groups_one : t.stats_groups_other}
            </span>
          </>
        )}
      </div>

      <span className="hidden sm:inline text-paper-line" aria-hidden="true">
        |
      </span>

      <div
        role="group"
        aria-label={t.filter_status_group}
        className="flex items-center gap-1 flex-wrap"
      >
        {statusPills.map((pill) => {
          const isActive = statusFilter === pill.status;
          return (
            <button
              key={pill.status}
              type="button"
              onClick={() => toggleFilter(pill.status)}
              aria-pressed={isActive}
              title={t.stats_filter_toggle(pill.label)}
              className={clsx(
                "inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] tabular-nums whitespace-nowrap transition focus:outline-none focus:ring-2 focus:ring-ink/15",
                isActive
                  ? pill.activeClass
                  : "border-transparent hover:border-paper-line hover:bg-paper-warm/70 text-ink-muted hover:text-ink",
              )}
            >
              <span
                className={clsx("inline-block w-1.5 h-1.5 shrink-0", pill.dotClass)}
                aria-hidden="true"
              />
              <span className={clsx(isActive ? "font-semibold" : "font-medium", "text-ink-soft")}>
                {pill.count}
              </span>
              <span>{pill.label}</span>
            </button>
          );
        })}
      </div>

      <div className="ml-auto flex items-center gap-x-3 gap-y-1 flex-wrap">
        <div
          className="flex items-center gap-2 whitespace-nowrap tabular-nums"
          title={t.stats_progress_label}
          aria-label={`${t.stats_progress_label}: ${stats.weightedProgress}%`}
        >
          <div className="w-16 h-1.5 rounded-full bg-paper-warm border border-paper-line overflow-hidden">
            <div
              className={clsx(
                "h-full transition-all duration-200",
                stats.weightedProgress >= 100 ? "bg-moss" : "bg-ink",
              )}
              style={{ width: `${stats.weightedProgress}%` }}
            />
          </div>
          <span className="text-ink-soft font-medium">{stats.weightedProgress}%</span>
        </div>

        {stats.start && stats.end && (
          <div
            className="hidden md:flex items-center gap-1.5 whitespace-nowrap tabular-nums"
            title={t.stats_span_label}
          >
            <Calendar size={11} className="text-ink-muted shrink-0" aria-hidden="true" />
            <span>{formatSpan(stats.start, stats.end)}</span>
            {stats.spanDays > 0 && (
              <span className="text-ink-muted/70">
                ({stats.spanDays}
                {t.days_short})
              </span>
            )}
          </div>
        )}

        {stats.hasBudget && (
          <div
            className="flex items-center gap-1 whitespace-nowrap tabular-nums text-ink-soft font-medium"
            title={`${t.stats_budget_label}: ${formatBudgetFull(stats.totalBudget)}`}
          >
            <Wallet size={11} className="text-ink-muted shrink-0" aria-hidden="true" />
            <span>{formatBudgetCompact(stats.totalBudget)}</span>
          </div>
        )}
      </div>
    </footer>
  );
}

function formatBudgetCompact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `$${Math.round((n / 1_000_000) * 10) / 10}M`;
  if (abs >= 1_000) return `$${Math.round((n / 1_000) * 10) / 10}K`;
  return formatBudgetFull(n);
}

function formatBudgetFull(n: number): string {
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function clampTaskListW(w: number): number {
  return Math.max(TASK_LIST_MIN, Math.min(TASK_LIST_MAX, Math.round(w)));
}

