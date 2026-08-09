import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(process.cwd());
const sourceDirectory = resolve(root, "node_modules", "lucide-static");
const webTarget = resolve(root, "public", "assets", "icons", "lucide");
const godotTarget = resolve(root, "clients", "godot", "assets", "icons", "lucide");

// 只登记界面实际消费的图标；需要新增时先在这里登记，再执行 npm run sync:icons。
const iconNames = [
  "chevron-down",
  "circle",
  "circle-dot",
  "download",
  "footprints",
  "minus",
  "moon",
  "pause",
  "play",
  "plus",
  "rabbit",
  "refresh-cw",
  "send",
  "sliders-horizontal",
  "square",
  "sun",
  "sunrise",
  "sunset",
  "wrench",
  "x",
] as const;

mkdirSync(webTarget, { recursive: true });
mkdirSync(godotTarget, { recursive: true });

for (const iconName of iconNames) {
  const source = resolve(sourceDirectory, "icons", `${iconName}.svg`);
  copyFileSync(source, resolve(webTarget, `${iconName}.svg`));

  // Godot 会再用主题色调制纹理；白色描边能可靠继承 normal/hover/pressed 颜色。
  const godotSvg = readFileSync(source, "utf8").replaceAll('stroke="currentColor"', 'stroke="#ffffff"');
  writeFileSync(resolve(godotTarget, `${iconName}.svg`), godotSvg, "utf8");
}

copyFileSync(resolve(sourceDirectory, "LICENSE"), resolve(webTarget, "LICENSE.txt"));
copyFileSync(resolve(sourceDirectory, "LICENSE"), resolve(godotTarget, "LICENSE.txt"));

console.log(JSON.stringify({
  source: "lucide-static@1.28.0",
  license: "ISC",
  icons: iconNames.length,
  targets: [
    "public/assets/icons/lucide",
    "clients/godot/assets/icons/lucide",
  ],
}));
