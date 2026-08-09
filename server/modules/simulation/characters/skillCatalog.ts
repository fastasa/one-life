import { z } from "zod";

export const SkillDomainSchema = z.enum([
  "movement",
  "combat",
  "production",
  "livelihood",
  "care",
  "social",
  "arts",
]);

export type SkillDomain = z.infer<typeof SkillDomainSchema>;

export const SkillDefinitionSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*$/),
  displayName: z.string().min(1),
  domain: SkillDomainSchema,
  description: z.string().min(1),
  practiceActionKeys: z.array(z.string().min(1)).min(1),
  catalogVersion: z.number().int().positive(),
});

export type SkillDefinition = z.infer<typeof SkillDefinitionSchema>;

const skill = (
  key: string,
  displayName: string,
  domain: SkillDomain,
  description: string,
  practiceActionKeys: string[],
): SkillDefinition => ({
  key,
  displayName,
  domain,
  description,
  practiceActionKeys,
  catalogVersion: 1,
});

export const SKILL_DEFINITIONS = [
  skill("walking", "步行", "movement", "稳定、经济地步行和长距离行走。", ["walk_to"]),
  skill("running", "跑步", "movement", "奔跑、冲刺和追逐。", ["run_to"]),
  skill("jumping", "跳跃", "movement", "垂直跳跃和跨越间隙。", ["vertical_jump", "cross_gap"]),
  skill("climbing", "攀爬", "movement", "利用抓点和支撑点上下移动。", ["climb_fixture"]),
  skill("swimming", "游泳", "movement", "在水中漂浮、移动和救援。", ["swim_to"]),
  skill("balance", "平衡", "movement", "在窄面或受干扰时保持姿势。", ["balance_cross"]),
  skill("lifting", "举重与搬运", "movement", "安全地举起、拖动和背负物体。", ["lift_object", "carry_object"]),
  skill("throwing", "投掷", "movement", "控制投掷距离、方向和落点。", ["throw_at_target"]),
  skill("fine_handling", "精细操作", "movement", "用手完成精密工具和装配动作。", ["manipulate_mechanism"]),
  skill("stealth", "隐蔽行动", "movement", "降低移动和行动被发现的概率。", ["move_stealthily"]),

  skill("unarmed_combat", "徒手格斗", "combat", "使用拳脚、擒拿和脱身动作。", ["unarmed_attack"]),
  skill("blade_combat", "刃器", "combat", "使用刀剑类武器攻击和格挡。", ["blade_attack"]),
  skill("blunt_combat", "钝器", "combat", "使用棍锤类武器造成和控制冲击。", ["blunt_attack"]),
  skill("polearm_combat", "长柄武器", "combat", "使用枪矛等长柄武器控制距离。", ["polearm_attack"]),
  skill("ranged_aiming", "远程瞄准", "combat", "控制远程武器的散布和瞄准时间。", ["ranged_attack"]),
  skill("evasion", "闪避", "combat", "躲避攻击和脱离危险区域。", ["evade"]),
  skill("guarding", "格挡与防护", "combat", "使用姿态、盾牌或防具保护目标。", ["guard"]),

  skill("construction", "建造", "production", "搭建、砌筑和拆除结构。", ["construct"]),
  skill("carpentry", "木工", "production", "制作和连接木质构件。", ["craft_woodwork"]),
  skill("metalworking", "金属加工", "production", "锻造、铸造和加工金属。", ["craft_metalwork"]),
  skill("tailoring", "缝纫", "production", "裁剪、缝制和修补织物。", ["sew_textile"]),
  skill("leatherworking", "皮革加工", "production", "处理和制作皮革制品。", ["craft_leatherwork"]),
  skill("ceramics", "陶瓷", "production", "塑形和烧制陶瓷制品。", ["craft_ceramic"]),
  skill("cooking", "烹饪", "production", "备料、加热和调味食物。", ["cook_food"]),
  skill("food_preservation", "食品保存", "production", "延长食物保存期并控制污染。", ["preserve_food"]),
  skill("repair", "维修", "production", "诊断并恢复损坏物件。", ["repair_mechanism"]),
  skill("mechanisms", "机械装置", "production", "组装、调校和拆解机械机构。", ["assemble_mechanism"]),

  skill("farming", "种植", "livelihood", "播种、照料和收获作物。", ["tend_crop"]),
  skill("gathering", "采集", "livelihood", "发现、辨认和采收自然资源。", ["gather_resource"]),
  skill("hunting", "狩猎", "livelihood", "接近、设伏并取得猎物。", ["hunt"]),
  skill("tracking", "追踪", "livelihood", "读取痕迹并判断目标去向。", ["track_target"]),
  skill("fishing", "捕鱼", "livelihood", "捕捞并处理水生资源。", ["fish"]),
  skill("animal_handling", "动物照料与驯导", "livelihood", "接近、照料和训练动物。", ["handle_animal"]),
  skill("navigation", "导航", "livelihood", "确定方向并规划路线。", ["navigate"]),
  skill("survival", "野外生存", "livelihood", "扎营、取火和降低野外暴露风险。", ["make_camp"]),

  skill("first_aid", "急救", "care", "执行止血、固定和基础复苏。", ["provide_first_aid"]),
  skill("medicine", "医疗", "care", "诊断、治疗和执行医疗操作。", ["diagnose", "treat_patient"]),
  skill("caregiving", "日常照护", "care", "安全完成喂养、清洁和陪护。", ["provide_care"]),
  skill("observation", "观察", "care", "发现当前环境中可见的细节。", ["observe_target"]),
  skill("searching", "搜索", "care", "系统排查空间和容器。", ["search_container"]),
  skill("investigation", "调查推理", "care", "组合证据并排除不可靠解释。", ["investigate_evidence"]),

  skill("literacy", "读写", "social", "准确阅读、书写和整理文本。", ["read_card", "write_text"]),
  skill("numeracy", "计算", "social", "计数、测量和核算。", ["calculate"]),
  skill("research", "研究", "social", "查找资料并验证来源。", ["research_topic"]),
  skill("administration", "管理", "social", "排程、登记和调配事务。", ["administer"]),
  skill("persuasion", "说服", "social", "通过提议和论证影响选择。", ["persuade"]),
  skill("negotiation", "谈判", "social", "交换条件并控制让步。", ["negotiate"]),
  skill("deception", "欺骗", "social", "维持虚假或隐瞒信息的一致性。", ["deceive"]),
  skill("intimidation", "威慑", "social", "通过施压使目标退让。", ["intimidate"]),
  skill("leadership", "领导", "social", "分工、鼓舞和现场指挥。", ["lead_group"]),
  skill("teaching", "教学", "social", "示范、解释和纠正学习过程。", ["teach"]),

  skill("visual_art", "视觉艺术", "arts", "创作绘画、设计和装饰。", ["create_visual_art"]),
  skill("sculpture", "雕塑", "arts", "通过塑形和雕刻创作立体作品。", ["create_sculpture"]),
  skill("music", "音乐", "arts", "演奏和创作音乐。", ["perform_music"]),
  skill("singing", "歌唱", "arts", "控制发声、音准和演唱稳定性。", ["sing"]),
  skill("dance", "舞蹈", "arts", "执行和编排舞蹈动作。", ["dance"]),
  skill("acting", "表演", "arts", "可信地完成角色和舞台表达。", ["act"]),
  skill("creative_writing", "创作写作", "arts", "创作故事、诗歌和剧本。", ["write_creatively"]),
] as const satisfies readonly SkillDefinition[];

export type SkillKey = (typeof SKILL_DEFINITIONS)[number]["key"];

const skillKeySet = new Set<string>(SKILL_DEFINITIONS.map((definition) => definition.key));

export const isSkillKey = (value: string): value is SkillKey => skillKeySet.has(value);

export const SkillKeySchema = z
  .string()
  .refine(isSkillKey, { message: "未知技能键" })
  .transform((value) => value as SkillKey);

export const SKILL_DEFINITION_BY_KEY = new Map(
  SKILL_DEFINITIONS.map((definition) => [definition.key, definition] as const),
);
