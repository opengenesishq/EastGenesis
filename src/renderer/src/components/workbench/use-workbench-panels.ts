import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { PanelId } from './panel-types'
import { workbenchLimits } from './workbench-layout'

type ToolPage = 'side' | 'terminal' | null

/** Resizing may hide a panel, but must not close it or reset its editor state. */
export function useWorkbenchPanels(
  activePanelId: PanelId | null,
  mountedPanels: ReadonlySet<PanelId>,
  launcherOpen: boolean,
  terminalOpen: boolean
) {
  const root = useRef<HTMLDivElement>(null)
  const [limits, setLimits] = useState(() => workbenchLimits(0, 0))
  const [page, setPage] = useState<ToolPage>(null)
  const sideOpen = launcherOpen || (activePanelId !== null && activePanelId !== 'terminal')
  const previous = useRef({ activePanelId, mountedPanels, sideOpen, terminalOpen })

  useLayoutEffect(() => {
    const node = root.current
    if (!node) return
    const measure = (): void => setLimits(workbenchLimits(node.clientWidth, node.clientHeight))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const last = previous.current
    previous.current = { activePanelId, mountedPanels, sideOpen, terminalOpen }
    // Reopening the same selection via a menu also creates a new mountedPanels set.
    if (terminalOpen && !last.terminalOpen) setPage(limits.dockPage ? 'terminal' : null)
    else if (sideOpen && (!last.sideOpen || activePanelId !== last.activePanelId || mountedPanels !== last.mountedPanels)) {
      setPage(limits.sidePage ? 'side' : null)
    } else if ((page === 'side' && (!sideOpen || !limits.sidePage)) ||
        (page === 'terminal' && (!terminalOpen || !limits.dockPage))) {
      setPage(null)
    }
  }, [activePanelId, mountedPanels, sideOpen, terminalOpen, limits.sidePage, limits.dockPage, page])

  const dockPage = limits.dockPage && page === 'terminal' && terminalOpen
  const sidePage = limits.sidePage && page === 'side' && sideOpen
  const sideVisible = sideOpen && !dockPage && (!limits.sidePage || sidePage)
  const terminalVisible = terminalOpen && (!limits.dockPage || dockPage)
  const showSide = useCallback(() => setPage(limits.sidePage ? 'side' : null), [limits.sidePage])
  const showTerminal = useCallback(() => setPage(limits.dockPage ? 'terminal' : null), [limits.dockPage])
  const showConversation = useCallback(() => setPage(null), [])

  return { root, limits, sideOpen, sideVisible, terminalVisible, sidePage, dockPage, showSide, showTerminal, showConversation }
}
