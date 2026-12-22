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
