import { describe, expect, it } from "vitest";
import { canInferAppendOrder, reconcileElements } from "../src/utils/sync";
import {
  prepareOrderKeys,
  dropInvalidOrderKeys,
  isValidOrderKey,
} from "../src/utils/orderKeys";

describe("order keys", () => {
  it("infers a complete append even alongside updates to older strokes", () => {
    const previous = ["a", "b"];
    const next = [...previous, "c", "d"];
    const changes = [{ id: "b" }, { id: "c" }, { id: "d" }];
    expect(canInferAppendOrder(previous, next, changes)).toBe(true);
    expect(canInferAppendOrder(previous, next, changes.slice(1))).toBe(true);
    expect(canInferAppendOrder(previous, next, changes.slice(2))).toBe(false);
    expect(canInferAppendOrder(previous, next, changes.slice(0, 2))).toBe(
      false,
    );
    expect(canInferAppendOrder(["b", "a"], next, changes)).toBe(false);
    expect(canInferAppendOrder(["a", "c"], next, changes)).toBe(false);
    expect(canInferAppendOrder(next, previous, changes)).toBe(false);
    expect(canInferAppendOrder(null, next, changes)).toBe(false);
  });
  it("converges on the same stacking order for concurrent strokes", () => {
    const a = { id: "a", index: "a2" };
    const b = { id: "b", index: "a2" };
    const c = { id: "c", index: "a1" };
    expect(reconcileElements([c, b], [a])).toEqual([c, a, b]);
    expect(reconcileElements([c, a], [b])).toEqual([c, a, b]);
    expect(reconcileElements([b, a], [c])).toEqual([c, a, b]);
  });
  it("prepares identical ordered keys only for unindexed imports", () => {
    const raw = [{ id: "b" }, { id: "a" }];
    const prepared = prepareOrderKeys(raw);
    expect(prepared).toEqual(prepareOrderKeys(raw));
    expect(prepared).toMatchObject([{ index: "a0" }, { index: "a1" }]);
    expect(prepareOrderKeys(prepared)).toBe(prepared);
    const mixed = [{ id: "b", index: "a3" }, { id: "a" }];
    expect(prepareOrderKeys(mixed)).toBe(mixed);
  });

  it("accepts keys fractional-indexing generates", () => {
    for (const key of [
      "a0",
      "a1",
      "aV",
      "az",
      "b00",
      "b0V",
      "a0V",
      "Zz",
      "a0G",
    ]) {
      expect(isValidOrderKey(key), key).toBe(true);
    }
  });

  it("rejects malformed keys", () => {
    for (const key of [
      "",
      "a",
      "az0",
      "a10",
      "b0",
      "!x",
      "a0-",
      "A" + "0".repeat(26),
    ]) {
      expect(isValidOrderKey(key), key).toBe(false);
    }
  });

  it("keeps array identity when no order keys need repair", () => {
    const ok = [{ id: "1", index: "a0" }, { id: "2" }];
    expect(dropInvalidOrderKeys(ok)).toBe(ok);
  });

  it("keeps malformed elements between their valid stacking neighbors", () => {
    const back = { id: "back", index: "a0" };
    const middle = { id: "middle", index: "az0" };
    const front = { id: "front", index: "a1" };

    const repaired = dropInvalidOrderKeys([back, middle, front]);

    expect(repaired).toEqual([back, { id: "middle" }, front]);
    expect(repaired[0]).toBe(back);
    expect(repaired[2]).toBe(front);
    expect(middle.index).toBe("az0");
  });
});
