import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, relative, resolve } from "node:path";

const root = resolve(process.cwd());
const sourceRoot = resolve(root, "src");
const decoder = new TextDecoder("utf-8", { fatal: true });
const files: string[] = [];
const problems: string[] = [];

const walk = (directory: string) => {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (entry.isFile() && [".vue", ".css"].includes(extname(entry.name).toLowerCase())) files.push(path);
  }
};
walk(sourceRoot);
files.push(resolve(root, "index.html"));

const requiredFiles = [
  "src/shared/ui/autoGrow.ts",
  "src/shared/ui/UiIcon.vue",
  "src/shared/ui/UiDisclosure.vue",
  "src/shared/ui/UiRangeField.vue",
  "public/assets/icons/lucide/LICENSE.txt",
  "clients/godot/assets/icons/lucide/LICENSE.txt",
  "clients/godot/scripts/ui/world_time_scale_control.gd",
];
for (const requiredFile of requiredFiles) {
  if (!existsSync(resolve(root, requiredFile))) problems.push(`项目级 UI 基础文件缺失：${requiredFile}`);
}

const requiredTokens = [
  "--ui-olive-selected: #62725c",
  "--ui-olive-focus: #7d8f72",
  "--ui-olive-soft: #e8ede5",
  "--ui-blue-selected: #4a7399",
  "--ui-blue-soft: #eaf2f8",
  "--ui-control-surface: #fbfaf5",
  "--ui-control-muted: #eef0eb",
  "--ui-control-muted-strong: #e2e5de",
  "--ui-control-disabled: #f0efe9",
  "--ui-range-track: #d9ddd6",
];
const globalStyles = decoder.decode(readFileSync(resolve(root, "src/app/styles.css")));
for (const token of requiredTokens) {
  if (!globalStyles.includes(token)) problems.push(`项目级 UI 令牌缺失或漂移：${token}`);
}

const forbiddenPatterns: Array<[RegExp, string]> = [
  [/<details\b/i, "仍使用原生 details 折叠"],
  [/<summary\b/i, "仍使用原生 summary 三角折叠头"],
  [/resize\s*:\s*(?:vertical|horizontal|both)/i, "仍允许手动拖拽多行输入"],
  [/#52644a\b/i, "仍使用旧深橄榄主色 #52644a"],
  [/#6f8068\b|#697d5f\b/i, "仍使用旧输入焦点色"],
  [/#596b54\b|#5f6c4b\b|#6e7c57\b/i, "仍复制旧深橄榄交互色"],
  [/#16251f\b|--forest-|--paper-|--terracotta\b|--gold\b/i, "仍保留已退出的旧主题令牌或页签色"],
  [/#0d6efd\b|#007bff\b|#2563eb\b|#3b82f6\b/i, "仍使用浏览器式高饱和蓝色"],
  [/订阅桥免密钥|bridge-note/i, "仍显示已废弃的解释卡"],
  [/window\.(?:alert|confirm|prompt)\s*\(/i, "仍使用无法纳入项目视觉规范的浏览器原生对话框"],
  [/data:image\/svg\+xml/i, "仍内嵌自绘 SVG，未使用登记的开源图标资产"],
  [/第一次完整房间|第一房间地图|返回第一房间|一生\s*[·｜|-]\s*第一房间/i, "仍在可见界面使用研发阶段名称"],
];

let textareaCount = 0;
for (const file of files) {
  const relativePath = relative(root, file).replaceAll("\\", "/");
  const text = decoder.decode(readFileSync(file));
  for (const [pattern, message] of forbiddenPatterns) {
    if (pattern.test(text)) problems.push(`${message}：${relativePath}`);
  }
  if (extname(file).toLowerCase() === ".vue"
    && relativePath !== "src/shared/ui/UiRangeField.vue"
    && /type\s*=\s*["']range["']/i.test(text)) {
    problems.push(`页面裸用 range，未经过 UiRangeField：${relativePath}`);
  }
  if (extname(file).toLowerCase() !== ".vue") continue;
  for (const match of text.matchAll(/<button\b[\s\S]*?>/gi)) {
    if (!/\btype\s*=\s*["'](?:button|submit|reset)["']/i.test(match[0])) {
      problems.push(`按钮未声明明确 type：${relativePath}`);
    }
    if (/\b:?[a-z-]*aria-expanded\s*=/i.test(match[0]) && !/\baria-controls\s*=/i.test(match[0])) {
      problems.push(`折叠按钮缺少 aria-controls：${relativePath}`);
    }
  }
  for (const match of text.matchAll(/<textarea\b[\s\S]*?>/gi)) {
    textareaCount += 1;
    if (!/\bv-auto-grow\b/i.test(match[0])) problems.push(`多行输入未接入 v-auto-grow：${relativePath}`);
  }
}

const requiredSourceFragments: Array<[string, string, string]> = [
  ["index.html", '<meta name="theme-color" content="#62725c" />', "浏览器主题色未使用项目橄榄色"],
  ["index.html", "<title>一生</title>", "浏览器页签仍包含研发阶段或其他旧名称"],
  ["src/app/styles.css", ":user-invalid", "输入控件缺少校验失败态"],
  ["src/app/styles.css", "--ui-control-disabled", "输入控件缺少统一禁用态"],
  ["src/features/player-handoff/pages/NativeClientPage.vue", "正式玩家端已迁移到 Godot", "Web 根入口没有明确引导到正式原生玩家端"],
  ["src/features/developer/pages/WorkbenchPage.vue", "正式玩家世界已迁移到 Godot", "开发后台没有声明自身不再承担玩家世界"],
  ["src/features/developer/components/CharacterDevelopmentForm.vue", "grid-template-columns: minmax(70px, 1fr) 50px 72px", "人物技能行缺少窄抽屉收敛"],
  ["src/features/model-runtime/pages/ModelSettingsPage.vue", ".model-settings-shell.embedded .usage-card", "模型用途在嵌入抽屉中缺少容器宽度收敛"],
  ["src/features/model-runtime/pages/ModelSettingsPage.vue", ".model-settings-shell.embedded .preset-layout,.model-settings-shell.embedded .usage-card { grid-template-columns: 1fr; }", "模型配置嵌入抽屉在窄屏下未退回单列"],
  ["src/features/world/pages/WebWorldPage.vue", "<WorldTimeScaleControl", "Web 地图没有接入五点世界流速控件"],
  ["src/features/world/pages/WebWorldPage.vue", "@pointerdown.capture=\"handleWorldPointerDown\"", "Web 地图点击后没有释放文字输入焦点"],
  ["clients/godot/scripts/game_root.gd", "WORLD_TIME_SCALE_CONTROL", "Godot 玩家端没有接入五点世界流速控件"],
  ["clients/godot/scripts/game_root.gd", "_release_text_input_focus()", "Godot 地图点击后没有释放文字输入焦点"],
  ["clients/godot/themes/player_theme.tres", "bg_color = Color(0.384, 0.447, 0.361, 1)", "Godot 选中态没有使用深橄榄底色"],
];
for (const [path, fragment, message] of requiredSourceFragments) {
  const text = decoder.decode(readFileSync(resolve(root, path)));
  if (!text.includes(fragment)) problems.push(`${message}：${path}`);
}

const forbiddenSourceFragments: Array<[string, string, string]> = [
  ["src/features/developer/pages/WorkbenchPage.vue", "database-status", "工作台仍显示左上连接胶囊"],
];
for (const [path, fragment, message] of forbiddenSourceFragments) {
  const text = decoder.decode(readFileSync(resolve(root, path)));
  if (text.includes(fragment)) problems.push(`${message}：${path}`);
}

if (problems.length) {
  for (const problem of problems) console.error(problem);
  process.exitCode = 1;
} else {
  console.log(JSON.stringify({ checkedUiFiles: files.length, textareaCount, sharedControls: requiredFiles.length, uiConventions: true }));
}
