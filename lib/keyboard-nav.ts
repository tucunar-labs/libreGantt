import type { TaskId } from "./types";

export type NavDirection = "up" | "down";

/**
 * Returns the adjacent task ID within `visibleOrder` for ArrowUp/ArrowDown navigation.
 *
 * - Empty `visibleOrder` returns `null`.
 * - If `currentId` is `null` or not present in `visibleOrder`:
 *   - `"down"` selects the first visible task.
 *   - `"up"` selects the last visible task.
 * - If `currentId` is present, moves one step and clamps to the bounds.
 */
export function getAdjacentTaskId(
  visibleOrder: readonly TaskId[],
  currentId: TaskId | null,
  direction: NavDirection,
): TaskId | null {
  if (visibleOrder.length === 0) return null;

  const idx = currentId === null ? -1 : visibleOrder.indexOf(currentId);
  if (idx === -1) {
    return direction === "down"
      ? visibleOrder[0]
      : visibleOrder[visibleOrder.length - 1];
  }

  const nextIdx =
    direction === "down"
      ? Math.min(visibleOrder.length - 1, idx + 1)
      : Math.max(0, idx - 1);
  return visibleOrder[nextIdx];
}

export type TimelineShortcutAction = "jump-today" | "auto-fit" | null;

export interface ShortcutKeyEvent {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  target?: EventTarget | null;
}

export interface ShortcutContext {
  modalOpen?: boolean;
}

/**
 * Detects whether an event target is an editable form control or contenteditable element.
 * Works safely in both browser and non-DOM (Node/Vitest) environments.
 */
export function isEditableTarget(target: EventTarget | null | undefined): boolean {
  if (!target || typeof target !== "object") return false;
  const el = target as {
    tagName?: unknown;
    isContentEditable?: unknown;
    closest?: unknown;
  };
  if (typeof el.tagName === "string") {
    const tag = el.tagName.toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  }
  if (el.isContentEditable === true) return true;
  if (typeof el.closest === "function") {
    return Boolean(
      (el.closest as (selector: string) => unknown)(
        "[contenteditable='true'], [contenteditable='']",
      ),
    );
  }
  return false;
}

/**
 * Resolves timeline navigation shortcuts (`T` = jump to today, `F` = auto-fit zoom),
 * ignoring events inside editable inputs, with modifier keys, or while modals are open.
 */
export function resolveTimelineShortcut(
  event: ShortcutKeyEvent,
  context: ShortcutContext = {},
): TimelineShortcutAction {
  if (context.modalOpen) return null;
  if (isEditableTarget(event.target)) return null;
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return null;

  const key = event.key.toLowerCase();
  if (key === "t") return "jump-today";
  if (key === "f") return "auto-fit";
  return null;
}
