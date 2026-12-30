# 改稿取回与原问答恢复

2026 年 12 月 28 日 · EastGenesis 桌面源码

编辑重发没有产生工具效果且失败时，先恢复原问答。打开原问题的编辑框后，可以选择“取回改稿”。如果已经输入新文字，不用旧稿覆盖。取回和取消操作都不会向模型发送请求。

- [初次检查](checks.json)覆盖 40 个用例，包括跨会话、跨项目、原始版本不同、检查点失效、附件、工具事件、重复读取和归档损坏。
- [补充中断后的检查](archive-and-interruption.json)共 66 个用例，包含前述 40 个。只有明确标记为编辑、身份和历史版本相符、没有执行证据的记录才允许恢复。检查了原文换行、连续两次重启、不同版本的记录及禁止回退的场景。
- [实际桌面操作](../draft/README.md)另测正常编辑与失败、双窗重试、强制结束进程和首次配置。最终整合构建的[常规操作](../verified/edits.json)和[强退操作](../verified/interrupts.json)按协议留档。

恢复时费用结果未知的请求只可核对或取消。取消表示停止本地重试，不能撤回已派发的请求，也不能保证免收费。旧格式或已有工具效果的记录不自动回滚。首次新建模拟连接立即强退仍有自动恢复失败的记录，详见[原始反例](../draft/first-run/anthropic-interrupt.json)。

项目脚本为 [revision-draft-archive-required.mjs](../../../scripts/revision-draft-archive-required.mjs) 和 [chat-revision-interrupted-loopback-required.cjs](../../../scripts/chat-revision-interrupted-loopback-required.cjs)，可在独立构建副本运行 `npm run test:revision-recovery:required`。
