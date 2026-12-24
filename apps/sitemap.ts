import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export function sourceDates(directory: string): Map<string, Date> {
  const dates = new Map<string, Date>();
  const options = { cwd: directory, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 } as const;
  const shallow = spawnSync("git", ["rev-parse", "--is-shallow-repository"], options);
  if (shallow.status !== 0) return dates;
  const showRoot = shallow.stdout.trim() === "false";
  const history = spawnSync(
    "git",
    [
      "-c",
      `log.showRoot=${showRoot}`,
      "log",
      "--first-parent",
      "--relative",
      "--no-renames",
      "--format=@%ct",
      "--name-only",
      "--",
      ".",
    ],
    options,
  );
  if (history.status !== 0) return dates;

  let date: Date | undefined;
  for (const line of history.stdout.split("\n")) {
    if (/^@\d+$/.test(line)) {
      date = new Date(Number(line.slice(1)) * 1000);
    } else if (line && date && !dates.has(line) && existsSync(join(directory, line))) {
      dates.set(line, date);
    }
  }
  return dates;
}
