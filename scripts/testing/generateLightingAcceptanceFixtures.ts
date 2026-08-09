import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { projectWorldLighting } from "../../shared/rules/worldLighting";

const outputDirectory = resolve(process.cwd(), "clients/godot/test-output/lighting");
mkdirSync(outputDirectory, { recursive: true });

const localTimes = ["06-00", "12-00", "18-00", "21-00", "00-00"] as const;
const fixtures = localTimes.map((label) => {
  const [hour, minute] = label.split("-").map(Number);
  const localDay = hour === 0 ? 6 : 5;
  const utcHour = (hour! - 8 + 24) % 24;
  const utcDay = hour! < 8 ? localDay - 1 : localDay;
  const worldTime = new Date(Date.UTC(2026, 7, utcDay, utcHour, minute)).toISOString();
  return { label, worldTime, projection: projectWorldLighting(worldTime) };
});

writeFileSync(
  resolve(outputDirectory, "fixtures.json"),
  `${JSON.stringify({ rulesVersion: 1, fixtures }, null, 2)}\n`,
  "utf8",
);

console.log(`LIGHTING_FIXTURES_OK ${fixtures.length} ${outputDirectory}`);
