import { expect, it, vi } from "vitest";
import { saveDrawing } from "../src/api/drawings";

const put = vi.hoisted(() => vi.fn());
vi.mock("../src/api/client", () => ({
  api: { put },
  isAxiosError: () => false,
  API_URL: "/api",
}));

it("only sends the exact suffix of an acknowledged scene at the same version", async () => {
  vi.stubGlobal("CompressionStream", undefined);
  try {
    const first = { id: "a", points: [[1, 2]], text: "x".repeat(100_000) };
    const elements = [first];
    const save = async (version: number, appendV1 = true) => {
      put.mockResolvedValueOnce({
        data: {
          id: "board",
          version: version + 1,
          updatedAt: new Date().toISOString(),
          appendV1,
        },
      });
      await saveDrawing("board", { elements, version, appState: { zoom: 1 } });
      const [path, body] = put.mock.calls.at(-1)!;
      return { path, ...JSON.parse(body) };
    };
    expect((await save(1, false)).path).toBe("/drawings/board");
    elements.push({ ...first, id: "b", text: "" });
    expect((await save(2)).path).toBe("/drawings/board");
    elements.push({ ...first, id: "c", text: "" });
    expect(await save(3)).toEqual({
      path: "/drawings/board/append",
      elements: [elements[2]],
      version: 3,
      appState: { zoom: 1 },
    });
    first.points[0][0] = 9;
    elements.push({ ...first, id: "d", text: "" });
    expect((await save(4)).elements).toEqual(elements);
    elements.push({ ...first, id: "e", text: "" });
    expect((await save(6)).path).toBe("/drawings/board");
  } finally {
    vi.unstubAllGlobals();
  }
});
