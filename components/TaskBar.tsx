"use client";

import { useRef, useState } from "react";
import clsx from "clsx";
import type { Task } from "@/lib/types";
import { advanceDays } from "@/lib/date-utils";
import { useT } from "@/lib/i18n";
import { useStore } from "@/lib/store";

type DragMode = "move" | "resize-left" | "resize-right" | null;

interface Props {
  task: Task;
  isGroup: boolean;
  isMilestone: boolean;
  /** Pre-computed left edge of the bar (start of the start day's column). */
  leftX: number;
  /** Pre-computed right edge of the bar (end of the end day's column). */
  rightX: number;
  /** Pixel width per visible day. Used to translate drag deltas to days. */
  dayWidth: number;
  rowHeight: number;
  /** When true, drag deltas walk over weekends (skipping Sat/Sun). */
  hideWeekends: boolean;
  selected: boolean;
  readOnly?: boolean;
  /** True when this task is on the critical path (while CPM overlay is active). */
  critical?: boolean;
  /** True when CPM overlay is active and this task is NOT on the critical path. */
  dimmed?: boolean;
  /** Total slack in days when CPM overlay is active. */
  totalSlack?: number;
  onSelect: () => void;
  onEdit: () => void;
  onUpdate: (patch: Partial<Task>) => void;
  onLinkStart: (taskId: string, side: "left" | "right", e: React.PointerEvent) => void;
  /** Whether this bar is a valid drop target during a linking drag */
  linkingActive: boolean;
  onLinkHover: (taskId: string | null) => void;
}

export default function TaskBar({
  task,
  isGroup,
  isMilestone,
  leftX,
  rightX,
  dayWidth,
  rowHeight,
  hideWeekends,
  selected,
  readOnly = false,
  critical = false,
  dimmed = false,
  totalSlack,
  onSelect,
  onEdit,
  onUpdate,
  onLinkStart,
  linkingActive,
  onLinkHover,
}: Props) {
  const t = useT();
  const labelMode = useStore((s) => s.labelMode);
  const showLabel = !task.hideLabel && labelMode !== "off";
  const labelsOutside = labelMode === "out";
  const startOffset = leftX;
  const width = Math.max(rightX - leftX, isMilestone ? rowHeight - 12 : 12);

  const [drag, setDrag] = useState<DragMode>(null);
  const dragRef = useRef<{
    startX: number;
    origStart: string;
    origEnd: string;
  } | null>(null);

  const color = task.color ?? "#0E1116";
  const slackTitle =
    totalSlack !== undefined ? t.slack_label(totalSlack) : undefined;

  const onPointerDown = (mode: Exclude<DragMode, null>) => (e: React.PointerEvent) => {
    if (readOnly || isGroup) return; // groups and read-only bars not draggable
    e.stopPropagation();
    e.preventDefault();
    onSelect();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      origStart: task.start,
      origEnd: task.end,
    };
    setDrag(mode);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag || !dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const daysDelta = Math.round(dx / dayWidth);
    if (drag === "move") {
      onUpdate({
        start: advanceDays(dragRef.current.origStart, daysDelta, hideWeekends),
        end: advanceDays(dragRef.current.origEnd, daysDelta, hideWeekends),
      });
    } else if (drag === "resize-left") {
      const newStart = advanceDays(
        dragRef.current.origStart,
        daysDelta,
        hideWeekends,
      );
      if (newStart <= dragRef.current.origEnd) {
        onUpdate({ start: newStart });
      }
    } else if (drag === "resize-right") {
      const newEnd = advanceDays(
        dragRef.current.origEnd,
        daysDelta,
        hideWeekends,
      );
      if (newEnd >= dragRef.current.origStart) {
        onUpdate({ end: newEnd });
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (drag) {
      try {
        (e.target as HTMLElement).releasePointerCapture(e.pointerId);
      } catch {}
      setDrag(null);
      dragRef.current = null;
    }
  };

  const handleLinkStart = (side: "left" | "right") => (e: React.PointerEvent) => {
    if (readOnly) return;
    e.stopPropagation();
    e.preventDefault();
    onLinkStart(task.id, side, e);
  };

  // GROUP rendering: bracket bar
  if (isGroup) {
    return (
      <div
        className={clsx(
          "absolute transition-opacity",
          dimmed && "opacity-35 hover:opacity-90",
        )}
        style={{
          left: startOffset,
          width,
          top: rowHeight / 2 - 4,
          height: 8,
        }}
        title={slackTitle}
        data-critical={critical ? "true" : undefined}
        onClick={onSelect}
        onDoubleClick={onEdit}
        onPointerEnter={() => linkingActive && onLinkHover(task.id)}
        onPointerLeave={() => linkingActive && onLinkHover(null)}
      >
        <div
          className={clsx(
            "absolute inset-x-0 top-1/2 -translate-y-1/2 rounded-full transition-colors",
            critical ? "h-[4px] bg-accent" : "h-[3px] bg-ink",
          )}
        />
        <div
          className={clsx(
            "absolute left-0 top-0 h-[10px] w-[2px] rounded-sm transition-colors",
            critical ? "bg-accent" : "bg-ink",
          )}
        />
        <div
          className={clsx(
            "absolute right-0 top-0 h-[10px] w-[2px] rounded-sm transition-colors",
            critical ? "bg-accent" : "bg-ink",
          )}
        />
      </div>
    );
  }

  // MILESTONE rendering: diamond
  if (isMilestone) {
    const size = rowHeight - 14;
    return (
      <div
        className={clsx(
          "absolute group cursor-pointer transition-opacity",
          dimmed && "opacity-35 hover:opacity-90",
        )}
        style={{
          left: startOffset - size / 2 + dayWidth / 2,
          top: rowHeight / 2 - size / 2,
          width: size,
          height: size,
        }}
        title={slackTitle}
        data-critical={critical ? "true" : undefined}
        onPointerDown={onPointerDown("move")}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onClick={onSelect}
        onDoubleClick={onEdit}
        onPointerEnter={() => linkingActive && onLinkHover(task.id)}
        onPointerLeave={() => linkingActive && onLinkHover(null)}
      >
        <div
          className={clsx(
            "absolute inset-0 rotate-45 rounded-sm shadow-bar transition-shadow",
            selected && "ring-2 ring-offset-2 ring-offset-paper ring-ink",
            critical && !selected && "outline outline-2 outline-accent outline-offset-2",
            critical && selected && "outline outline-2 outline-accent outline-offset-4",
          )}
          style={{ background: color }}
        />
        {showLabel && (
          <span
            className={clsx(
              "absolute left-full top-1/2 -translate-y-1/2 ml-2 text-xs whitespace-nowrap font-medium",
              critical ? "text-accent" : "text-ink-soft",
            )}
          >
            {task.name}
          </span>
        )}
      </div>
    );
  }

  // NORMAL bar
  const barH = Math.max(rowHeight - 14, 18);
  const barTop = (rowHeight - barH) / 2;

  return (
    <div
      className={clsx(
        "absolute group transition-opacity",
        dimmed && "opacity-35 hover:opacity-90",
      )}
      style={{ left: startOffset, width, top: barTop, height: barH }}
      data-critical={critical ? "true" : undefined}
      onPointerEnter={() => linkingActive && onLinkHover(task.id)}
      onPointerLeave={() => linkingActive && onLinkHover(null)}
    >
      {/* The bar body */}
      <div
        className={clsx(
          "absolute inset-0 rounded-md shadow-bar transition-shadow",
          drag === "move" && "animate-[pulse-soft_1s_ease-in-out_infinite]",
          selected && "ring-2 ring-offset-2 ring-offset-paper ring-ink",
          critical && !selected && "outline outline-2 outline-accent outline-offset-2",
          critical && selected && "outline outline-2 outline-accent outline-offset-4",
        )}
        style={{ background: color }}
        title={slackTitle}
        onPointerDown={onPointerDown("move")}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onClick={onSelect}
        onDoubleClick={onEdit}
      >
        {/* Progress fill */}
        {task.progress > 0 && (
          <div
            className="absolute inset-y-0 left-0 bg-ink/25 pointer-events-none"
            style={{ width: `${task.progress}%` }}
          />
        )}
        {/* Inner stripes for not-started */}
        {task.progress === 0 && (
          <div className="absolute inset-0 opacity-15 pointer-events-none"
               style={{
                 backgroundImage:
                   "repeating-linear-gradient(45deg, rgba(255,255,255,0.5) 0 4px, transparent 4px 8px)",
               }} />
        )}
        {/* Label inside the bar (white over color) */}
        {showLabel && !labelsOutside && (
          <span className="absolute left-2 top-1/2 -translate-y-1/2 z-10 text-xs font-medium text-paper whitespace-nowrap select-none pointer-events-none drop-shadow-[0_0_2px_rgba(0,0,0,0.35)]">
            {task.name}
            {task.progress > 0 && (
              <span className="ml-2 font-mono text-[10px] opacity-80">{task.progress}%</span>
            )}
          </span>
        )}
      </div>

      {/* Label outside the bar (black, to the right) */}
      {showLabel && labelsOutside && (
        <span className="absolute left-full top-1/2 -translate-y-1/2 ml-2 z-10 text-xs font-medium text-ink whitespace-nowrap select-none pointer-events-none">
          {task.name}
          {task.progress > 0 && (
            <span className="ml-2 font-mono text-[10px] text-ink-muted">{task.progress}%</span>
          )}
        </span>
      )}

      {/* Resize handles */}
      {!readOnly && (
        <>
          <div
            className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize opacity-0 group-hover:opacity-100"
            onPointerDown={onPointerDown("resize-left")}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
          >
            <div className="absolute left-0.5 top-1/2 -translate-y-1/2 h-3 w-0.5 bg-paper/80 rounded-full" />
          </div>
          <div
            className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize opacity-0 group-hover:opacity-100"
            onPointerDown={onPointerDown("resize-right")}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
          >
            <div className="absolute right-0.5 top-1/2 -translate-y-1/2 h-3 w-0.5 bg-paper/80 rounded-full" />
          </div>

          {/* Linking handles */}
          <button
            className="absolute -left-[7px] top-1/2 -translate-y-1/2 h-3 w-3 rounded-full bg-paper border-2 border-ink opacity-0 group-hover:opacity-100 hover:scale-125 transition cursor-crosshair"
            onPointerDown={handleLinkStart("left")}
            title={t.connect_pred}
            data-no-export="true"
          />
          <button
            className="absolute -right-[7px] top-1/2 -translate-y-1/2 h-3 w-3 rounded-full bg-paper border-2 border-ink opacity-0 group-hover:opacity-100 hover:scale-125 transition cursor-crosshair"
            onPointerDown={handleLinkStart("right")}
            title={t.connect_succ}
            data-no-export="true"
          />
        </>
      )}

      {/* Highlight when valid drop target during linking */}
      {linkingActive && (
        <div
          className="absolute inset-0 rounded-md ring-2 ring-accent/0 hover:ring-accent pointer-events-none"
          style={{ pointerEvents: "none" }}
        />
      )}
    </div>
  );
}
