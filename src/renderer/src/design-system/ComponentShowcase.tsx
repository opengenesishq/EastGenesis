import React, { useLayoutEffect, useRef, useState } from 'react'
import './design-tokens.css'
import './components.css'
import {
  EGButton,
  EGInput,
  EGTextarea,
  EGSelect,
  EGCheck,
  EGRadio,
  EGSwitch,
  EGField,
  EGCard,
  EGBadge,
  EGTag,
  EGNotice,
  EGApproval,
  createEGApprovalRequests,
  type EGApprovalStatus,
  EGContextBar,
  EGModal
} from './index'

type Theme = 'dark' | 'light'
type Density = 'comfortable' | 'compact'
const sizeExamples = [['sm', '小'], ['md', '中'], ['lg', '大']] as const

const fieldState = [
  { value: 'EastGenesis', label: '应用名称', ok: true, hint: '✓ 名称可用', okHint: true },
  { value: 'pk_xxx', label: '演示密钥', pw: true },
  { value: '', label: '搜索会话…', search: true },
  { value: '端口被占用', label: '冲突端口', error: true, hint: '该端口已被其它进程占用', errHint: true }
] as const

export default function ComponentShowcase() {
  const [theme, setTheme] = useState<Theme>('dark')
  const [density, setDensity] = useState<Density>('comfortable')
  const rootRef = useRef<HTMLDivElement>(null)
  const scopeName = React.useId()
  const [heights, setHeights] = useState<number[]>([])
  // 按钮示例与底部参数卡从同一组 CSS 高度令牌读取数值。
  useLayoutEffect(() => {
    if (!rootRef.current) return
    const styles = getComputedStyle(rootRef.current)
    setHeights(sizeExamples.map(([size]) => Number.parseFloat(styles.getPropertyValue(`--eg-h-${size}`))))
  }, [density])
  const [diffOpen, setDiffOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [sw, setSw] = useState(true)
  const [sw2, setSw2] = useState(false)
  const [approvalRequests] = useState(createEGApprovalRequests)
  const [requestId, setRequestId] = useState(1)
  const [status, setStatus] = useState<EGApprovalStatus>('pending')
  const [log, setLog] = useState<string>('（点击任一决定后在此显示结果）')
  // DS-04：选择/复选/单选维护真实状态，选择可在弹窗关闭后保持
  const [model, setModel] = useState('claude')
  const [numVal, setNumVal] = useState(2)
  const [checks, setChecks] = useState<{ auto: boolean; web: boolean }>({ auto: true, web: false })
  const [radio, setRadio] = useState('global')
  // DS-02：风险场景切换（无来源 / 低 / 中 / 高 / 未知）
  const [riskMode, setRiskMode] = useState<'none' | 'low' | 'medium' | 'high' | 'unknown'>('high')

  const approve = (label: string) => {
    setStatus('approved')
    setLog(`已批准：${label}`)
  }
  const reject = () => {
    setStatus('rejected')
    setLog('已拒绝本操作')
  }
  // 重置创建新的演示请求，已结算的请求保持关闭。
  const resetApproval = () => {
    setRequestId((id) => id + 1)
    setStatus('pending')
    setLog('（点击任一决定后在此显示结果）')
  }
  const risk =
    riskMode === 'none'
      ? undefined
      : { source: '任务策略 · 文件覆盖', level: riskMode, text: '将覆盖现有声明' }

  const root = (node: React.ReactNode) => (
    <div ref={rootRef} className="eg-ds-root" data-theme={theme} data-density={density}>
      {node}
    </div>
  )

  return root(
    <div>
      {/* 首屏四个切换操作：深色 / 浅色 / 紧凑 / 舒适 */}
      <header style={{ display: 'flex', alignItems: 'center', gap: 'var(--eg-s4)', marginBottom: 'var(--eg-s7)', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontWeight: 700 }}>
          <span style={{ width: 18, height: 18, borderRadius: 5, background: 'var(--eg-brand-red)' }} />
          East<span style={{ color: 'var(--eg-brand-gold-text)' }}>Genesis</span>
          <span style={{ color: 'var(--eg-text-dim)', fontSize: 'var(--eg-fs-sm)', fontWeight: 400 }}>公共组件库 · 样板页</span>
        </div>
        <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          <span className="eg-tag eg-tag--brand">v0.1 · --eg-*</span>
          <EGBadge variant="gold">design-system</EGBadge>
        </span>
        <div style={{ display: 'flex', gap: 6 }}>
          {(['dark', 'light'] as Theme[]).map((t) => (
            <EGButton key={t} size="sm" variant={theme === t ? 'primary' : 'ghost'} aria-pressed={theme === t} onClick={() => setTheme(t)}>
              {t === 'dark' ? '深色' : '浅色'}
            </EGButton>
          ))}
          {(['comfortable', 'compact'] as Density[]).map((d) => (
            <EGButton key={d} size="sm" variant={density === d ? 'primary' : 'ghost'} aria-pressed={density === d} onClick={() => setDensity(d)}>
              {d === 'comfortable' ? '舒适' : '紧凑'}
            </EGButton>
          ))}
        </div>
      </header>

      {/* 按钮 */}
      <Section title="基础按钮" subtitle="红金品牌；授权用 approve 中性、危险用 danger，避免与主红同色诱导">
        <Row>
          <EGButton variant="primary">主要按钮</EGButton>
          <EGButton variant="secondary">次要</EGButton>
          <EGButton variant="ghost">灰度</EGButton>
          <EGButton variant="text">文字</EGButton>
          <EGButton variant="approve">允许</EGButton>
          <EGButton variant="danger">危险删除</EGButton>
          <EGButton variant="warn">风险提示</EGButton>
        </Row>
        <Row>
          {sizeExamples.map(([size, label], index) => (
            <EGButton key={size} variant="primary" size={size}>{label} {heights[index]}px</EGButton>
          ))}
        </Row>
        <Row>
          <EGButton variant="primary" disabled>已禁用</EGButton>
          <EGButton variant="primary" loading>加载中</EGButton>
          <EGButton variant="secondary" icon={<span aria-hidden="true">★</span>}>带文字图标</EGButton>
          <EGButton variant="ghost" icon={<span aria-hidden="true">⚙</span>} aria-label="设置" />
          <EGButton variant="primary" block style={{ maxWidth: 280 }}>全宽</EGButton>
        </Row>
      </Section>

      {/* 输入与字段 */}
      <Section title="输入与字段" subtitle="填满外壳、前后缀在壳内、标签/必填/错误绑定真实控件">
        <div className="eg-grid-auto">
          {(fieldState as readonly { value: string; label: string; ok?: boolean; hint?: string; okHint?: boolean; pw?: boolean; search?: boolean; error?: boolean; errHint?: boolean }[]).map((f, i) => (
            <EGField key={i} label={f.label} error={f.error} required hint={f.hint} controlId={`f-${i}`}>
              <EGInput
                type={f.pw ? 'password' : f.search ? 'search' : 'text'}
                defaultValue={f.value}
                error={f.error}
                ok={f.ok}
                suffix={f.ok ? <span aria-hidden="true">✓</span> : undefined}
              />
            </EGField>
          ))}
          <EGField label="带前缀">
            <EGInput prefix={<span aria-hidden="true">🔗</span>} defaultValue="github.com/openai/codex" />
          </EGField>
          <EGField label="多行（代码/命令）">
            <EGTextarea code defaultValue="npm run typecheck" />
          </EGField>
        </div>
      </Section>

      {/* 选择 */}
      <Section title="选择 / 开关 / 复选 / 单选" subtitle="默认原生类型、开关整轨可点、数字值保类型">
        <div className="eg-grid-auto">
          <EGField label="模型选择">
            <EGSelect<string>
              options={[{ value: 'claude', label: 'Claude Sonnet' }, { value: 'gpt', label: 'GPT-5' }, { value: 'local', label: '本地模型' }]}
              placeholder="选择模型…"
              value={model}
              onChange={(v) => setModel(v)}
            />
          </EGField>
          <EGField label="数值选项（数字 2 不变成字符串）">
            <EGSelect<number>
              options={[{ value: 1, label: '低' }, { value: 2, label: '中' }, { value: 3, label: '高' }]}
              value={numVal}
              onChange={(v) => { setNumVal(v); console.log('num option type:', typeof v) }}
            />
          </EGField>
          <EGField label="开关">
            <div className="eg-switch-examples">
              <label><EGSwitch checked={sw} onChange={setSw} />任务通知</label>
              <label><EGSwitch checked={sw2} onChange={setSw2} />声音提醒</label>
              <label><EGSwitch defaultChecked disabled />锁定开启</label>
              <label><EGSwitch disabled />锁定关闭</label>
            </div>
          </EGField>
          <EGField label="复选（可多选）">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}>
              <EGCheck label="启用自动保存" checked={checks.auto} onChange={(e) => setChecks((s) => ({ ...s, auto: e.target.checked }))} />
              <EGCheck label="联网研究" checked={checks.web} onChange={(e) => setChecks((s) => ({ ...s, web: e.target.checked }))} />
              <EGCheck label="锁定选中" defaultChecked disabled />
              <EGCheck label="锁定未选" disabled />
            </div>
          </EGField>
          <EGField label="单选（同名单选互斥）">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}>
              <EGRadio name={scopeName} label="全局自动" checked={radio === 'global'} onChange={() => setRadio('global')} />
              <EGRadio name={scopeName} label="厂商内自动" checked={radio === 'vendor'} onChange={() => setRadio('vendor')} />
              <EGRadio name={scopeName} label="固定模型" checked={radio === 'fixed'} onChange={() => setRadio('fixed')} />
            </div>
          </EGField>
        </div>
      </Section>

      {/* 卡片 · 徽标 · 通知 */}
      <Section title="卡片 · 徽标 · 通知" subtitle="四类通知、徽标、卡片">
        <div className="eg-grid-auto">
          <EGCard title="文档成果" elevated>
            <p className="muted" style={{ margin: 0 }}>Word / Excel / PPT / PDF 生成与预览。</p>
          </EGCard>
          <EGCard title="代码成果">
            <p className="muted" style={{ margin: 0 }}>多文件修改差异审查、逐块接受。</p>
          </EGCard>
          <EGCard title="研究结论" paddingless>
            <div className="eg-card__body">
              <p className="muted" style={{ margin: 0 }}>联网来源引用、原文定位。</p>
            </div>
          </EGCard>
        </div>
        <div style={{ marginTop: 'var(--eg-s3)', display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <EGTag>默认</EGTag>
          <EGTag variant="ok">已完成</EGTag>
          <EGTag variant="warn">待复核</EGTag>
          <EGTag variant="err">失败</EGTag>
          <EGTag variant="brand">新特性</EGTag>
          <EGBadge variant="brand">品牌</EGBadge>
          <EGBadge variant="gold">中国金</EGBadge>
        </div>
        <div style={{ marginTop: 'var(--eg-s3)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <EGNotice variant="success"><b>修复完成</b> · 会话恢复审批重放 11/11 通过。（示例）</EGNotice>
          <EGNotice variant="warning"><b>警告</b> · 429 冷却中，已切换到备用服务。（示例）</EGNotice>
          <EGNotice variant="error"><b>错误</b> · 安装包未签名，发布校验已阻断。（示例）</EGNotice>
          <EGNotice variant="info"><b>提示</b> · 新版本可用升级。（示例）</EGNotice>
        </div>
      </Section>

      {/* Agent 专用：审批（差异/删除/审批三分离 + 风险场景切换） */}
      <Section title="Agent 专用 · 审批卡片" subtitle="查看差异只展示变更。限时允许、仅本次允许和拒绝同等醒目。删除确认另有独立示例。">
        <EGApproval
          requests={approvalRequests}
          sessionId="showcase-20261224-A"
          requestId={requestId}
          toolName="覆盖写入文件"
          objects={[
            { label: '对象', value: 'src/renderer/src/design-system/ComponentShowcase.tsx' },
            { label: '操作', value: 'write (覆盖)' },
            { label: '上下文', value: '会话 #20261224-A' }
          ]}
          risk={risk}
          scope="本次会话 · 仅设计系统目录"
          deadline="30 分钟内有效"
          status={status}
          onDiff={() => setDiffOpen(true)}
          decisions={
            status === 'pending'
              ? [
                  { id: 'allow-limited', label: '限时允许', onClick: () => approve('限时允许') },
                  { id: 'allow-now', label: '仅本次允许', onClick: () => approve('仅本次') },
                  { id: 'reject', label: '拒绝', onClick: reject }
                ]
              : []
          }
        />
        {/* DS-02：风险场景切换 —— 无来源/低/中/高/未知逐组可见 */}
        <div style={{ marginTop: 'var(--eg-s4)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 'var(--eg-fs-sm)', color: 'var(--eg-text-dim)' }}>风险场景（演示）：</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {[['none', '无来源'], ['low', '低风险'], ['medium', '中等'], ['high', '高风险'], ['unknown', '来源未知']].map(
              ([k, l]) => (
                <EGButton key={k} size="sm" variant={riskMode === k ? 'primary' : 'ghost'} onClick={() => setRiskMode(k as typeof riskMode)}>
                  {l}
                </EGButton>
              )
            )}
          </div>
        </div>
        <div style={{ marginTop: 'var(--eg-s3)', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <EGButton size="sm" variant="ghost" onClick={resetApproval}>重置审批</EGButton>
          <span className="muted" style={{ fontSize: 'var(--eg-fs-sm)' }}>{log}（示例）</span>
        </div>

        {/* 独立的删除确认示例（与审批解耦） */}
        <div style={{ marginTop: 'var(--eg-s3)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <EGButton size="sm" variant="danger" onClick={() => setDeleteOpen(true)}>删除示例（独立弹窗）</EGButton>
          <span className="muted" style={{ fontSize: 'var(--eg-fs-sm)' }}>审批区的“查看差异”不会触发此删除。</span>
        </div>
      </Section>

      {/* 上下文 · 进度 · 加载 · 空态 */}
      <Section title="上下文 · 进度 · 加载 · 空态" subtitle="上下文用量显式/推断级别、空数据提示">
        <div className="eg-grid-auto">
          <EGCard title="上下文用量">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <EGContextBar used={32000} max={200000} />
              <EGContextBar used={150000} max={200000} />
              <EGContextBar used={196000} max={200000} />
            </div>
          </EGCard>
          <EGCard title="任务状态">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <EGButton variant="ghost" loading>构建中</EGButton>
                <EGTag variant="info">3 / 7</EGTag>
              </div>
              <div className="eg-progress"><span style={{ width: '43%' }} /></div>
              <EGButton variant="secondary" block>重试</EGButton>
            </div>
          </EGCard>
          <EGCard title="空数据">
            <div className="eg-empty">
              <span style={{ fontSize: 28 }} aria-hidden="true">📭</span>
              <div>暂无任务</div>
              <div className="muted" style={{ fontSize: 'var(--eg-fs-sm)' }}>点击「新建任务」或从历史恢复。</div>
              <EGButton size="sm" variant="primary">新建任务</EGButton>
            </div>
          </EGCard>
        </div>
      </Section>

      {/* 令牌速查 */}
      <Section title="视觉参数规范（令牌速查）" subtitle="集中管理，支持深浅 / 紧凑 / 舒适；值与 brand.ts 同步">
        <div className="eg-grid-auto">
          <TokenCard title="高度" value={`${heights.join(' · ')}px（${density === 'compact' ? '紧凑' : '舒适'}）`} />
          <TokenCard title="圆角" value="控件 8 · 卡片 12 · 弹窗 16px" />
          <TokenCard title="图标" value="16 / 18 / 20 / 24px" />
          <TokenCard title="间距" value="4 / 8 / 12 / 16 / 24 / 32px" />
          <TokenCard title="字号" value="正文 14 · 辅助 12-13 · 标题 20-24" />
          <TokenCard title="品牌色" value="#D60000 · #FFC700" />
        </div>
      </Section>

      {/* 演示差异弹窗（审批“查看差异”专用，只展示前后内容，不做决定） */}
      <EGModal open={diffOpen} title="查看差异：文件变更" onClose={() => setDiffOpen(false)}>
        <pre style={{ margin: 0, fontSize: 'var(--eg-fs-sm)', overflowX: 'auto' }}>
{`- const EGInput = forwardRef(function EGInput(props) {
+ const EGInput = forwardRef(function EGInput({error, prefix, suffix}, ref) {
    return (
-     <input {...props} />
+     <span className="eg-input">
+       <input {...props} />
+       {prefix && <affix/>}{suffix && <affix/>}
+     </span>
    )
`}</pre>
        <div className="muted" style={{ fontSize: 'var(--eg-fs-sm)', marginTop: 8 }}>
          仅展示变更，关闭不做出任何决定。
        </div>
      </EGModal>

      {/* 删除确认弹窗（独立） */}
      <EGModal
        open={deleteOpen}
        title="确认删除本任务？"
        onClose={() => setDeleteOpen(false)}
        footer={
          <>
            <EGButton variant="ghost" onClick={() => setDeleteOpen(false)}>取消</EGButton>
            <EGButton variant="danger" onClick={() => setDeleteOpen(false)}>删除</EGButton>
          </>
        }
      >
        <p style={{ margin: 0 }} className="muted">
          此操作不可撤销，相关成果将保留在恢复中心。
        </p>
      </EGModal>
    </div>
  )
}

function Section({ title, subtitle, children }: { title: React.ReactNode; subtitle?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section style={{ marginBottom: 'var(--eg-s8)' }}>
      <h2 style={{ fontSize: 'var(--eg-fs-h2)', margin: '0 0 var(--eg-s2)' }}>{title}</h2>
      {subtitle && <p className="muted" style={{ margin: '0 0 var(--eg-s5)', maxWidth: 720 }}>{subtitle}</p>}
      {children}
    </section>
  )
}

function Row({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'var(--eg-s3)', marginBottom: 'var(--eg-s3)' }}>
      {children}
    </div>
  )
}

function TokenCard({ title, value }: { title: string; value: string }) {
  return (
    <div className="eg-card" style={{ padding: 'var(--eg-s4)' }}>
      <div style={{ fontWeight: 600, marginBottom: 6 }}>{title}</div>
      <div className="muted" style={{ fontSize: 'var(--eg-fs-sm)' }}>{value}</div>
    </div>
  )
}
