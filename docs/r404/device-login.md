# 设备登录的撤销、重复发起和并发轮询

在普通设置和快速设置同时验证从申请到写回的完整顺序。`7846fac3` 事前冻结[场景约定](device-login-protocol.md)、[真实授权服务的测试入口](../../scripts/verify-r404-device-login.cjs)和[合成传输](../../scripts/lib/r404-device-login.cjs)。首轮 **17/67**，改动后 **67/67**。[两轮原始输出摘要和全部失败行](device-login-results.json)可对照。

| 观察 | 旧版出现的场景数 | 修改后 |
| --- | ---: | ---: |
| 已被替换或失效的操作仍返回可用结果 | 34 | 0 |
| 旧操作在后续变更后仍写回状态 | 31 | 0 |
| 失效后仍发起下一步模拟请求 | 19 | 0 |
| 模型列表返回前已出现临时账号或配置变更 | 10 | 0 |
| 并发轮询重复交换设备码 | 2 | 0 |

同一场景可能触发多条，不能相加。原来的普通登录在设备码返回时就写入“未配置”，失败会覆盖有效登录。快速设置会先创建连接，等待列出模型，再决定保留或撤销。当另一操作插入等待期间，旧的轮询仍可能写回，甚至覆盖新登录。

## 修正

- [登录流程](../../src/main/provider/providerDeviceLogin.ts)在请求地址发现前就登记操作。按连接或快速设置的服务隔离。再次发起会替换旧操作，新操作失败也不恢复旧操作。并发轮询共享正在进行的交换。保留服务器要求继续等待的行为，失效和拒绝必须终止。
- 对接收方、连接代次、配置修订、当前授权状态和[账号身份](../../src/main/provider/providerAuthorizationStore.ts)做复核。即使同一账号重新登录也能区分原登录和新登录。账号身份快照不保留凭据，常规刷新和读取用量不产生新身份。
- [服务写回](../../src/main/provider/providerAuthorizationService.ts)在模型发现完成后才创建连接或保存账号。只在同步写入期间持有现有配置锁。首次换取令牌和刷新同一授权分别处理，旧的已授权连接不会因一次失败申请而被清空。

## 复跑与边界

```powershell
node --import tsx scripts/verify-r404-device-login.cjs
node --import tsx scripts/verify-r404-authorization-refresh.cjs
node --import tsx scripts/verify-r404-authorization-dispatch.cjs
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.node.json
```

六组邻近检查均退出 0，分别为刷新、模型发送、凭据资格、冻结续接资格、身份轮换和路由。主进程类型检查通过。本轮无外部请求，未打开真实登录、系统凭据库或用户浏览器。进程在账号文件与连接文件两次持久化之间被中断、跨实例同步及真实服务行为仍需独立验证。
