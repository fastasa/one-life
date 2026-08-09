import {
  CharacterObservableAppearanceV1Schema,
  type CharacterObservableAppearanceV1,
  type CharacterStoredAppearance,
} from "../../../../../shared/contracts/observable";
import type { CharacterMarkerInstance } from "../../../../../shared/contracts/characterGeneration";

const labels: Record<string, string> = {
  "height.short": "身高偏矮",
  "height.average": "身高中等",
  "height.tall": "身形高挑",
  "frame.narrow": "骨架较窄",
  "frame.average": "骨架宽度适中",
  "frame.broad": "骨架宽阔",
  "build.lean": "体态偏瘦",
  "build.average": "体态匀称",
  "build.soft": "身形柔和，腰腹和四肢的线条不显硬朗",
  "build.muscular": "肩、背和四肢可分辨出成组肌肉轮廓",
  "proportion.long_legs": "腿部比例略长",
  "proportion.balanced": "躯干和四肢比例均衡",
  "proportion.long_torso": "躯干比例略长",
  "posture.relaxed_upright": "站姿放松而直立",
  "posture.slight_forward": "上身微微前倾",
  "posture.shoulders_in": "双肩略向内收，身形显得收敛",
  "posture.stable_open": "肩线舒展，身板稳而不僵",
  "skin.porcelain": "肤色近乎瓷白",
  "skin.fair": "肤色白皙",
  "skin.light_beige": "肤色浅白，带一点米色暖意",
  "skin.warm_beige": "肤色是温暖的米色",
  "skin.olive": "肤色带柔和的橄榄色调",
  "skin.brown": "肤色呈棕褐色",
  "skin.deep_brown": "肤色是浓郁的深棕色",
  "hair.black": "头发黑色",
  "hair.dark_brown": "头发深棕色",
  "hair.brown": "头发棕色",
  "hair.light_brown": "头发浅棕色",
  "hair.grey": "头发夹杂灰白色发丝",
  "hair.white_blond": "头发呈很浅的白金色",
  "hair_texture.straight": "发丝整体平直",
  "hair_texture.wavy": "发丝带缓和波浪",
  "hair_texture.curly": "发丝卷曲",
  "hair_length.cropped": "头发贴近头皮",
  "hair_length.short": "头发短至耳际附近",
  "hair_length.medium": "头发垂到颈肩之间",
  "hair_length.long": "头发长过肩部",
  "brow.fine": "眉毛纤细",
  "brow.straight": "眉形平直",
  "brow.arched": "眉峰弯出清楚的弧度",
  "brow.dense": "眉毛浓密",
  "iris.dark_brown": "眼睛是很深的棕色",
  "iris.brown": "眼睛是棕色",
  "iris.hazel": "眼睛呈榛褐色",
  "iris.grey": "眼睛是灰色",
  "iris.blue_grey": "眼睛是浅蓝灰色",
};

const variant = <T>(signature: string, label: string, values: readonly T[]): T => {
  let hash = 2166136261;
  const source = `${signature}|${label}`;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const selected = values[(hash >>> 0) % values.length];
  if (selected === undefined) throw new Error(`外貌正文候选为空：${label}`);
  return selected;
};

const HEIGHT_PHRASES: Record<string, readonly string[]> = {
  "height.short": ["身量偏矮", "个子不高"],
  "height.average": ["身量中等", "个子落在常人中间"],
  "height.tall": ["身形高挑", "比身边多数人高出半个头左右"],
};

const FRAME_PHRASES: Record<string, readonly string[]> = {
  "frame.narrow": ["肩胯收窄，骨架显得轻", "窄肩细骨，不显厚重"],
  "frame.average": ["骨架宽窄适中", "肩胯比例平常，没有格外宽窄"],
  "frame.broad": ["肩背骨架宽阔", "肩胯都撑得开，骨架颇宽"],
};

const BUILD_PHRASES: Record<string, readonly string[]> = {
  "build.lean": ["四肢线条清瘦利落", "体态偏瘦，衣料下少见松软轮廓"],
  "build.average": ["全身的分量分布得很匀称", "体态匀称，没有格外突出的厚薄"],
  "build.soft": ["腰腹与四肢的线条柔和", "身形带着自然的柔软分量"],
  "build.muscular": ["肩背与四肢能看出成组的肌肉轮廓", "衣料也压不住肩背和臂腿的结实力道"],
};

const ACTIVITY_FACTS: Record<string, readonly string[]> = {
  "trace.endurance_trained": [
    "双腿线条紧实，小腿肌肉的起伏清楚而匀称。",
    "腿部没有夸张的块状肌肉，却有长年走远路留下的紧实轮廓。",
  ],
  "trace.lower_body_power": [
    "大腿与小腿有成组的发力肌肉轮廓。",
    "站定时，大腿外侧和小腿后方的肌肉把布料撑出清楚弧线。",
  ],
  "trace.upper_body_strength": [
    "肩背与前臂的肌肉轮廓比躯干其他部位更清楚。",
    "上臂并不臃肿，肩胛与前臂却有反复负重留下的结实线条。",
  ],
  "trace.formal_presentation": [
    "头发梳理得整齐，衣领、袖口和束带都收拾得没有多余皱褶。",
    "从发缝到外露衣角都整理得一丝不乱，连松开的线头也被剪净。",
  ],
  "trace.manual_hand_wear": [
    "指甲边缘有浅弧形缺口，指尖和掌根留着反复摩擦的磨痕。",
    "掌根的皮肤厚而发亮，几根手指的甲缘带着工具磕碰出的细缺口。",
  ],
  "trace.precision_finger_wear": [
    "常用手指腹聚着几处浅圆压痕，位置细而集中。",
    "拇指和食指的指腹各有一小片被针尖或薄刃工具磨平的皮肤。",
  ],
  "trace.care_hand_hygiene": [
    "指甲修得很短，甲缘干净，手背有反复清洗留下的细微干纹。",
    "双手洗得很净，指节附近却因常碰水和药液起着薄薄干皮。",
  ],
};

const ENVIRONMENT_FACTS: Record<string, readonly string[]> = {
  "exposure.outdoor_sun": [
    "手臂和颈侧留着自然的日晒色差，衣物遮住的地方颜色稍浅。",
    "额角、鼻梁与手背晒得更深，领口以下仍保留原本的肤色。",
  ],
  "exposure.smoke": [
    "发际、耳后和袖缝里压着一层很淡的灰黑烟尘，像是常在不完全燃烧的炉火旁停留。",
    "头发外层有几缕被烟熏得发涩，领口褶缝里藏着擦不净的细灰。",
  ],
  "exposure.dust": [
    "鞋面、裤脚和衣褶深处落着同一种浅色粉尘，拍掉表面后仍留下一圈灰边。",
    "眉梢与发缝里粘着细白粉尘，像刚从石料、灰浆或干燥矿道旁回来。",
  ],
  "exposure.oil_chemical": [
    "指甲缝和袖口沾着深色灯油、树脂与机械润滑脂混成的旧斑。",
    "掌侧有几道洗淡的油黑痕迹，衣料上还凝着一点半透明树脂。",
  ],
  "exposure.water_salt": [
    "发梢和衣物边缘粘着零星白色盐粒，外露皮肤略显干涩。",
    "靴面留着水汽干后形成的白圈，发梢也结着几粒针尖大小的盐晶。",
  ],
  "exposure.heat_cold": [
    "脸颊和手背带着片状浅红，局部皮肤有短而浅的干裂纹路。",
    "耳廓与指节泛着冷热反复刺激留下的红，几处细裂口已经结成薄痂。",
  ],
};

const SURFACE_REGION_LABELS: Record<string, string> = {
  cheek: "颊部",
  outer_forearm: "前臂外侧",
  front_lower_leg: "小腿前侧",
  palm: "掌心",
  nose_and_cheeks: "鼻梁与双颊",
  under_eye: "眼下",
  jawline: "下颌线",
  finger_pads: "指腹",
};

const markerText = (marker: CharacterMarkerInstance) => {
  const location = `${marker.side === "left" ? "左" : marker.side === "right" ? "右" : ""}${SURFACE_REGION_LABELS[marker.surfaceRegionKey] ?? marker.surfaceRegionKey}`;
  if (marker.markerType === "freckles") return "鼻梁和双颊散着一片浅褐色雀斑";
  if (marker.markerType === "mole") return `${location}有一颗圆点状的${marker.appearance.color}小痣`;
  if (marker.markerType === "callus") return `${location}有几处浅黄褐色的薄茧`;
  if (marker.markerType === "scar_linear_narrow") return `${location}留着一道细长的旧疤，${marker.appearance.texture}`;
  if (marker.markerType === "scar_irregular_abrasion") return `${location}有一片边缘不规则的旧疤，表面略显粗糙`;
  if (marker.markerType === "scar_puncture_cluster") return `${location}留着几枚聚在一起的点状浅凹疤`;
  if (marker.markerType === "scar_burn_patch") return `${location}有一片色泽不匀的旧疤，${marker.appearance.texture}`;
  return `${location}有一处${marker.appearance.color}标志`;
};

const firstKey = (keys: readonly string[], prefix: string) => keys.find((key) => key.startsWith(prefix));
const label = (key: string | undefined) => key ? (labels[key] ?? key) : "";

export const renderCharacterAppearance = (
  appearance: CharacterStoredAppearance,
): CharacterObservableAppearanceV1 => {
  if (appearance.version !== 2) return CharacterObservableAppearanceV1Schema.parse(appearance);
  const keys = appearance.componentInstances.map((entry) => entry.componentKey);
  const height = firstKey(keys, "height.");
  const frame = firstKey(keys, "frame.");
  const build = firstKey(keys, "build.");
  const proportion = firstKey(keys, "proportion.");
  const posture = firstKey(keys, "posture.");
  const skin = firstKey(keys, "skin.");
  const hairPigment = firstKey(keys, "hair.");
  const hairTexture = firstKey(keys, "hair_texture.");
  const hairLength = firstKey(keys, "hair_length.");
  const brow = firstKey(keys, "brow.");
  const iris = firstKey(keys, "iris.");
  const activityTrace = firstKey(keys, "trace.");
  const environmentTrace = firstKey(keys, "exposure.");
  const signature = [
    ...keys.slice().sort(),
    appearance.measurements.heightCentimeters,
    appearance.measurements.weightKilograms,
  ].join("|");
  const silhouette = [label(height), label(build), label(frame)].filter(Boolean).join("、");
  const dominantColors = [label(skin).replace(/^肤色/, ""), label(hairPigment).replace(/^头发/, "")]
    .filter(Boolean);
  const medium: string[] = [];
  if (hairPigment && hairTexture && hairLength) {
    medium.push(variant(signature, "hair", [
      `${label(hairPigment)}，${label(hairTexture)}，${label(hairLength)}。`,
      `${label(hairLength)}；${label(hairPigment)}，${label(hairTexture)}。`,
      `头发呈${label(hairPigment).replace(/^头发/, "")}，${label(hairTexture)}，${label(hairLength)}。`,
    ]));
  }
  if (proportion) medium.push(variant(signature, "proportion", [
    `${label(proportion)}，肩、胯与膝部沿着这种比例自然排开。`,
    `从肩线、腰胯到膝部看，${label(proportion)}。`,
  ]));
  if (activityTrace && ACTIVITY_FACTS[activityTrace]) medium.push(variant(signature, activityTrace, ACTIVITY_FACTS[activityTrace]));

  const near: string[] = [];
  if (skin && brow && iris) {
    near.push(variant(signature, "face", [
      `近看，${label(skin)}；${label(brow)}，${label(iris)}。`,
      `近看，${label(iris)}；${label(brow)}，面部${label(skin)}。`,
      `近看，${label(skin)}，${label(brow)}；${label(iris)}。`,
    ]));
  }
  if (environmentTrace && ENVIRONMENT_FACTS[environmentTrace]) near.push(variant(signature, environmentTrace, ENVIRONMENT_FACTS[environmentTrace]));
  if (keys.includes("bundle.low_pigmentation")) {
    near.push("皮肤近乎瓷白，头发和眉睫接近白金色，眼睛则是很浅的蓝灰色。碰上强光时，眼睑会比旁人更快眯起。");
  }

  const intimate = appearance.markers.map(markerText);
  if (intimate.length === 0) intimate.push(variant(signature, "intimate-default", [
    "发际线边缘生着几根颜色更浅的短绒发，鼻翼和眼下的皮肤纹理比面颊更密。",
    "眉间有两道随皱眉才会折起的浅纹，指节和掌纹里也散着砂砾大小的浅色磨痕。",
    "耳后有一小片被头发长期遮住的浅色皮肤，颈侧能看见几根细而短的绒毛。",
  ]));

  const heightPhrase = height ? variant(signature, "height", HEIGHT_PHRASES[height] ?? [label(height)]) : "身量寻常";
  const framePhrase = frame ? variant(signature, "frame", FRAME_PHRASES[frame] ?? [label(frame)]) : "骨架匀停";
  const buildPhrase = build ? variant(signature, "build", BUILD_PHRASES[build] ?? [label(build)]) : "体态匀称";
  const far = variant(signature, "far", [
    `远看，这个人${heightPhrase}，${framePhrase}，${buildPhrase}；${label(posture)}。`,
    `远看，这个人${heightPhrase}。${buildPhrase}，${framePhrase}；${label(posture)}。`,
    `远看，这个人${heightPhrase}，${label(posture)}；${framePhrase}，${buildPhrase}。`,
  ]);

  return CharacterObservableAppearanceV1Schema.parse({
    version: 1,
    visualBounds: appearance.visualBounds,
    silhouette,
    dominantColors,
    factsByTier: {
      far: [far],
      medium,
      near,
      intimate,
    },
    partiallyExposedFactsByTier: { far: [], medium: [], near: [], intimate: [] },
  });
};
