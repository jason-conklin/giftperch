import { readdirSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const directory = path.resolve("src/server/awin");
const tests = readdirSync(directory)
  .filter((name) => name.endsWith(".test.ts"))
  .sort()
  .map((name) => path.join(directory, name));

if (tests.length === 0) {
  throw new Error("No Awin test files were found.");
}

const result = spawnSync(process.execPath, ["--import", "tsx", "--test", ...tests], {
  cwd: process.cwd(),
  stdio: "inherit",
});
process.exitCode = result.status ?? 1;
