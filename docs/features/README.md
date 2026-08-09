# 功能专题文档索引

## 当前真相（防漂·唯一权威）

- 项目级规则只在根目录 `DEVELOPMENT.md` 维护。
- 每个功能的长期真值只在 `docs/features/<功能>/DEVELOPMENT.md` 维护。
- 阶段批次、事故处理和完成证据不写成功能长期规则，分别进入 `docs/plans/` 与 `docs/operations/`。
- 专题文档只描述正式边界、术语、所有权、公共契约、交互和长期回归要求，不复制计划历史。
- 进入具体功能前，先从本索引选择直接相关专题；多个功能共享核心协议时才并读。

## 索引

| 功能 | 长期真值 |
| --- | --- |
| Godot 玩家客户端 | `player-client/DEVELOPMENT.md` |
| 世界、房间与资产 | `world/DEVELOPMENT.md` |
| 模拟、行动与时间 | `simulation/DEVELOPMENT.md` |
| 角色与技能 | `characters/DEVELOPMENT.md` |
| 身体与健康 | `health/DEVELOPMENT.md` |
| 人格与决策 | `personality/DEVELOPMENT.md` |
| 感知 | `perception/DEVELOPMENT.md` |
| 对话 | `conversation/DEVELOPMENT.md` |
| 模型运行时 | `model-runtime/DEVELOPMENT.md` |
| 审查 | `moderation/DEVELOPMENT.md` |
| Vue 开发/运营界面 | `interface/DEVELOPMENT.md` |

需要按步骤重复执行的启动、恢复和诊断流程，从 `../operations/README.md` 进入；需要续接研发批次时，从 `../plans/README.md` 进入。
