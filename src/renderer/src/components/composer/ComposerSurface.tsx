import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import './desktop-composer.css'

type SurfaceProps = {
  surface: 'welcome' | 'composer'
  children: ReactNode
}

/** Keep the draft, its toolbar and the model label identical across both task entry points. */
export function ComposerSurface({ surface, children }: SurfaceProps): React.JSX.Element {
  return (
    <div className={`composer-surface ${surface === 'welcome' ? 'welcome-composer' : 'composer-row'}`}>
      {children}
    </div>
  )
}

export function ComposerToolbar({ surface, children }: SurfaceProps): React.JSX.Element {
  return (
    <div className={`composer-toolbar ${surface === 'welcome' ? 'welcome-composer-bar' : 'composer-controls'}`}>
      {children}
    </div>
  )
}

export function ComposerModelLabel({ label }: { label: string }): React.JSX.Element {
  return <><span>{label}</span><ChevronDown size={14} aria-hidden="true" /></>
}
