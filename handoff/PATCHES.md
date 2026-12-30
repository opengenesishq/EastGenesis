# 补丁与实验记录

这里的补丁包含已纳入产品的历史变化、对照版本和独立提案。应用前请先看 [交接说明](../HANDOFF.md) 和相邻说明。互为替代的几版不能累加。

对 R403 直接执行时，先在独立分支使用 `git apply --check <补丁路径>`。seed1 以前置 grant1 为基础。

| 补丁 | SHA-256 |
| --- | --- |
| [context-fidelity-20261229/proposal/context-source-quotes.patch](context-fidelity-20261229/proposal/context-source-quotes.patch) | `01801efd68d3d8f1bcc8e25589b65a0aafde4ddf7c399e63db2aab06ed7b5e3b` |
| [desktop-button-repair-20261228/changes.patch](desktop-button-repair-20261228/changes.patch) | `fe7ad3296ecd0d507b9f0cf90a3a9d9e657806ac8753ced5280897658e17732b` |
| [desktop-controls-unified-20261228/changes.patch](desktop-controls-unified-20261228/changes.patch) | `82a04d4a671ea22fb565bf5da57e370c46ab965dd7ade731a31e8b0866471ee8` |
| [desktop-conversation-20261228/changes.patch](desktop-conversation-20261228/changes.patch) | `42fe82363e94371f50bb1840447fbda5d7bbd9cc488510901a5286a853df30c0` |
| [eastgenesis-r4-20261230/canvas-transfer/experiments/clarity.patch](eastgenesis-r4-20261230/canvas-transfer/experiments/clarity.patch) | `ece5d47bec1b1e6834e060813276f10d6915407ee022fcd1ae9c7c344f2a7066` |
| [eastgenesis-r4-20261230/canvas-transfer/experiments/clarity02.patch](eastgenesis-r4-20261230/canvas-transfer/experiments/clarity02.patch) | `83045ce80be12ce2b166406aeea796fa18b96482ee1d5109960cf93073397ea3` |
| [eastgenesis-r4-20261230/canvas-transfer/experiments/focus01.patch](eastgenesis-r4-20261230/canvas-transfer/experiments/focus01.patch) | `b0a015b9f248b56ba2e7737e7d986c3af4de7b103c69e3c5137aca291109f247` |
| [eastgenesis-r4-20261230/context-review/pack-02-evidence/guard.patch](eastgenesis-r4-20261230/context-review/pack-02-evidence/guard.patch) | `758bf89bd31cc6ac6c739acde98731532d6e71a7670f3782bc3e05c66d22a3f9` |
| [eastgenesis-r4-20261230/context-review/pack-02-proposal/guard.patch](eastgenesis-r4-20261230/context-review/pack-02-proposal/guard.patch) | `28b09514f297fed7376b3b3675b318910b7bcf3c43f732a1ff6a0935f3ee461d` |
| [eastgenesis-r4-20261230/context-review/r402-proposal/status-correction.patch](eastgenesis-r4-20261230/context-review/r402-proposal/status-correction.patch) | `99e097f29fec43a06d610419d2235e9816214c96281fcea9abec010eaed64766` |
| [eastgenesis-r4-20261230/context-review/r403-proposal/objective-name.patch](eastgenesis-r4-20261230/context-review/r403-proposal/objective-name.patch) | `e9f8492a60dbbb7005d7f20134e9cc442456649761cd6b3600b7fda8034e89cf` |
| [eastgenesis-r4-20261230/context-review/summary-proposal/summary-projection.patch](eastgenesis-r4-20261230/context-review/summary-proposal/summary-projection.patch) | `9b9a01ad0a5a40db804cff20382358ea8b4a76b966e4da27ea84e6ae1512e73e` |
| [eastgenesis-r4-20261230/context-review/summary-s3/summary-projection.patch](eastgenesis-r4-20261230/context-review/summary-s3/summary-projection.patch) | `26e48e3e21173d5768e49d46c87efed5bb97579b49c7c452867b9c51b0b3fc04` |
| [eastgenesis-r4-20261230/desktop/preview-lifetime/grant1.patch](eastgenesis-r4-20261230/desktop/preview-lifetime/grant1.patch) | `7dc0f7a0c14fc4819103580ebb5db837193bc642eb513ce18938caf1daf35f17` |
| [eastgenesis-r4-20261230/desktop/r403/lock-v1/proposal.patch](eastgenesis-r4-20261230/desktop/r403/lock-v1/proposal.patch) | `fc430271c8839e3b1559919a815a43c5964bb0adaa36b4b9c9b88d20d461438a` |
| [eastgenesis-r4-20261230/desktop/r403/lock-v2/proposal.patch](eastgenesis-r4-20261230/desktop/r403/lock-v2/proposal.patch) | `b72c12c98bc6def886606fca76846f5270478f06f26bc0fe2e2d1f753793950e` |
| [eastgenesis-r4-20261230/desktop/r403/warm1/proposal.patch](eastgenesis-r4-20261230/desktop/r403/warm1/proposal.patch) | `c0adfe5e256987d7a10b83c22ea33c5e89b56e19b6153ee4a28af97c83032efe` |
| [eastgenesis-r4-20261230/desktop/seed1/proposal.patch](eastgenesis-r4-20261230/desktop/seed1/proposal.patch) | `63f634f70b3ad9ad725a7148d7117b102458e0eb95752b208425d08725c39707` |
| [eastgenesis-r4-20261230/edit-lab/scope1.patch](eastgenesis-r4-20261230/edit-lab/scope1.patch) | `09518b4f27a98314de5d03db0722ae9ab0f682021b213c431820e131c098e365` |
| [eastgenesis-r4-20261230/parallel/bench/hot3.patch](eastgenesis-r4-20261230/parallel/bench/hot3.patch) | `aafc940bc76b60e2789233eaca9decdaf089d749af4bdd30d39e0684ffefebfa` |
| [eastgenesis-r4-20261230/parallel/bench/rotate1.patch](eastgenesis-r4-20261230/parallel/bench/rotate1.patch) | `bcc7f073e23ad174efae87f75b5a8a4baf35b7c977812a75d7b3f9d0a4edf854` |
| [eastgenesis-r4-20261230/parallel/bench/rotate2.patch](eastgenesis-r4-20261230/parallel/bench/rotate2.patch) | `ee03428ddbe4deb33d9e6b926b635a42d76ca397d15c9af24198f52e00cc116c` |
| [eastgenesis-r4-20261230/parallel/bench/rotate3.patch](eastgenesis-r4-20261230/parallel/bench/rotate3.patch) | `9181372ba7a3296481bd0338710d81cea65a6da7983c263a6b531a0e34aa1d10` |
| [eastgenesis-r4-20261230/parallel/bench/rotate4.patch](eastgenesis-r4-20261230/parallel/bench/rotate4.patch) | `73bcca259d7bc9ec5516ca2f2ebdde7407bfcaa5dd4525ef23b98a0466322965` |
| [eastgenesis-r4-20261230/parallel/bench/turn2.patch](eastgenesis-r4-20261230/parallel/bench/turn2.patch) | `7f16be2cb6c818d3517826be5a61c2d624de63e68f6c3d65c188a9723361eca5` |
| [eastgenesis-r4-20261230/parallel-budget/draft-recovery/navigation/navigation.patch](eastgenesis-r4-20261230/parallel-budget/draft-recovery/navigation/navigation.patch) | `d6d8e796e6b95a2bb5aaf59f180f0f36cede207f0f3ecfc423e65ad36c1deea5` |
| [eastgenesis-r4-20261230/parallel-budget/draft-recovery/pending-review.patch](eastgenesis-r4-20261230/parallel-budget/draft-recovery/pending-review.patch) | `336c5a165485da3e6eb697c4aa4f3fe76d7c54c6f846bf3a699a211b282f3653` |
| [eastgenesis-r4-20261230/ui-probes/controls-dev/focus.patch](eastgenesis-r4-20261230/ui-probes/controls-dev/focus.patch) | `8de32c99ea5d2c8ffcef4a161d331141f85b900d4d53c92d13618c6f83ed0247` |
| [eastgenesis-r4-20261230/ui-probes/controls-dev/limits.patch](eastgenesis-r4-20261230/ui-probes/controls-dev/limits.patch) | `dbb2631357ea61ebb129f77df7e37a39c5550e3e3184f74f9cfa8a18198b818c` |
| [eastgenesis-r4-20261230/ui-probes/controls-dev/probe.patch](eastgenesis-r4-20261230/ui-probes/controls-dev/probe.patch) | `b1d941e5030de2094fe0876b8ed3df58204816b5c85bd3dceffc0750d47dfe58` |
| [eastgenesis-r4-20261230/ui-probes/controls-dev/rotate.patch](eastgenesis-r4-20261230/ui-probes/controls-dev/rotate.patch) | `ba3ae99669bcc21fca7d28efa83cdc70bb13c9366978bea609d7bf3db77f42b2` |
| [eastgenesis-r4-20261230/ui-probes/knowledge/citations.patch](eastgenesis-r4-20261230/ui-probes/knowledge/citations.patch) | `826e7b6a97a0986729595891a7d6ae19f5c4c04b6baf6d63485b21e607f38713` |
| [eastgenesis-r4-20261230/ui-probes/knowledge/dev/integration/connectors.patch](eastgenesis-r4-20261230/ui-probes/knowledge/dev/integration/connectors.patch) | `a6170d6b7551bd94bc95fbe4de5ceaff23c5ebdbe199e73e31a3981be9417fbb` |
| [eastgenesis-r4-20261230/ui-probes/knowledge/dev/titles/same-title-v2.patch](eastgenesis-r4-20261230/ui-probes/knowledge/dev/titles/same-title-v2.patch) | `f859e091a9a335c06d29901ae01495df02e134cb969e964457db9df739cd2f51` |
| [eastgenesis-r4-20261230/ui-probes/knowledge/dev/titles/same-title-v3.patch](eastgenesis-r4-20261230/ui-probes/knowledge/dev/titles/same-title-v3.patch) | `95f5ea89af379a52195f5fb2c01a6ecb5e9826588534fbbb25c0cc559bff894e` |
| [eastgenesis-r4-20261230/ui-probes/knowledge/dev/titles/same-title.patch](eastgenesis-r4-20261230/ui-probes/knowledge/dev/titles/same-title.patch) | `7c6379fd23e4cf07bff5cf2e16ffb932e1bd46e48a274b5d59bd9211291aac44` |
| [eastgenesis-r4-20261230/ui-probes/knowledge/evidence-lab/coverage-v1.patch](eastgenesis-r4-20261230/ui-probes/knowledge/evidence-lab/coverage-v1.patch) | `b54454906015faa0bd046fc4b8ffcb99014741923610c49f7ac6e20ed995e553` |
| [eastgenesis-r4-20261230/ui-probes/knowledge/project.patch](eastgenesis-r4-20261230/ui-probes/knowledge/project.patch) | `53133ba302bc8e0aee7d8cedc85c5ff62c9e534916c2ebef609b80c16717bad5` |
| [eastgenesis-r4-20261230/ui-probes/qa01/restore-live.patch](eastgenesis-r4-20261230/ui-probes/qa01/restore-live.patch) | `9668d36e9145c4c1ebeb4d472d4261b51bb413728dd3b542a5d6f251b93077a4` |
