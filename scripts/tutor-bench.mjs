import { createRequire } from "node:module";
const { appendedElements } = createRequire(import.meta.url)(
  "../backend/dist/routes/dashboard/appendDelta.js",
);
import { writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
export function generate(n) {
  const images = 56;
  const points = Math.max(16, Math.floor(850000 / n));
  const files = {};
  const elements = Array.from({ length: n }, (_, i) => {
    const id = String(i).padStart(21, "a");
    const base = {
      id,
      x: (i % 100) * 55,
      y: Math.floor(i / 100) * 40,
      width: 48,
      height: 30,
      version: 1,
      versionNonce: i + 1,
      seed: i + 1,
      updated: 1,
      isDeleted: false,
      angle: 0,
      strokeWidth: 1,
      strokeColor: "#111111",
      backgroundColor: "transparent",
      opacity: 100,
      fillStyle: "solid",
      strokeStyle: "solid",
      roughness: 1,
      groupIds: [],
      boundElements: null,
      frameId: null,
      link: null,
      locked: false,
      roundness: null,
    };
    if (i < images) {
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="30"><rect width="48" height="30" fill="#abc"/><text y="16">' +
        i +
        "</text></svg>";
      files[id] = {
        id,
        mimeType: "image/svg+xml",
        created: 1,
        dataURL:
          "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64"),
      };
      return {
        ...base,
        type: "image",
        fileId: id,
        status: "saved",
        scale: [1, 1],
      };
    }
    return {
      ...base,
      type: "freedraw",
      simulatePressure: true,
      pressures: [],
      lastCommittedPoint: null,
      points: Array.from({ length: points }, (_, j) => [
        +((48 * j) / points).toFixed(2),
        +(15 * Math.sin(j + i) - 15 * Math.sin(i)).toFixed(2),
      ]),
    };
  });
  return { type: "excalidraw", version: 2, elements, files, appState: {} };
}
for (const n of [1000, 5000, 10000, 20000]) {
  const scene = generate(n);
  if (process.argv[2] === String(n))
    writeFileSync("tutor-" + n + ".excalidraw", JSON.stringify(scene));
  const before = JSON.stringify(scene.elements);
  const stroke = { ...scene.elements.at(-1), id: "new-stroke-1234567890" };
  const after = JSON.stringify([...scene.elements, stroke]);
  const t = performance.now();
  const elements = JSON.parse(after);
  const elementOrder = elements.map((e) => e.id);
  const bytes = Buffer.byteLength(
    JSON.stringify({ elements, elementOrder, files: scene.files }),
  );
  const oldMs = performance.now() - t;
  const start = performance.now();
  const tail = appendedElements(before, after);
  if (tail?.length !== 1) throw new Error("Missing stroke");
  const delta = Buffer.byteLength(
    JSON.stringify({ elements: tail, baseVersion: 1 }),
  );
  console.log(
    n,
    bytes,
    delta,
    oldMs.toFixed(1),
    (performance.now() - start).toFixed(1),
    JSON.stringify(elementOrder).length,
  );
}
