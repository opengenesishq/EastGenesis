import { createRoot } from 'react-dom/client'
import '../../../src/renderer/src/design-system/design-tokens.css'
import '../../../src/renderer/src/styles.css'
import '../../../src/renderer/src/components/codex-desktop-shell.css'
import { EGButton, EGActionIcon } from '../../../src/renderer/src/design-system'

const variants=[undefined,'primary','secondary','ghost','text','approve','danger','warn','gold']
const sizes=['sm','md','lg']
window.forbidden=[]
createRoot(document.getElementById('root')).render(
  <main style={{padding:4,background:'var(--eg-bg-app)'}}>
    {variants.flatMap(variant=>sizes.map(size=>
      <section key={variant+size} data-row={(variant||'default')+'-'+size}
               style={{display:'flex', alignItems:'center', columnGap:12, height:46}}>
        <EGButton variant={variant} size={size}>Approve only</EGButton>
        <EGButton variant={variant} size={size} icon={<EGActionIcon name="run"/>}>批准并执行</EGButton>
        <EGButton variant={variant} size={size} disabled>Edit goal</EGButton>
        <EGButton variant={variant} size={size} loading>执行中</EGButton>
        <EGButton variant={variant} size={size} icon={<EGActionIcon name="edit"/>}
                  style={{ width:144 }} data-long="true">调整本次计划及其验收要求 · Adjust plan</EGButton>
      </section>
    ))}
  </main>
)
