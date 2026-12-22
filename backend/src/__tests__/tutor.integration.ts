import { it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "../generated/client";
import { reclaimSqliteFreeSpace } from "../db/sqliteMaintenance";
import { appendedElements } from "../routes/dashboard/appendDelta";
it("only emits a tail for an exact append", () => {
  const a = '[{"id":"a","x":1}]';
  expect(appendedElements(a, a)).toEqual([]);
  expect(appendedElements(a, '[{"id":"a","x":1},{"id":"b"}]')).toEqual([
    { id: "b" },
  ]);
  for (const x of ["[]", '[{"id":"a","x":2}]', '[{"id":"b"},{"id":"a","x":1}]'])
    expect(appendedElements(a, x)).toBeNull();
});
it("reclaims pages once on a temporary WAL database", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tutor-"));
  const url = "file:" + join(dir, "vacuum.db").replaceAll("\\", "/");
  const db = new PrismaClient({ datasources: { db: { url } } });
  try {
    await db.$queryRawUnsafe("PRAGMA auto_vacuum=INCREMENTAL");
    await db.$queryRawUnsafe("PRAGMA journal_mode=WAL");
    await db.$executeRawUnsafe(
      "CREATE TABLE sample(id INTEGER PRIMARY KEY, payload BLOB)",
    );
    await db.$executeRawUnsafe(
      "INSERT INTO sample VALUES (1,zeroblob(128)), (2,zeroblob(12582912))",
    );
    await db.$executeRawUnsafe("DELETE FROM sample WHERE id=2");
    const pending = reclaimSqliteFreeSpace(db, url);
    expect(reclaimSqliteFreeSpace(db, url)).toBe(pending);
    const result = await pending;
    expect(result?.mode).toBe("incremental");
    expect(result!.after.freePageCount).toBeLessThan(
      result!.before.freePageCount,
    );
    expect(await db.$queryRawUnsafe("PRAGMA journal_mode")).toEqual([
      { journal_mode: "wal" },
    ]);
    expect(
      await db.$queryRawUnsafe("SELECT length(payload) AS size FROM sample"),
    ).toEqual([{ size: 128n }]);
    expect(await db.$queryRawUnsafe("PRAGMA integrity_check")).toEqual([
      { integrity_check: "ok" },
    ]);
  } finally {
    await db.$disconnect();
    rmSync(dir, { recursive: true, force: true });
  }
});
