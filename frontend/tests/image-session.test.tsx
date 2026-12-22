import { afterEach, expect, it, vi } from "vitest";
import { disposeImages, imageSignal } from "../src/pages/editor/imageSession";
import { rehydrateFilesFromUrls } from "../src/utils/rehydrateFiles";

afterEach(() => vi.unstubAllGlobals());

it("shares only concurrent image reads from the same editor and aborts on close", async () => {
  const editor = {};
  const files = { a: { dataURL: "/api/files/board/a" } };
  const fetch = vi.fn(async () => new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", fetch);
  const signal = imageSignal(editor);
  const first = rehydrateFilesFromUrls(files, signal);
  const second = rehydrateFilesFromUrls(files, imageSignal(editor));
  const other = rehydrateFilesFromUrls(files, imageSignal({}));
  expect(fetch).toHaveBeenCalledTimes(2);
  disposeImages(editor);
  expect(signal.aborted).toBe(true);
  await Promise.all([first, second, other]);
  await rehydrateFilesFromUrls(files, imageSignal(editor));
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(imageSignal(editor)).not.toBe(signal);
});
