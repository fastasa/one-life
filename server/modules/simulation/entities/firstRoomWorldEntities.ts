import {
  WorldEntityDefinitionSchema,
  type WorldEntityDefinition,
  type WorldEntityObservableFactDefinition,
} from "../../../../shared/contracts/worldEntity";

const fact = (
  factKey: string,
  tier: WorldEntityObservableFactDefinition["tier"],
  contentKey: string,
  conditionKeys: WorldEntityObservableFactDefinition["conditionKeys"] = [],
): WorldEntityObservableFactDefinition => ({ factKey, tier, channel: "vision", contentKey, conditionKeys });

export const FIRST_ROOM_CABINET_DEFINITION: WorldEntityDefinition = WorldEntityDefinitionSchema.parse({
  key: "first_room.cabinet",
  version: 5,
  data: {
    typeKey: "furniture.cabinet.drawer",
    displayName: "带抽屉柜体",
    kind: "furniture",
    components: {
      geometry: {
        collider: { shape: "rectangle", widthMeters: 1.4, heightMeters: 0.6 },
        visualBounds: { lengthMeters: 1.4, widthMeters: 0.6, heightMeters: 1 },
      },
      physical: { massKilograms: 45, movable: false, gripMode: "not_movable" },
      navigation: { effect: "blocked", movementCostMultiplier: 1 },
      presentation: { assetKey: "first_room.furniture.cabinet.v1", renderLayer: "objects" },
      observable: {
        silhouette: "长方形柜体",
        dominantColors: ["深棕色"],
        tags: ["furniture", "storage"],
        commonSalience: 45,
        facts: [
          fact("cabinet.presence", "far", "cabinet.presence"),
          fact("cabinet.drawer", "medium", "cabinet.drawer"),
          fact("cabinet.drawer_closed", "near", "cabinet.drawer_closed", ["state.is_closed"]),
          fact("cabinet.drawer_open", "near", "cabinet.drawer_open", ["state.is_open"]),
          fact("cabinet.wear", "near", "cabinet.wear"),
          fact("cabinet.handle_scratches", "intimate", "cabinet.handle_scratches"),
        ],
        partialFacts: [],
      },
      affordance: { actionKeys: ["open_entity", "close_entity", "search_container"] },
      openable: { openPartKey: "drawer" },
      container: {
        slots: [{ key: "drawer", maxItems: 16, maximumItemMassKilograms: 8, maximumItemLongestEdgeMeters: 0.55, exposureWhenClosed: "concealed", exposureWhenOpen: "partially_exposed" }],
      },
    },
  },
});

export const FIRST_ROOM_PAPER_NOTE_DEFINITION: WorldEntityDefinition = WorldEntityDefinitionSchema.parse({
  key: "first_room.paper_note",
  version: 4,
  data: {
    typeKey: "item.paper_note.folded",
    displayName: "折叠纸条",
    kind: "item",
    components: {
      geometry: {
        collider: { shape: "rectangle", widthMeters: 0.21, heightMeters: 0.15 },
        visualBounds: { lengthMeters: 0.21, widthMeters: 0.15, heightMeters: 0.001 },
      },
      physical: { massKilograms: 0.01, movable: true, gripMode: "one_hand" },
      navigation: { effect: "none", movementCostMultiplier: 1 },
      presentation: { assetKey: "first_room.item.note.v1", renderLayer: "objects" },
      observable: {
        silhouette: "薄而扁的米白色纸片",
        dominantColors: ["米白色"],
        tags: ["paper", "readable", "small_item"],
        commonSalience: 35,
        facts: [
          fact("paper_note.presence", "far", "paper_note.presence"),
          fact("paper_note.folded", "medium", "paper_note.folded", ["state.is_closed"]),
          fact("paper_note.unfolded", "medium", "paper_note.unfolded", ["state.is_open"]),
          fact("paper_note.crease", "near", "paper_note.crease"),
          fact("paper_note.writing_present", "intimate", "paper_note.writing_present", ["state.is_open"]),
          fact("paper_note.writing_legible", "intimate", "paper_note.writing_legible", [
            "state.is_open", "perception.manual_attention", "skill.literacy",
          ]),
        ],
        partialFacts: [
          fact("paper_note.partial_corner", "far", "paper_note.partial_corner"),
          fact("paper_note.partial_fold", "medium", "paper_note.partial_fold"),
        ],
      },
      affordance: { actionKeys: ["open_entity", "close_entity"] },
      openable: { openPartKey: "fold" },
      discoverability: { hiddenUntilSearched: true },
    },
  },
});

export const FIRST_ROOM_MOVABLE_BOX_DEFINITION: WorldEntityDefinition = WorldEntityDefinitionSchema.parse({
  key: "first_room.movable_box",
  version: 4,
  data: {
    typeKey: "furniture.box.movable",
    displayName: "可拖动木箱",
    kind: "furniture",
    components: {
      geometry: {
        collider: { shape: "rectangle", widthMeters: 0.7, heightMeters: 0.7 },
        visualBounds: { lengthMeters: 0.7, widthMeters: 0.7, heightMeters: 0.7 },
      },
      physical: { massKilograms: 20, movable: true, gripMode: "two_hands" },
      navigation: { effect: "blocked", movementCostMultiplier: 1 },
      presentation: { assetKey: "first_room.object.box.v1", renderLayer: "objects" },
      observable: {
        silhouette: "矮方箱",
        dominantColors: ["棕色"],
        tags: ["container", "movable", "world_object"],
        commonSalience: 55,
        facts: [
          fact("movable_box.presence", "far", "movable_box.presence"),
          fact("movable_box.structure", "medium", "movable_box.structure"),
          fact("movable_box.grips", "near", "movable_box.grips"),
          fact("movable_box.wear", "intimate", "movable_box.wear"),
        ],
        partialFacts: [],
      },
      // 木箱保留在世界空间中；行动只在持续过程中拖动它，不把它塞进人物随身清单。
      affordance: { actionKeys: ["move_object_to"] },
    },
  },
});

export const FIRST_ROOM_MECHANISM_DEFINITION: WorldEntityDefinition = WorldEntityDefinitionSchema.parse({
  key: "first_room.mechanism",
  version: 1,
  data: {
    typeKey: "furniture.mechanism.simple",
    displayName: "简单机构",
    kind: "furniture",
    components: {
      geometry: {
        collider: { shape: "rectangle", widthMeters: 0.6, heightMeters: 1.2 },
        visualBounds: { lengthMeters: 1.2, widthMeters: 0.6, heightMeters: 0.8 },
      },
      physical: { massKilograms: 18, movable: false, gripMode: "not_movable" },
      navigation: { effect: "blocked", movementCostMultiplier: 1 },
      presentation: { assetKey: "first_room.furniture.mechanism.v1", renderLayer: "objects" },
      observable: {
        silhouette: "低矮的机械台",
        dominantColors: ["暗铜色", "深棕色"],
        tags: ["mechanism", "interactive"],
        commonSalience: 60,
        facts: [
          fact("mechanism.presence", "far", "mechanism.presence"),
          fact("mechanism.structure", "medium", "mechanism.structure"),
          fact("mechanism.motion", "near", "mechanism.motion"),
          fact("mechanism.wear", "intimate", "mechanism.wear"),
        ],
        partialFacts: [],
      },
      affordance: { actionKeys: ["manipulate_mechanism"] },
      mechanism: {},
    },
  },
});

export const FIRST_ROOM_ALARM_SOURCE_DEFINITION: WorldEntityDefinition = WorldEntityDefinitionSchema.parse({
  key: "first_room.alarm_source",
  version: 1,
  data: {
    typeKey: "effect_source.alarm.wall_unit",
    displayName: "警报源",
    kind: "effect_source",
    components: {
      geometry: {
        collider: { shape: "circle", radiusMeters: 0.12 },
        visualBounds: { lengthMeters: 0.24, widthMeters: 0.08, heightMeters: 0.24 },
      },
      physical: { massKilograms: 0.8, movable: false, gripMode: "not_movable" },
      navigation: { effect: "none", movementCostMultiplier: 1 },
      presentation: { assetKey: "first_room.effect.alarm.v1", renderLayer: "effects" },
      observable: {
        silhouette: "小型方盒警报器",
        dominantColors: ["暗红色"],
        tags: ["alarm", "effect_source"],
        commonSalience: 65,
        facts: [
          fact("alarm_source.presence", "far", "alarm_source.presence"),
          fact("alarm_source.speaker", "medium", "alarm_source.speaker"),
          fact("alarm_source.indicator", "near", "alarm_source.indicator"),
          fact("alarm_source.marking", "intimate", "alarm_source.marking"),
        ],
        partialFacts: [],
      },
      alarm: {},
    },
  },
});

export const CHARACTER_WORLD_ENTITY_DEFINITION: WorldEntityDefinition = WorldEntityDefinitionSchema.parse({
  key: "core.character_subject",
  version: 3,
  data: {
    typeKey: "subject.character",
    displayName: "角色主体",
    kind: "character",
    components: {
      characterSubject: {
        source: "simulation_character",
        slots: [
          {
            key: "left_hand", relation: "held", maxItems: 1, exposure: "exposed",
            occupiedResourceKeys: ["left_hand"],
          },
          {
            key: "right_hand", relation: "held", maxItems: 1, exposure: "exposed",
            occupiedResourceKeys: ["right_hand"],
          },
          {
            key: "both_hands", relation: "held", maxItems: 1, exposure: "exposed",
            occupiedResourceKeys: ["left_hand", "right_hand"],
          },
          { key: "left_ring_finger", relation: "equipped", maxItems: 1, exposure: "exposed" },
          { key: "right_ring_finger", relation: "equipped", maxItems: 1, exposure: "exposed" },
          { key: "torso", relation: "equipped", maxItems: 1, exposure: "exposed" },
          { key: "legs", relation: "equipped", maxItems: 1, exposure: "exposed" },
          { key: "back", relation: "equipped", maxItems: 1, exposure: "exposed" },
        ],
      },
    },
  },
});

export const FIRST_ROOM_SMALL_RING_DEFINITION: WorldEntityDefinition = WorldEntityDefinitionSchema.parse({
  key: "first_room.small_ring",
  version: 5,
  data: {
    typeKey: "item.jewelry.ring",
    displayName: "小戒指",
    kind: "item",
    components: {
      geometry: {
        collider: { shape: "circle", radiusMeters: 0.04 },
        visualBounds: { lengthMeters: 0.08, widthMeters: 0.08, heightMeters: 0.004 },
      },
      physical: { massKilograms: 0.02, movable: true, gripMode: "one_hand" },
      navigation: { effect: "none", movementCostMultiplier: 1 },
      presentation: { assetKey: "first_room.item.ring.v1", renderLayer: "objects" },
      observable: {
        silhouette: "极小的圆环",
        dominantColors: ["金色"],
        tags: ["ring", "valuable", "tiny_item", "wearable"],
        commonSalience: 70,
        facts: [
          fact("small_ring.presence", "far", "small_ring.presence"),
          fact("small_ring.metal_ring", "medium", "small_ring.metal_ring"),
          fact("small_ring.gold", "near", "small_ring.gold"),
          fact("small_ring.engraving", "intimate", "small_ring.engraving"),
        ],
        partialFacts: [
          fact("small_ring.partial_arc", "far", "small_ring.partial_arc"),
          fact("small_ring.partial_metal", "medium", "small_ring.partial_metal"),
        ],
      },
      affordance: { actionKeys: ["pick_up", "put_down", "equip_item", "unequip_item", "stow_item", "take_out_item"] },
      wearable: { characterSlotKeys: ["left_ring_finger", "right_ring_finger"] },
    },
  },
});

export const FIRST_ROOM_WORN_JACKET_DEFINITION: WorldEntityDefinition = WorldEntityDefinitionSchema.parse({
  key: "first_room.worn_jacket",
  version: 2,
  data: {
    typeKey: "clothing.jacket.canvas",
    displayName: "旧帆布外套",
    kind: "item",
    components: {
      geometry: {
        collider: { shape: "rectangle", widthMeters: 0.48, heightMeters: 0.08 },
        visualBounds: { lengthMeters: 0.68, widthMeters: 0.48, heightMeters: 0.08 },
      },
      physical: { massKilograms: 0.75, movable: true, gripMode: "one_hand" },
      navigation: { effect: "none", movementCostMultiplier: 1 },
      presentation: { assetKey: "first_room.clothing.jacket.v1", renderLayer: "objects" },
      observable: {
        silhouette: "一件短款帆布外套",
        dominantColors: ["灰绿色"],
        tags: ["clothing", "jacket", "container", "wearable"],
        commonSalience: 50,
        facts: [
          fact("worn_jacket.presence", "far", "worn_jacket.presence"),
          fact("worn_jacket.material", "medium", "worn_jacket.material"),
          fact("worn_jacket.pockets", "near", "worn_jacket.pockets"),
          fact("worn_jacket.stitching", "intimate", "worn_jacket.stitching"),
        ],
        partialFacts: [
          fact("worn_jacket.partial_cloth", "far", "worn_jacket.partial_cloth"),
          fact("worn_jacket.partial_pocket", "medium", "worn_jacket.partial_pocket"),
        ],
      },
      affordance: { actionKeys: ["pick_up", "put_down", "equip_item", "unequip_item", "stow_item", "take_out_item"] },
      wearable: { characterSlotKeys: ["torso"] },
      container: {
        slots: [
          { key: "left_pocket", maxItems: 4, maximumItemMassKilograms: 0.25, maximumItemLongestEdgeMeters: 0.22, exposureWhenClosed: "concealed", exposureWhenOpen: "concealed" },
          { key: "right_pocket", maxItems: 4, maximumItemMassKilograms: 0.25, maximumItemLongestEdgeMeters: 0.22, exposureWhenClosed: "concealed", exposureWhenOpen: "concealed" },
        ],
      },
    },
  },
});

export const FIRST_ROOM_SMALL_BACKPACK_DEFINITION: WorldEntityDefinition = WorldEntityDefinitionSchema.parse({
  key: "first_room.small_backpack",
  version: 2,
  data: {
    typeKey: "container.backpack.canvas",
    displayName: "小帆布背包",
    kind: "item",
    components: {
      geometry: {
        collider: { shape: "rectangle", widthMeters: 0.34, heightMeters: 0.16 },
        visualBounds: { lengthMeters: 0.44, widthMeters: 0.34, heightMeters: 0.16 },
      },
      physical: { massKilograms: 0.6, movable: true, gripMode: "one_hand" },
      navigation: { effect: "none", movementCostMultiplier: 1 },
      presentation: { assetKey: "first_room.container.backpack.v1", renderLayer: "objects" },
      observable: {
        silhouette: "一个小号方形帆布背包",
        dominantColors: ["土黄色"],
        tags: ["backpack", "container", "wearable"],
        commonSalience: 55,
        facts: [
          fact("small_backpack.presence", "far", "small_backpack.presence"),
          fact("small_backpack.shape", "medium", "small_backpack.shape"),
          fact("small_backpack.fastening", "near", "small_backpack.fastening"),
          fact("small_backpack.wear", "intimate", "small_backpack.wear"),
        ],
        partialFacts: [
          fact("small_backpack.partial_canvas", "far", "small_backpack.partial_canvas"),
          fact("small_backpack.partial_buckle", "medium", "small_backpack.partial_buckle"),
        ],
      },
      affordance: { actionKeys: ["pick_up", "put_down", "equip_item", "unequip_item", "open_entity", "close_entity", "stow_item", "take_out_item"] },
      wearable: { characterSlotKeys: ["back"] },
      openable: { openPartKey: "flap" },
      container: {
        slots: [{ key: "main_compartment", maxItems: 12, maximumItemMassKilograms: 4, maximumItemLongestEdgeMeters: 0.38, exposureWhenClosed: "concealed", exposureWhenOpen: "partially_exposed" }],
      },
    },
  },
});

export const FIRST_ROOM_WORLD_ENTITY_DEFINITIONS = [
  FIRST_ROOM_CABINET_DEFINITION,
  FIRST_ROOM_PAPER_NOTE_DEFINITION,
  FIRST_ROOM_MOVABLE_BOX_DEFINITION,
  FIRST_ROOM_MECHANISM_DEFINITION,
  FIRST_ROOM_ALARM_SOURCE_DEFINITION,
  CHARACTER_WORLD_ENTITY_DEFINITION,
  FIRST_ROOM_SMALL_RING_DEFINITION,
  FIRST_ROOM_WORN_JACKET_DEFINITION,
  FIRST_ROOM_SMALL_BACKPACK_DEFINITION,
] as const;

const FIRST_ROOM_WORLD_ENTITY_DEFINITION_BY_OBJECT_KEY: ReadonlyMap<string, WorldEntityDefinition> = new Map([
  ["cabinet", FIRST_ROOM_CABINET_DEFINITION],
  ["paper_note", FIRST_ROOM_PAPER_NOTE_DEFINITION],
  ["movable_box", FIRST_ROOM_MOVABLE_BOX_DEFINITION],
  ["mechanism", FIRST_ROOM_MECHANISM_DEFINITION],
  ["alarm_source", FIRST_ROOM_ALARM_SOURCE_DEFINITION],
  ["small_ring", FIRST_ROOM_SMALL_RING_DEFINITION],
  ["worn_jacket", FIRST_ROOM_WORN_JACKET_DEFINITION],
  ["small_backpack", FIRST_ROOM_SMALL_BACKPACK_DEFINITION],
]);

export const firstRoomWorldEntityDefinitionForObjectKey = (objectKey: string) =>
  FIRST_ROOM_WORLD_ENTITY_DEFINITION_BY_OBJECT_KEY.get(objectKey) ?? null;

const FACT_TEXT: Readonly<Record<string, string>> = {
  "cabinet.presence": "一具深棕色长方柜体",
  "cabinet.drawer": "柜体正面有一只横向抽屉和一枚黄铜拉环",
  "cabinet.drawer_closed": "抽屉面板与柜框之间留着一圈约半指宽的暗缝",
  "cabinet.drawer_open": "抽屉向外拉出约三分之二，米色内板露在外面",
  "cabinet.wear": "柜体右下角缺了一块漆面，露出浅棕色木底",
  "cabinet.handle_scratches": "黄铜拉环左侧有三道相互平行的短划痕",
  "paper_note.presence": "一小片米白色薄片",
  "paper_note.folded": "它是一张对折两次的长方形纸条",
  "paper_note.unfolded": "纸条摊成一张窄长的长方形纸片",
  "paper_note.crease": "纸张中央有一道横向折线，右下角向内卷起约半指宽",
  "paper_note.writing_present": "展开的纸面中央排着两行约三毫米高的墨蓝色字",
  "paper_note.writing_legible": "两行字写着“第一房间观察测试”，下方标着数字 17",
  "paper_note.partial_corner": "一角米白色薄片",
  "paper_note.partial_fold": "露出的薄片边缘压着两道折线",
  "movable_box.presence": "一个棕色矮方箱",
  "movable_box.structure": "它由六块厚木板拼成，四角包着暗铁护角",
  "movable_box.grips": "左右侧板各开有一个横向椭圆握孔",
  "movable_box.wear": "箱盖上有两道交叉划痕，前缘右侧的一枚钉头向外翘起",
  "mechanism.presence": "一件暗铜色低矮装置",
  "mechanism.structure": "装置顶部竖着一根短杆，右侧连着半圆齿轮",
  "mechanism.motion": "短杆只能沿前后方向摆动，底座刻着一枚向前箭头",
  "mechanism.wear": "半圆齿轮缺了最外侧一齿，短杆根部围着一圈黑色油垢",
  "alarm_source.presence": "一个暗红色小方盒",
  "alarm_source.speaker": "它是一只警报器，正面排着六个圆形发声孔",
  "alarm_source.indicator": "右上角嵌着一枚乳白色状态灯",
  "alarm_source.marking": "外壳下缘有一道约一厘米长的缺口，左侧印着编号 A-17",
  "small_ring.presence": "一个米粒大小的金色反光点",
  "small_ring.metal_ring": "一枚窄细的金属圆环",
  "small_ring.gold": "它是一枚金色戒指，环身宽约两毫米",
  "small_ring.engraving": "外圈刻着三道相互平行的波浪纹，内圈接缝旁刻着字母“R”",
  "small_ring.partial_arc": "一小段金色弧面",
  "small_ring.partial_metal": "露出的部分是一段窄细金属圆弧",
  "worn_jacket.presence": "一件灰绿色短款外套",
  "worn_jacket.material": "它由纹理粗密的帆布缝成，前襟排着四枚暗铜色纽扣",
  "worn_jacket.pockets": "前片下半部缝着两个斜开口的布袋，开口各宽约一掌",
  "worn_jacket.stitching": "右侧袋口有两处约一厘米长的补线，线色比帆布略深",
  "worn_jacket.partial_cloth": "一片灰绿色粗纹布料",
  "worn_jacket.partial_pocket": "露出的布料边缘缝着一道斜向袋口",
  "small_backpack.presence": "一个土黄色小帆布包",
  "small_backpack.shape": "它是上窄下宽的方形背包，顶部连着一条短提带",
  "small_backpack.fastening": "包盖由两条深棕色皮带和方形黄铜扣固定",
  "small_backpack.wear": "左侧包角磨出一块约两指宽的浅色帆布，右扣带有三道针孔",
  "small_backpack.partial_canvas": "一片土黄色帆布包面",
  "small_backpack.partial_buckle": "露出的包面上连着一枚方形黄铜扣",
};

export const renderFirstRoomWorldEntityFact = (contentKey: string): string => {
  const text = FACT_TEXT[contentKey];
  if (!text) throw new Error(`没有登记世界实体观察资料文案：${contentKey}`);
  return text;
};
