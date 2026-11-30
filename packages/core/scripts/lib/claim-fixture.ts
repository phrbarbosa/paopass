// Frozen fixtures are generated once. The output path is claimed up front with an exclusive create
// (refuses to overwrite, with no exists-then-write window), so a run that would be refused fails
// before doing any work, and an empty claim is removed if the script ends without writing it.
import { closeSync, openSync, unlinkSync, writeFileSync } from "node:fs";

export function claimFixture(out: URL, what: string, { force = false } = {}): (data: string | Uint8Array) => void {
  if (force) return (data) => writeFileSync(out, data);
  let fd: number;
  try {
    fd = openSync(out, "wx", 0o644);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    console.error(`${out.pathname} exists. ${what}; refusing to overwrite.`);
    process.exit(1);
  }
  let written = false;
  process.on("exit", () => {
    if (written) return;
    closeSync(fd);
    unlinkSync(out);
  });
  return (data) => {
    writeFileSync(fd, data);
    closeSync(fd);
    written = true;
  };
}
