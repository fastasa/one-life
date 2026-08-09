import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, extname, relative, resolve } from "node:path";

const root = resolve(process.cwd());
const textExtensions = new Set([
  "", ".css", ".cmd", ".editorconfig", ".example", ".gitattributes", ".gitignore",
  ".html", ".js", ".json", ".md", ".mjs", ".ps1", ".sql", ".ts", ".tsx",
  ".vue", ".yaml", ".yml",
]);
const allowedPlaceholderFragments = ["replace_me", "example", "placeholder", "test-only"];
const secretPatterns = [
  ["私钥", /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
  ["供应商访问令牌", /(?:sk-(?:proj-)?[A-Za-z0-9_-]{16,}|github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[A-Za-z0-9-]{10,})/],
  ["JWT", /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ["Bearer 凭据", /bearer\s+[A-Za-z0-9._~+/-]{16,}={0,2}/i],
  ["凭据字面量", /(?:api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|private[_-]?key|password|passwd)\s*[:=]\s*["'][^"']{8,}["']/i],
  ["带口令的连接地址", /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:@/${}]+:[^\s@/${}]+@/i],
] as const;
const privacyPatterns = [
  ["电子邮箱", /(?<![A-Z0-9._%+-])[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}(?![A-Z0-9._%+-])/i],
  ["Windows 用户目录", /C:\\Users\\[^\\\s"']+/i],
  ["Unix 用户目录", /(?:\/Users|\/home)\/[^/\s"']+/],
  ["中国大陆手机号", /(?<!\d)1[3-9]\d{9}(?!\d)/],
  ["中国大陆身份证号", /(?<!\d)\d{17}[0-9Xx](?!\d)/],
] as const;

const output = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
  cwd: root,
  encoding: "utf8",
});
const candidates = output.split("\0").filter(Boolean);
const problems: string[] = [];

for (const candidate of candidates) {
  const normalized = candidate.replaceAll("\\", "/");
  if (basename(normalized).toLowerCase() === "agents.md") {
    problems.push(`AGENTS.md 不得进入 Git：${normalized}`);
    continue;
  }
  if (/^\.env(?:\.|$)/i.test(basename(normalized)) && basename(normalized) !== ".env.example") {
    problems.push(`环境变量文件不得进入 Git：${normalized}`);
    continue;
  }
  if (/^(?:auth|credentials)\.json$/i.test(basename(normalized))) {
    problems.push(`凭据文件不得进入 Git：${normalized}`);
    continue;
  }
  if (normalized === "scripts/testing/verifyRepositoryPrivacy.ts") continue;
  if (!textExtensions.has(extname(normalized).toLowerCase())) continue;

  const path = resolve(root, normalized);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    problems.push(`无法按 UTF-8 检查：${relative(root, path)}`);
    continue;
  }
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const lowerLine = line.toLowerCase();
    const isPlaceholder = allowedPlaceholderFragments.some((fragment) => lowerLine.includes(fragment));
    for (const [label, pattern] of secretPatterns) {
      if (!isPlaceholder && pattern.test(line)) problems.push(`${label}疑似硬编码：${normalized}:${index + 1}`);
    }
    if (normalized !== "package-lock.json") {
      for (const [label, pattern] of privacyPatterns) {
        if (pattern.test(line)) problems.push(`${label}疑似泄露：${normalized}:${index + 1}`);
      }
    }
  }
}

if (problems.length) {
  for (const problem of [...new Set(problems)]) console.error(problem);
  process.exitCode = 1;
} else {
  console.log(JSON.stringify({ checkedGitCandidates: candidates.length, secrets: 0, privacyFindings: 0, agentsFiles: 0 }));
}
