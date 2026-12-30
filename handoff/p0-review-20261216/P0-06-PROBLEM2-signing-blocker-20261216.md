# P0-06 / Problem 2 签名与覆盖升级 — 阻塞说明（2026-12-16）

## 结论
- **数据完整性 / 覆盖升级保留逻辑**：已完成，并被守卫验证通过（`test:upgrade-retention` → `P0-06 OK`）。
- **安装包签名**：阻塞于环境——本地无 `signtool`、无可信 Authenticode 证书；签名由 **SignPath CI 外部服务** 执行（见 `.signpath/artifact-configuration.xml`）。本沙箱无法完成最终签名。

## 已验证（本环境可确定性通过）
| 检查 | 命令 | 结果 |
|---|---|---|
| 覆盖升级数据零丢失 + 版本不回退 | `npm run test:upgrade-retention` | P0-06 OK |
| 安装包/配置结构（forceCodeSigning、deleteAppDataOnUninstall） | `node scripts/validate-windows-signing.mjs`（配置段） | PASS |
| 代码编译（electron-vite） | `npm run build` | exit 0 |
| 原生依赖（tree-sitter C++20 for Electron 44.4.5） | `npm run prepare:native-build` | exit 0 |
| 守卫缺失输入默认阻断 | 三守卫（default / `--optional`） | 阻断 / 放行符合预期 |

## 阻塞点：可信签名（需 SignPath CI）
`.signpath/artifact-configuration.xml` 声明的签名对象：
```xml
<pe-file path="EastGenesis-*-windows-x64-unsigned-preview.exe"><authenticode-sign /></pe-file>
```
即：本地产出**未签名**预览安装包 → 提交 SignPath CI → 由 SignPath 的 HSM 证书进行 Authenticode 签名 → 返回已签名安装包。

本环境实测：
- `signtool`：PATH 与 `%ProgramFiles(x86)%` 均不存在。
- `certutil -store`：当前用户证书库无 Authenticode 签名证书。
- 无 SignPath API token / 相关环境变量。

因此无法在本地产出"可信签名"安装包；`validate-windows-signing.mjs` 对实物验签为**强制阻断**（已按 Problem 4 改为 true），未签名的安装包在该守卫上必然 FAIL——这是**预期且正确**的行为，直到签名由 SignPath CI 完成。

## 重建 0.1.9 的正确流程（含 1215 修复 + 可信签名）
1. ** bump 版本号**（不要原地重建 0.1.9）：`npm version patch` → 0.1.10。
   原因：`validate-build-uniqueness.mjs` 的 build-log 覆盖检测会判定"同一通道+同版本出现不同哈希=覆盖"而失败（P0-04 设计行为，强制版本号前进而非静默覆盖）。
2. 本地构建未签名产物：
   `node scripts/clean-windows-preview-artifacts.mjs && npm run build && npm run prepare:native-build && node scripts/write-build-log.mjs && electron-builder --config electron-builder.windows-preview.cjs --win --x64 --publish never`
3. 提交 `dist/EastGenesis-*-windows-x64-unsigned-preview.exe` 至 SignPath CI 完成 Authenticode 签名。
4. 用已签名产物跑 `node scripts/validate-windows-signing.mjs --artifact dist/EastGenesis-0.1.10-windows-x64-unsigned-preview.exe` → 应 PASS（验签阻断解除）。
5. 发布正式版本并更新 `dist/latest.yml`。

## 说明：为何不在此环境直接重建 0.1.9
- 原地重建 0.1.9 会触发 P0-04 覆盖检测（同版本新哈希）→ 守卫失败；这正是"禁止静默覆盖已发布版本"的设计。
- 即便重建，本地也无法可信签名，产物仍为未签名 → 不能解决 Problem 2 的"可信签名"目标。
- 因此当前 `dist/` 保留为复验参考产物；最终已签名版本由 SignPath CI 流水线产出。
