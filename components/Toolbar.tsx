"use client";

import { useEffect, useRef, useState } from "react";
import {
  Plus,
  RotateCcw,
  Image as ImageIcon,
  FileDown,
  FileUp,
  Upload,
  Download,
  AlertTriangle,
  X,
  Eye,
  EyeOff,
  Type,
  Calendar,
  CalendarDays,
  CalendarRange,
  CalendarOff,
  MoveHorizontal,
  CircleDot,
  Tag,
  FileSpreadsheet,
  Code2,
  FileCode2,
  Share2,
  Route,
  Undo2,
  Redo2,
  HelpCircle,
  Crosshair,
  Maximize2,
} from "lucide-react";
import clsx from "clsx";
import { useStore } from "@/lib/store";
import { exportPNG, exportPDF, exportJSON, exportCSV } from "@/lib/export";
import { parseCSVToGanttData } from "@/lib/import-csv";
import { parseProjectJson } from "@/lib/json-io";
import { MAX_ZOOM, MIN_ZOOM, ZOOM_STEP } from "@/lib/timeline-utils";
import type { TimeScale } from "@/lib/types";
import { useT } from "@/lib/i18n";

interface Props {
  exportRef: React.RefObject<HTMLDivElement | null>;
  onRestartClick: () => void;
  onMermaidClick: (filename: string) => void;
  onImportMermaidClick: () => void;
  onShareClick: () => void;
  onShortcutsClick: () => void;
  onJumpToToday: () => void;
  onAutoFit: () => void;
}

const TOOLBAR_FULL_H = 56;
const TOOLBAR_MIN_H = 8;
const TOOLBAR_H_KEY = "gantt-toolbar-h";

export default function Toolbar({
  exportRef,
  onRestartClick,
  onMermaidClick,
  onImportMermaidClick,
  onShareClick,
  onShortcutsClick,
  onJumpToToday,
  onAutoFit,
}: Props) {
  const t = useT();
  const readOnly = useStore((s) => s.readOnly);
  const project = useStore((s) => s.project);
  const setProject = useStore((s) => s.setProject);
  const tasks = useStore((s) => s.tasks);
  const order = useStore((s) => s.order);
  const scale = useStore((s) => s.scale);
  const setScale = useStore((s) => s.setScale);
  const showDeps = useStore((s) => s.showDependencies);
  const setShowDeps = useStore((s) => s.setShowDependencies);
  const showWeekends = useStore((s) => s.showWeekends);
  const setShowWeekends = useStore((s) => s.setShowWeekends);
  const showToday = useStore((s) => s.showToday);
  const setShowToday = useStore((s) => s.setShowToday);
  const showCriticalPath = useStore((s) => s.showCriticalPath);
  const setShowCriticalPath = useStore((s) => s.setShowCriticalPath);
  const labelMode = useStore((s) => s.labelMode);
  const cycleLabelMode = useStore((s) => s.cycleLabelMode);
  const columnWidths = useStore((s) => s.columnWidths);
  const fontScale = useStore((s) => s.fontScale);
  const setFontScale = useStore((s) => s.setFontScale);
  const zoom = useStore((s) => s.zoom);
  const setZoom = useStore((s) => s.setZoom);
  const addTask = useStore((s) => s.addTask);
  const loadData = useStore((s) => s.loadData);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const canUndo = useStore((s) => s.history.past.length > 0);
  const canRedo = useStore((s) => s.history.future.length > 0);

  const fileRef = useRef<HTMLInputElement>(null);
  const csvFileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<null | "png" | "pdf">(null);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [jsonError, setJsonError] = useState<{ label: string; detail: string } | null>(null);

  const [toolbarH, setToolbarH] = useState<number>(TOOLBAR_FULL_H);
  const dragStateRef = useRef<{ startY: number; startH: number } | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem(TOOLBAR_H_KEY);
    if (saved) {
      const n = parseInt(saved, 10);
      if (!Number.isNaN(n)) setToolbarH(clampH(n));
    }
  }, []);

  const updateH = (h: number) => {
    const next = clampH(h);
    setToolbarH(next);
    localStorage.setItem(TOOLBAR_H_KEY, String(next));
  };

  const onDragPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragStateRef.current = { startY: e.clientY, startH: toolbarH };
  };
  const onDragPointerMove = (e: React.PointerEvent) => {
    if (!dragStateRef.current) return;
    const dy = e.clientY - dragStateRef.current.startY;
    updateH(dragStateRef.current.startH + dy);
  };
  const onDragPointerUp = (e: React.PointerEvent) => {
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {}
    dragStateRef.current = null;
  };
  const onDragDoubleClick = () => {
    updateH(toolbarH < TOOLBAR_FULL_H * 0.6 ? TOOLBAR_FULL_H : TOOLBAR_MIN_H);
  };

  const handlePNG = async () => {
    if (!exportRef.current) return;
    setBusy("png");
    try {
      await exportPNG(exportRef.current, slugify(project.name) + ".png");
    } finally {
      setBusy(null);
    }
  };

  const handlePDF = async () => {
    if (!exportRef.current) return;
    setBusy("pdf");
    try {
      await exportPDF(exportRef.current, slugify(project.name) + ".pdf");
    } finally {
      setBusy(null);
    }
  };

  const handleExportJSON = () => {
    exportJSON(
      { project, tasks, order },
      slugify(project.name) + ".json",
      {
        scale,
        showDependencies: showDeps,
        showWeekends,
        showToday,
        showCriticalPath,
        labelMode,
        columnWidths,
        fontScale,
        zoom,
      },
    );
  };

  const handleExportCSV = () => {
    exportCSV({ project, tasks, order }, slugify(project.name) + ".csv");
  };

  const handleImportCSVClick = () => csvFileRef.current?.click();
  const handleImportCSV = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const baseName = file.name.replace(/\.csv$/i, "").trim();
      const result = parseCSVToGanttData(text, baseName || project.name);
      if (result.ok) {
        setCsvError(null);
        setJsonError(null);
        loadData(result.data);
      } else {
        setJsonError(null);
        setCsvError(result.error);
      }
    } catch {
      setJsonError(null);
      setCsvError(t.cant_read_file);
    } finally {
      e.target.value = "";
    }
  };

  const handleMermaid = () => {
    onMermaidClick(slugify(project.name) + ".mmd");
  };

  const handleImportClick = () => fileRef.current?.click();
  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const result = parseProjectJson(text);
      if (result.ok) {
        setCsvError(null);
        setJsonError(null);
        loadData(result.data, result.settings);
      } else {
        setCsvError(null);
        setJsonError({
          label: t.json_error_labels[result.code],
          detail: result.error,
        });
      }
    } catch {
      setCsvError(null);
      setJsonError({
        label: t.invalid_json,
        detail: t.cant_read_file,
      });
    } finally {
      e.target.value = "";
    }
  };

  const SCALE_OPTIONS: { value: TimeScale; label: string; icon: React.ReactNode }[] = [
    { value: "day", label: t.days, icon: <Calendar size={14} /> },
    { value: "week", label: t.weeks, icon: <CalendarDays size={14} /> },
    { value: "month", label: t.months, icon: <CalendarRange size={14} /> },
  ];

  return (
    <header
      className="sticky top-0 z-30 bg-paper/85 backdrop-blur-md border-b border-paper-line"
      data-no-export="true"
    >
      <div
        className="overflow-y-hidden overflow-x-auto gantt-scroll transition-[height] duration-150"
        style={{ height: toolbarH }}
      >
        <div className="px-5 py-3 flex items-center gap-3 whitespace-nowrap w-full min-w-max">
          <div className="flex items-center gap-2 mr-2">
            <div className="h-7 w-7 rounded-md bg-ink grid place-items-center">
              <span className="font-display italic text-paper text-base leading-none">G</span>
            </div>
            <input
              value={project.name}
              onChange={(e) => setProject({ name: e.target.value })}
              readOnly={readOnly}
              className="font-display text-2xl bg-transparent border-none focus:outline-none focus:ring-0 px-1 py-0 min-w-0 max-w-[300px]"
              placeholder={t.untitled}
            />
          </div>

          <div className="h-6 w-px bg-paper-line" />

          {!readOnly && (
            <div className="flex items-center gap-0.5 p-0.5 bg-paper-warm rounded-md border border-paper-line">
              <button
                onClick={undo}
                disabled={!canUndo}
                className="px-2 py-1 text-ink-muted hover:text-ink rounded disabled:opacity-35 disabled:cursor-not-allowed transition"
                title={t.undo_tip}
                aria-label={t.undo}
              >
                <Undo2 size={14} />
              </button>
              <button
                onClick={redo}
                disabled={!canRedo}
                className="px-2 py-1 text-ink-muted hover:text-ink rounded disabled:opacity-35 disabled:cursor-not-allowed transition"
                title={t.redo_tip}
                aria-label={t.redo}
              >
                <Redo2 size={14} />
              </button>
            </div>
          )}

          <div className="flex items-center gap-0.5 p-0.5 bg-paper-warm rounded-md border border-paper-line">
            {SCALE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                onClick={() => setScale(opt.value)}
                className={clsx(
                  "px-2.5 py-1 rounded text-xs font-medium flex items-center gap-1.5 transition",
                  scale === opt.value
                    ? "bg-paper text-ink shadow-sm"
                    : "text-ink-muted hover:text-ink",
                )}
              >
                {opt.icon}
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-0.5 p-0.5 bg-paper-warm rounded-md border border-paper-line">
            <button
              onClick={() => setFontScale(fontScale - 0.1)}
              className="px-2 py-1 text-xs font-medium text-ink-muted hover:text-ink rounded"
              title={t.shrink_text}
              disabled={fontScale <= 0.81}
            >
              <Type size={12} />
            </button>
            <span className="px-2 text-[10px] font-mono text-ink-muted tabular-nums w-9 text-center">
              {Math.round(fontScale * 100)}%
            </span>
            <button
              onClick={() => setFontScale(fontScale + 0.1)}
              className="px-2 py-1 text-xs font-medium text-ink-muted hover:text-ink rounded"
              title={t.grow_text}
              disabled={fontScale >= 1.49}
            >
              <Type size={16} />
            </button>
          </div>

          <button
            onClick={() => setShowDeps(!showDeps)}
            className={clsx("btn", showDeps && "bg-paper-warm")}
            title={t.connections_toggle}
          >
            {showDeps ? <Eye size={14} /> : <EyeOff size={14} />}
            {t.connections}
          </button>

          <button
            onClick={() => setShowWeekends(!showWeekends)}
            className={clsx("btn", showWeekends && "bg-paper-warm")}
            title={t.weekends_toggle}
          >
            {showWeekends ? <Calendar size={14} /> : <CalendarOff size={14} />}
            {t.weekends}
          </button>

          <button
            onClick={() => setShowToday(!showToday)}
            className={clsx("btn", showToday && "bg-paper-warm")}
            title={t.today_marker_toggle}
          >
            <CircleDot
              size={14}
              className={showToday ? "text-accent" : "text-ink-muted"}
            />
            {t.today_marker}
          </button>

          <button
            onClick={() => setShowCriticalPath(!showCriticalPath)}
            className={clsx(
              "btn",
              showCriticalPath &&
                "bg-accent/10 border-accent/50 text-accent hover:text-accent hover:bg-accent/15",
            )}
            aria-pressed={showCriticalPath}
            title={t.critical_path_toggle}
          >
            <Route
              size={14}
              className={showCriticalPath ? "text-accent" : "text-ink-muted"}
            />
            {t.critical_path}
          </button>

          <button
            onClick={cycleLabelMode}
            className={clsx("btn", labelMode !== "in" && "bg-paper-warm")}
            title={t.label_mode_toggle}
          >
            <Tag
              size={14}
              className={clsx(
                labelMode === "off" && "opacity-40 line-through",
                labelMode === "out" && "text-accent",
              )}
            />
            {labelMode === "in"
              ? t.labels_in
              : labelMode === "out"
              ? t.labels_out
              : t.labels_off}
          </button>

          <div
            className="flex items-center gap-2 px-2 py-1 bg-paper-warm rounded-md border border-paper-line"
            title={t.zoom_tip}
          >
            <MoveHorizontal size={14} className="text-ink-muted" />
            <input
              type="range"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step={ZOOM_STEP}
              value={zoom}
              onChange={(e) => setZoom(parseFloat(e.target.value))}
              onDoubleClick={() => setZoom(1)}
              className="gantt-zoom-slider w-24 accent-ink"
              aria-label={t.zoom}
            />
            <span className="text-[10px] font-mono text-ink-muted tabular-nums w-9 text-center">
              {Math.round(zoom * 100)}%
            </span>
          </div>

          <button
            type="button"
            onClick={onJumpToToday}
            className="btn"
            title={t.jump_today_tip}
            aria-label={t.jump_today_tip}
          >
            <Crosshair size={14} className="text-ink-muted" />
            {t.jump_today}
          </button>

          <button
            type="button"
            onClick={onAutoFit}
            className="btn"
            title={t.auto_fit_tip}
            aria-label={t.auto_fit_tip}
          >
            <Maximize2 size={14} className="text-ink-muted" />
            {t.auto_fit}
          </button>

          <div className="ml-auto flex items-center gap-2 flex-wrap">
            {!readOnly && (
              <>
                <button onClick={() => addTask(null)} className="btn btn-primary">
                  <Plus size={14} />
                  {t.add_task}
                </button>

                <button onClick={onRestartClick} className="btn" title={t.restart_tip}>
                  <RotateCcw size={14} />
                  {t.restart}
                </button>

                <div className="h-6 w-px bg-paper-line" />
              </>
            )}

            <button
              onClick={handlePNG}
              className="btn"
              disabled={busy !== null}
            >
              <ImageIcon size={14} />
              {busy === "png" ? t.generating : "PNG"}
            </button>
            <button
              onClick={handlePDF}
              className="btn"
              disabled={busy !== null}
            >
              <FileDown size={14} />
              {busy === "pdf" ? t.generating : "PDF"}
            </button>
            <button
              onClick={handleExportCSV}
              className="btn"
              title={t.export_csv}
            >
              <FileSpreadsheet size={14} />
              CSV
            </button>
            {!readOnly && (
              <>
                <button
                  onClick={handleImportCSVClick}
                  className="btn"
                  title={t.import_csv}
                >
                  <FileUp size={14} />
                  {t.import_csv}
                </button>
                <input
                  ref={csvFileRef}
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={handleImportCSV}
                />
              </>
            )}
            <button
              onClick={handleMermaid}
              className="btn"
              title={t.export_mermaid}
            >
              <Code2 size={14} />
              Mermaid
            </button>
            {!readOnly && (
              <button
                onClick={onImportMermaidClick}
                className="btn"
                title={t.import_mermaid}
              >
                <FileCode2 size={14} />
                {t.import_mermaid}
              </button>
            )}
            <button
              onClick={onShareClick}
              className="btn"
              title={t.share_tip}
            >
              <Share2 size={14} />
              {t.share}
            </button>

            <div className="h-6 w-px bg-paper-line" />

            <button
              onClick={handleExportJSON}
              className="btn btn-ghost"
              title={t.export_json_tip}
              aria-label={t.export_json}
            >
              <Download size={14} />
            </button>
            {!readOnly && (
              <>
                <button
                  onClick={handleImportClick}
                  className="btn btn-ghost"
                  title={t.import_json_tip}
                  aria-label={t.import_json}
                >
                  <Upload size={14} />
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={handleImport}
                />
              </>
            )}
            <button
              onClick={onShortcutsClick}
              className="btn btn-ghost"
              title={t.shortcuts_tip}
              aria-label={t.shortcuts_title}
            >
              <HelpCircle size={14} />
            </button>
          </div>
        </div>
      </div>

      {csvError && (
        <div
          role="alert"
          className="px-5 py-1.5 bg-red-50 border-b border-red-200 text-red-800 text-xs flex items-center gap-2"
        >
          <AlertTriangle size={14} className="shrink-0" />
          <span className="truncate">
            <strong className="font-medium">{t.invalid_csv}:</strong> {csvError}
          </span>
          <button
            type="button"
            onClick={() => setCsvError(null)}
            className="ml-auto p-0.5 rounded hover:bg-red-100 transition"
            aria-label={t.dismiss}
            title={t.dismiss}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {jsonError && (
        <div
          role="alert"
          className="px-5 py-1.5 bg-red-50 border-b border-red-200 text-red-800 text-xs flex items-center gap-2"
        >
          <AlertTriangle size={14} className="shrink-0" />
          <span className="min-w-0 break-words" title={jsonError.detail}>
            <strong className="font-medium">{t.invalid_json}:</strong>{" "}
            {jsonError.label !== t.invalid_json ? `${jsonError.label} — ` : ""}
            {jsonError.detail}
          </span>
          <button
            type="button"
            onClick={() => setJsonError(null)}
            className="ml-auto p-0.5 rounded hover:bg-red-100 transition shrink-0"
            aria-label={t.dismiss}
            title={t.dismiss}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Drag bar to compress/expand the toolbar */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={toolbarH <= TOOLBAR_MIN_H + 4 ? t.expand_toolbar : t.collapse_toolbar}
        title={toolbarH <= TOOLBAR_MIN_H + 4 ? t.expand_toolbar : t.collapse_toolbar}
        onPointerDown={onDragPointerDown}
        onPointerMove={onDragPointerMove}
        onPointerUp={onDragPointerUp}
        onDoubleClick={onDragDoubleClick}
        className="h-2 w-full cursor-ns-resize flex items-center justify-center group hover:bg-paper-warm/60 transition"
      >
        <div className="h-1 w-12 rounded-full bg-paper-line group-hover:bg-ink/40 transition" />
      </div>
    </header>
  );
}

function clampH(h: number): number {
  return Math.max(TOOLBAR_MIN_H, Math.min(TOOLBAR_FULL_H, Math.round(h)));
}

function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "gantt";
}
