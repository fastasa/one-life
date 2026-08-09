# `generateCharactersBatch` 参数参考

## 顶层参数

```json
{
  "idempotencyKey": "castle-craftspeople-recruitment-v1",
  "batchSeed": "castle-craftspeople-2026-08-08",
  "count": 1000,
  "publicRoleKey": "craftsperson",
  "firstFacetKey": "experience.known_events",
  "anchorDomainKeys": [],
  "ageRange": { "minimumYears": 18, "maximumYears": 70 },
  "specialGroups": [
    {
      "count": 1,
      "covertRoleKey": "assassin",
      "publicRoleKey": "craftsperson",
      "anchorDomainKeys": ["activity.violence_exposure"]
    }
  ]
}
```

## 合法键

- 公开身份 `publicRoleKey`：`general_population`、`craftsperson`、`builder`、`laborer`、`guard`、`healer`、`scholar`、`merchant`。
- 隐藏身份 `covertRoleKey`：`assassin`、`spy`、`saboteur`、`thief`。
- 第一认识入口 `firstFacetKey`：`appearance.base`、`speech.observable`、`experience.known_events`。人物经历不会随批次提前铺满，而是在第一次真实需要时读取当前世界并冻结 3～5 条。
- 年龄上下限：`0..150`，下限不得大于上限。
- 批次数量：`1..1000`；所有 `specialGroups.count` 之和不得超过批次数量。

## 常用领域键

- 手工劳动：`activity.manual_labor`
- 精细操作：`activity.precision_work`
- 建造力量：`activity.strength_training`
- 耐力：`activity.endurance`
- 暴力暴露：`activity.violence_exposure`
- 照护：`activity.care_work`
- 知识工作：`activity.knowledge_work`
- 正式工作：`social.formal_work`
- 公共服务：`social.service_work`
- 军事环境：`social.military`

身份本身已经附带默认领域。只有自然语言明确提出额外约束时才追加 `anchorDomainKeys`，不要为了“看起来丰富”随意堆领域。

## 结果语义

工具回执只返回批次摘要，完整人物 ID 列表和私密标签保存在服务端批次记录中。`created: false` 表示同一规格的幂等重放，不是失败。`foundationState: "draft"` 表示人物尚未物理入场。
