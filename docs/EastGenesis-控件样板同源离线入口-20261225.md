# 控件统一整改 · 同源离线预览指引

2026 年 12 月 25 日 · EastGenesis 0.1.9 · 对应 DS-08「未提供同源离线入口」

## 为什么有此指引

原整改前存在一份独立静态文件 `design-system/control-showcase.html`（56,582 字节，
自述由 AI 生成，与真实控件不同步）。它为脱离控件真实类名与令牌、且与 `components.css`
各自维护，是造成「样式不一致、误用旧实现」的根因之一，现已删除。

本控件库的唯一真实来源为 React 组件源码（`ComponentShowcase.tsx` →
`components/*` → `components.css`）。以下「离线入口」即从这同一份 React 样板实时渲染，
不再复制一份静态 HTML。

## 同源离线入口（开发态）

- 命令：`npm run dev`（`electron-vite dev`，Electron 44.4.5，本地无网络）。
- 启动后在任意页面（含冷启动首启页）按下快捷键即可打开控件样板：
  - Windows/Linux：`Ctrl` + `Shift` + `D`
  - macOS：`⌘`（Cmd）+ `Shift` + `D`
- 也可用全局属性手动开关（同一宿主，重开即替换，无残留）：

  ```js
  window.egShowcase = true   // 打开（挂载 ComponentShowcase）
  window.egShowcase = false  // 关闭（卸载宿主）
  ```

- 来源与用途：渲染的是当前仓库真实组件（EGButton / EGApproval / EGInput / EGSelect 等），
  直接读取 `design-tokens.css` 与 `components.css`。用于评审尺寸、深浅主题、紧凑档、
  审批与弹窗交互、可访问性焦点顺序，与正式控件同源同貌。

## 入口与打包边界

- 入口模块 `design-system/showcase-mount.tsx` 与样板页 `design-system/ComponentShowcase.tsx`
  仅由 `src/renderer/src/main.tsx` 在 `import.meta.env.DEV === true` 时动态导入。
- 正式构建（`npm run build`）输出：
  - 不含任何样板宿主（`eg-showcase-host`）、快捷键与「(示例)」演示文案；
  - 保留 `--eg-brand-red:#D60000` 等令牌与组件类（`eg-approval__obj` 等），供页面按
    `import { EGButton } from '…'` 公共入口引入后正确落样式；
  - 不改动 `PermissionBar.tsx` 与主进程执行路径。

## 旧独立 HTML 的处理

- `design-system/control-showcase.html` 已删除（已存档于整改前证据）。
- 不再有任何静态副本进入正式 `out/renderer` 或 `dist`。
- 若日后需一份完全脱离 Vite 的静态快照，应从 `npm run build` 后的产物快照生成，并明确标注
  为「快照」，不得以它替代上述 React 样板作为真值来源。

## 校验约定

- 真值来源：`ComponentShowcase.tsx` 与 `components.css`（DEV 态渲染结果）。
- 正式发布前：`npm run build` 后确认 `out/renderer/assets` 中无 `eg-showcase-host`、
  无 `egShowcase` 字样、无 `control-showcase` 残留；令牌与组件类齐全。
