# 控件登记与桌面协作焦点

## r403 同版核验

[六项结果](../controls/r403/board.json)及[证据汇总](../controls/r403/review.json)覆盖 120 个文件中的 570 处标记，R3 为 567 处。检查[203 行登记](../controls/r403/limits.csv)，没有超出上限，也没有闲置余量。[数量变动](../controls/r403/changes.csv)保留逐文件差异。DS-05 专项通过，DS-01 至 DS-04 和 E2E-01 保留部分验证。核心入口采用[同一候选完整复跑](../r403/core-replay.json)。

## 键盘路径

r402 隔离副本复现了一个用户可见问题。从窗口列表进入预览，再返回列表，8 次焦点切换全部落在页面根节点，下一次 Tab 需要重新找位置。保留[修复前轨迹](panelbefore/results.json)、[修复后轨迹](panelafter/results.json)、[差异](focus.patch)和[对照摘要](focus.json)。开发对照覆盖中文、英文、浅色、深色和 360、1080 像素，旧实现 0/8，调整后 8/8。

r403 的[同版记录](../keyboard/r403/review.json)由[键盘脚本](../keyboard.py)从两个独立运行结果核验。用了真实组件和模拟窗口。未访问真实桌面、厂商服务或系统读屏软件。

| 操作 | 同版结果 | 重点 |
|---|---|---|
| [标准窗口](../keyboard/r403/standard/results.json) | 100/100，焦点 8/8 | 进入预览后聚焦筛选框，返回后找回原窗口按钮 |
| [窗口标识变化](../keyboard/r403/rotated/results.json) | 108/108，焦点 9/9 | 同名窗口不能按标题猜选。原标识已失效时回到搜索框。迟到的回执不能抢走用户新选中的焦点 |

[轮换输入](rotate.patch)只应用于隔离副本中的测试脚本。两组有重复步骤，不能把结果简单相加当作独立验收项。仍需补齐文件、Office 预览、修订和冲突页的实机键盘路径。

## 登记上限

[开发对照](limits.json)查到 14 个文件的 18 个文件与类别组合仍有旧上限，合计可多加 133 处。临时各回增一处时，原检查漏掉全部 18 处。[收紧上限](limits.patch)后 18 处全部被拦截。没有改变现有控件数量。扫描记录的 570 处标记含不同类别，不能用来推算用户操作次数。

[定位表](mapping.csv)仅提供回查入口。正式控件核验读取同一构建的核心、表单、显示和两条审批轨迹，分别检查布局、错误关联、控件登记、回执及焦点。自动扫描未发现登记超额，仍需逐项对照外观、热区、读屏和实际交互。

## 复查

从项目根目录执行。第一条 Python 命令只读取同版证据。新候选先用新的隔离构建和候选名运行键盘检查，再等五条轨迹归档后写入这一候选的控件结果，保留既有目录。若核心入口超时后另取新目录复跑，改用[完整复跑核验](../core_replay.py)同时写入控件与 QA 结果。

```powershell
$ui = 'test-results/eastgenesis-r4-20261230/ui-probes'
python -B -S -X utf8 "$ui/keyboard.py" r403 --verify
python -B -S -X utf8 "$ui/keyboard.py" $candidate
python -B -S -X utf8 "$ui/controls.py" $candidate --write
```

产品入口为[桌面协作键盘检查](../../../../scripts/desktop-assist-keyboard-required.mjs)。
