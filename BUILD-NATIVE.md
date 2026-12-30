# EastGenesis 原生模块打包(无 VS)跳过编译方案

Electron 44 打包时 `@electron/rebuild` 会尝试为原生模块编译。本机无 Visual Studio/MSVC
(`buildFromSource=false` 仍走 node-gyp → 需 `cl.exe` → `Could not find any Visual Studio`)。
以下方案让 `@electron/rebuild` **直接使用预编译 `.node` 并跳过编译**,无需 VS。

## 原理
`@electron/rebuild` 的跳过判定(来自 `lib/rebuild.js` / `lib/module-type/`):

1. **prebuildify(按文件名)** — force 时也生效。模块在 `devDependencies` 含 `prebuildify`
   时,`Prebuildify.findPrebuiltModule()` 会查找
   `prebuilds/<platform>-<arch>/{electron,node}.napi.node`(或 `electron.abi<ABI>.node`)。
   命中即跳过(node-gyp 不跑)。
2. **`.forge-meta`(alreadyBuiltByRebuild)** — 仅当 `!force` 时生效。
   文件: `node_modules/<pkg>/build/Release/.forge-meta`,内容为 `<arch>--<ABI>`。
   Electron 44 → `getAbi('44','electron')=149` → 内容为 `x64--149`。

node-pty / tree-sitter 系列均为 **napi 预编译**(ABI 稳定,Electron 44 可直接加载),
因此用方案 1(prebuildify 文件名命中)即可,force 也不怕。

## 已落地的操作
- tree-sitter + 6 个 tree-sitter-*(`tree-sitter-typescript` 等):各包
  `prebuilds/win32-x64/` 下已有 `node.napi.node`、`electron.napi.node`
  (复制自原 `*.node`,napi 同一文件)。其自身 loader(`node-gyp-build`)优先找
  `<pkg>.node`,不受影响。
- node-pty:非 napi,但已在 `devDependencies` 加 `"prebuildify":"^6.0.0"`,并在
  `prebuilds/win32-x64/` 加 `node.napi.node`、`electron.napi.node`(复制自 `pty.node`)。
  运行时 node-pty 的 `scripts/prebuild.js` 仍加载原 `pty.node`;`node.napi.node`
  仅用于跳过编译。代码中 `src/main/terminal.ts` 已对 `import('node-pty')` 做降级兜底。

## 验证
- 构建:`npx electron-builder --win --x64 --publish never` → 日志
  `finished moduleName=node-pty/tree-sitter*` + `completed installing native dependencies`
  (无 node-gyp 报错)。
- 运行时:`node ./node_modules/electron/cli.js` 加载 `require('tree-sitter')` /
  `require('node-pty')` 均成功;`new Parser()`、`setLanguage(ts)` 可用;终端 graceful degrade。

## 若需重建
上述改动在 `node_modules/` 内(不写入仓库源码)。fresh `npm install` 后需重放:
1. 7 个 tree-sitter* 各拷贝 `prebuilds/win32-x64/<pkg>.node` → `node.napi.node` + `electron.napi.node`。
2. node-pty:`devDependencies` 加 `prebuildify`,并拷贝 `prebuilds/win32-x64/pty.node` →
   `node.napi.node` + `electron.napi.node`。
(或改用方案 2:给各模块写 `.forge-meta` = `x64--149`,并保证构建不带 `--force`。)
