export const SIDE_MIN_WIDTH = 320
export const SIDE_MAX_WIDTH = 720
export const DOCK_MIN_HEIGHT = 220
export const DOCK_MAX_HEIGHT = 520

const CHAT_MIN_WIDTH = 520
const CHAT_MIN_HEIGHT = 400
const SEPARATOR = 1

/** Limit the rendered panels without overwriting the user's saved dimensions. */
export function workbenchLimits(width: number, height: number) {
  const sideRoom = Math.floor(width) - CHAT_MIN_WIDTH - SEPARATOR
  const dockRoom = Math.floor(height) - CHAT_MIN_HEIGHT - SEPARATOR
  return {
    sidePage: sideRoom < SIDE_MIN_WIDTH,
    dockPage: dockRoom < DOCK_MIN_HEIGHT,
    maxSideWidth: Math.max(SIDE_MIN_WIDTH, Math.min(SIDE_MAX_WIDTH, sideRoom)),
    maxDockHeight: Math.max(DOCK_MIN_HEIGHT, Math.min(DOCK_MAX_HEIGHT, dockRoom))
  }
}
