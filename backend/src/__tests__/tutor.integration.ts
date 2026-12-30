import { it, expect, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "../generated/client";
import { reclaimSqliteFreeSpace } from "../db/sqliteMaintenance";
import { appendedElements } from "../routes/dashboard/appendDelta";

it("reads committed permissions during a WAL write and sees revocation after commit", async () => {
  const dir = mkdtempSync(join(tmpdir(), "room-reader-"));
  const url = "file:" + join(dir, "access.db").replaceAll("\\", "/");
  vi.stubEnv("DATABASE_URL", url);
  const writer = new PrismaClient({ datasources: { db: { url } } });
  let reader: PrismaClient | undefined;
  try {
    const { createRoomAccessReader } = await import("../db/prisma");
    reader = createRoomAccessReader();
    const db = reader;
    await writer.$queryRawUnsafe("PRAGMA journal_mode=WAL");
    await writer.$executeRawUnsafe("CREATE TABLE grants (allowed INTEGER)");
    await writer.$executeRawUnsafe("INSERT INTO grants VALUES (1)");
    const read = () => db.$queryRawUnsafe("SELECT allowed FROM grants");
    await writer.$transaction(async (tx) => {
      await tx.$executeRawUnsafe("DELETE FROM grants");
      expect(await read()).toEqual([{ allowed: 1 }]);
    });
    expect(await read()).toEqual([]);
  } finally {
    vi.unstubAllEnvs();
    await Promise.all([reader?.$disconnect(), writer.$disconnect()]);
    rmSync(dir, { recursive: true, force: true });
  }
});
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
