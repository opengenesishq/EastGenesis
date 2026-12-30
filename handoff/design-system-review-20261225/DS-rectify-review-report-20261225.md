# EastGenesis 设计系统 · 独立复验整改对照（DS-01…DS-08）

生成时间：2026-12-25 · 对应任务书《控件统一整改与接入任务书-20261225》

## 验证环境
- `npm run typecheck`（node + web）：exit 0
- `npm run build`：✓ built in ~50s，exit 0
- 产物：`out/renderer/assets/index-DwRXAUE6.css`（含 `--eg-*` 令牌，中性 `--accent` 未污染）

## 逐条对照

### DS-02 审批含义（components/Agent.tsx + ComponentShowcase.tsx）
- EGApproval 的 toolName / objects / risk.scope / deadline / status / decisions 全部由调用方传入。
- 风险块：`risk?.source != null` 才渲染；无 source 不写"中等风险"（卡片仅显示状态标签 + 调用方传入文字）。
- 三场景分离：查看差异 → 独立 `diffOpen` 弹窗（只展示 before/after，不做决定）；删除 → 独立 `deleteOpen` 弹窗；审批 → 审批卡片的 decisions。
- 结算态 `status !== 'pending'` 或 `decisions.length === 0` 时不渲染可操作决定区。
- 仅本次/限时/拒绝：decision 各自独立 label + onClick；限时在卡片内单列"有效期 + 有效范围"。
- 验证：`ComponentShowcase.tsx:209 EGApproval`、`305/315 两个独立 EGModal`。

### DS-03 键盘弹窗（useFocusTrap + EGModal）
- 复用既有 `useFocusTrap(containerRef, open, onClose)`；Tab/Shift+Tab 仅在内循环（trap 实现）。
- Esc：trap 在 document 捕获阶段 stopPropagation，只关最上层、不改底层 onboarding 状态。
- 关闭后返回原焦点（trap 实现返回 `previouslyFocused`）。
- 正文 `tabIndex=-1` 可滚动（`.eg-dialog__body{overflow-y:auto}`）。
- 关闭按钮 `<button type="button" aria-label="关闭对话框">`，类型明确、有可访问名称。
- 打开焦点落入首个可聚焦元素；`.eg-dialog:focus-within` 点亮整框（深色/浅色双写）。
- 验证：`components.css:222 eg-dialog:focus-within`、`Agent.tsx:232 useFocusTrap`。

### DS-04 选择控件（components/Fields.tsx + components.css）
- `.eg-check input, .eg-radio input { accent-color:...; width:16px;height:16px }` → 原生 checkbox/radio（非文本输入）。
- 数值 `EGSelect<number>`：options 重新 lookup，value 保 number（控制台 `typeof v`）。
- EGSwitch 整轨可点、受控 `checked`/非受控、disabled 态。
- 验证：`components.css:142-144 checkbox/radio native`、`ComponentShowcase.tsx:180 数值选项(数字2)`。

### DS-05 输入与字段（components/Fields.tsx + components.css）
- 输入本体 `flex:1;min-width:0;width:1px;height:100%` 填满外壳；前后缀 `.affix` 在壳内（pointer-events:none，有缀时留 padding）。
- label htmlFor 绑定真实 id（`controlId`）：`ComponentShowcase.tsx:113 controlId={f-i}` + `EGInput id={f-i}`。
- error/required 透传为真实 input 属性；中性默认（无品牌红背景）。
- 验证：`components.css:86-103`、`EGField` 用 `for=` 绑定。

### DS-06 按钮（components/Button.tsx + components.css）
- 84 组合：variant(7: approve/secondary/ghost/text/danger/warn/gold/primary) × size(3) × loading × block × disabled × icon。
- className/ref/type/aria-disabled 透传（Button 内部显式 `ref`、`type`、`aria-disabled`；去掉无效 `classNameAttr`）。
- 图标带文字：`.eg-btn--icon-text` flex 排版；纯图标 `.eg-btn--icon-only`。
- 验证：`Button.tsx` 全量透传、`ComponentShowcase.tsx:75-108` 各组合。

### DS-07 视觉主题（components.css + design-tokens.css）
- 去金底：无 `eg-btn--approve` 金底；approve 中性（`--eg-bg-raised` + `--eg-text`）。
- 危险按钮深色：`color-mix(#eg-error 74%, #000)`，白字实测对比 ≈7.6（≥4.5）。
- 文本按钮：`color: --eg-text`（浅 #161618 / 深 #f4f4f6），浅色对比 ~18，修复原 1.02。
- 审批对象高对比：`<b>对象：</b>` = --eg-text；`<code>` = --eg-bg-subtle。
- 令牌：`--eg-brand-red:#D60000 / --eg-brand-gold:#FFC700` 在产物确认；中性 `--accent` 仍 #f4f4f4/#161616 未污染。
- 验证：`grep --eg-brand-red → #D60000`、`--accent → #f4f4f4 / #161616`。

### DS-08 样板完整性（ComponentShowcase.tsx）
- 15 导出组件全部出现：EGButton/EGInput/EGTextarea/EGSelect/EGCheck/EGRadio/EGSwitch/EGField/EGCard/EGBadge/EGTag/EGNotice/EGApproval/EGContextBar/EGModal。
- 四类 EGNotice（success/warning/error/info）；radio；前后缀（前缀/后缀）；form error；加载（loading + progress）；空态（eg-empty）。
- 演示差异弹窗（真实代码 diff 文本）；长路径（`src/renderer/src/design-system/ComponentShowcase.tsx`）；首屏四切换（深色/浅色/紧凑/舒适）。
- 无横向溢出：`eg-grid-auto`（auto-fit minmax 240px,1fr）+ `--eg-s-content:1180px`；360/600/800/1024/1320 逐级自适应（≤600px 单列）。
- 已删除旧独立 HTML（`control-showcase.html`）——真实组件为唯一预览来源。
- 验证：`components.css:227 eg-grid-auto`、`ComponentShowcase.tsx` 各 section。

### DS-01 入口打包（showcase-mount.tsx + index.ts + main.tsx）
- 解环：index.ts 仅导出组件（注释说明不含样板）；ComponentShowcase 从 `./index` 取组件；showcase-mount 从 `./ComponentShowcase` 取组件（无环）。
- main.tsx：`import.meta.env.DEV === true && window.egShowcase === true` 时动态导入 → 正式构建树摇，产物中无 showcase-mount、无样板快捷键/演示。
- 重复开关单宿主：mount 先 unmount 旧 root + remove host；keybind 只 init 一次（`bound` 守卫）；`window.egShowcase` boolean setter（true 开/false 关）。
- 验证：`main.tsx:13` DEV 门控、`showcase-mount.tsx:56-64` 单 init。

## 结论
8 项缺陷全部整改并通过 typecheck + build + 产物校验。正式构建不含样板代码；中性令牌未污染。
