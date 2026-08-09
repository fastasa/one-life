import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, relative, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(process.cwd());
const allowedRootFiles = new Set([
  ".editorconfig", ".env.example", ".gitattributes", ".gitignore",
  "AGENTS.md", "CLAUDE.md", "DEVELOPMENT.md", "index.html", "package-lock.json", "package.json",
  "tsconfig.app.json", "tsconfig.json", "vite.config.ts", "vite.server.config.ts", "vitest.config.ts",
]);
const allowedRootDirectories = new Set([
  ".git", ".obsidian", "clients", "dist", "docs", "node_modules", "public", "scripts", "server", "shared", "skill", "src", "tests", "tools", "var",
]);
const textExtensions = new Set([".cfg", ".css", ".gd", ".html", ".json", ".md", ".ps1", ".sql", ".ts", ".tscn", ".tres", ".vue", ".yaml", ".yml"]);
const scanRoots = ["clients", "docs", "scripts", "server", "shared", "skill", "src", "tests"];
const decoder = new TextDecoder("utf-8", { fatal: true });

const problems: string[] = [];
const requiredRepositoryFiles = ["scripts/build/copyMigrations.ts"];
for (const repositoryFile of requiredRepositoryFiles) {
  const absolutePath = resolve(root, repositoryFile);
  if (!existsSync(absolutePath)) {
    problems.push(`构建所需文件不存在：${repositoryFile}`);
    continue;
  }
  const ignored = spawnSync("git", ["check-ignore", "--quiet", "--", repositoryFile], {
    cwd: root,
    encoding: "utf8",
  });
  if (ignored.status === 0) problems.push(`构建所需文件被 Git 忽略：${repositoryFile}`);
  else if (ignored.status !== 1) problems.push(`无法核验 Git 忽略规则：${repositoryFile}`);
}
for (const entry of readdirSync(root, { withFileTypes: true })) {
  if (entry.isFile() && !allowedRootFiles.has(entry.name)) problems.push(`根目录出现未登记文件：${entry.name}`);
  if (entry.isDirectory() && !allowedRootDirectories.has(entry.name)) problems.push(`根目录出现未登记目录：${entry.name}`);
}

const files: string[] = [...allowedRootFiles]
  .map((name) => resolve(root, name))
  .filter((path) => existsSync(path));
const walk = (directory: string) => {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (entry.isFile() && textExtensions.has(extname(entry.name).toLowerCase())) files.push(path);
  }
};
for (const directory of scanRoots) walk(resolve(root, directory));

const stalePhrases = [
  "会话消息与模型管线仍待建立",
  "会话、回合和模型运行时尚未形成正式表与公开端口",
  "角色模型反应、偏好与复杂感官尚未实现",
  "概率算法、校准区 UI 和人物体验验收尚未完成",
];
let markdownLinks = 0;
for (const file of files) {
  let text: string;
  try {
    text = decoder.decode(readFileSync(file));
  } catch {
    problems.push(`不是严格 UTF-8：${relative(root, file)}`);
    continue;
  }
  if (resolve(file) !== resolve(import.meta.dirname, "verifyRepositoryHygiene.ts")) {
    for (const phrase of stalePhrases) {
      if (text.includes(phrase)) problems.push(`仍含过期状态“${phrase}”：${relative(root, file)}`);
    }
  }
  if (extname(file).toLowerCase() !== ".md") continue;
  for (const match of text.matchAll(/!?(?:\[[^\]]*\])\(([^)]+)\)/g)) {
    const rawTarget = match[1]?.trim();
    if (!rawTarget || rawTarget.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(rawTarget)) continue;
    const targetWithoutTitle = rawTarget.startsWith("<")
      ? rawTarget.slice(1, rawTarget.indexOf(">"))
      : rawTarget.split(/\s+["']/)[0]!;
    const decodedTarget = decodeURIComponent(targetWithoutTitle.split("#")[0]!);
    const resolvedTarget = resolve(file, "..", decodedTarget);
    markdownLinks += 1;
    if (!existsSync(resolvedTarget)) problems.push(`失效 Markdown 链接：${relative(root, file)} -> ${decodedTarget}`);
  }
}

if (problems.length) {
  for (const problem of problems) console.error(problem);
  process.exitCode = 1;
} else {
  console.log(JSON.stringify({ checkedTextFiles: files.length, checkedMarkdownLinks: markdownLinks, rootClean: true, utf8: true, stalePhrases: 0 }));
}
