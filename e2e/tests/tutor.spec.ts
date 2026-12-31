import { test, expect, type Browser, type Page } from "@playwright/test";
import { owner, viewer, tutorPeer } from "../fixtures/auth";
import {
  API_URL,
  createDrawing,
  deleteDrawing,
  getCsrfHeaders,
  getDrawing,
} from "./helpers/api";
import { readFileSync } from "node:fs";
import path from "node:path";

const count = (p: Page) =>
  p.evaluate(
    () =>
      (window as any).__EXCALIDASH_EXCALIDRAW_API__.getSceneElements().length,
  );
const compare = process.env.TUTOR_COMPARE === "1";
for (const mode of compare ? ["full", "append"] : ["default"]) {
  test(`tutor: concurrent edits, third participant and reload (${mode})`, async ({
    browser,
    baseURL,
  }) => runTutor(browser, baseURL, mode));
}

async function runTutor(
  browser: Browser,
  baseURL: string | undefined,
  mode: string,
) {
  test.setTimeout(600000);
  const samples = Number(process.env.TUTOR_STROKES ?? 1);
  const rtt = Number(process.env.TUTOR_RTT ?? 0);
  const mbps = Number(process.env.TUTOR_MBPS ?? 0);
  const contexts = await Promise.all(
    [owner, viewer, tutorPeer].map(async (user) => {
      const ctx = await browser.newContext({ baseURL });
      const r = await ctx.request.post(API_URL + "/auth/login", {
        headers: await getCsrfHeaders(ctx.request),
        data: { email: user.email, password: user.password },
      });
      expect(r.status()).toBe(200);
      return ctx;
    }),
  );
  const request = contexts[0].request;
  const data =
    process.env.TUTOR_LARGE === "1"
      ? JSON.parse(
          readFileSync(
            path.resolve(__dirname, "../../tutor-5000.excalidraw"),
            "utf8",
          ),
        )
      : { elements: [], files: {} };
  const n = data.elements.length;
  const image = data.elements.find((el: any) => el.type === "image");
  if (image) image.status = "pending";
  const { id } = await createDrawing(request, {
    name: "Tutor synthetic",
    elements: data.elements,
    files: data.files,
  });
  try {
    for (const user of [viewer, tutorPeer]) {
      const grant = await request.post(
        API_URL + "/drawings/" + id + "/permissions",
        {
          headers: await getCsrfHeaders(request),
          data: { granteeUserId: user.id, permission: "edit" },
        },
      );
      expect(grant.ok()).toBeTruthy();
    }
    let sceneWrites = 0;
    const open = async (i: number) => {
      const page = await contexts[i].newPage();
      page.on("request", (req) => {
        if (
          req.method() === "PUT" &&
          new URL(req.url()).pathname.endsWith("/drawings/" + id)
        )
          sceneWrites++;
      });
      if (compare) {
        // Change only the advertised HTTP capability in the local Vite
        // module. Never proxy the measured PUT or WebSocket traffic.
        await page.route(
          /\/src\/api\/drawings\.ts(?:\?.*)?$/,
          async (route) => {
            const response = await route.fetch();
            const source = await response.text();
            const flag = ".appendV1 === true";
            expect(source).toContain(flag);
            await route.fulfill({
              response,
              body:
                mode === "full"
                  ? source.replace(flag, ".appendV1 === false")
                  : source,
            });
          },
        );
      }
      const totals = {
        live: 0,
        saved: 0,
        bytes: 0,
        conflicts: 0,
        appendSaves: 0,
        appendBytes: 0,
        fullSaveBytes: 0,
        orders: 0,
        filePackets: 0,
        elementCount: 0,
      };
      page.on("response", async (response) => {
        if (response.status() === 409) totals.conflicts++;
        const request = response.request();
        if (request.method() !== "PUT" || !response.ok()) return;
        const path = new URL(response.url()).pathname;
        // Chrome omits Blob bodies from postDataBuffer for gzip requests.
        const bytes =
          Number(await request.headerValue("content-length")) ||
          request.postDataBuffer()?.length ||
          0;
        if (path.endsWith("/drawings/" + id + "/append")) {
          totals.appendSaves++;
          totals.appendBytes += bytes;
        } else if (path.endsWith("/drawings/" + id)) {
          totals.fullSaveBytes += bytes;
        }
      });
      page.on("websocket", (socket) => {
        socket.on("framesent", ({ payload }) => {
          if (
            typeof payload !== "string" ||
            !payload.startsWith('42["element-update"')
          )
            return;
          const frame = JSON.parse(payload.slice(2))[1];
          totals.live++;
          totals.bytes += Buffer.byteLength(payload);
          totals.elementCount += frame.elements.length;
          if (frame.files) totals.filePackets++;
          if (frame.elementOrder) totals.orders++;
        });
        socket.on("framereceived", ({ payload }) => {
          if (
            typeof payload === "string" &&
            payload.startsWith('42["element-update"') &&
            payload.slice(0, 200).includes('"persisted":true')
          )
            totals.saved += Buffer.byteLength(payload);
        });
      });
      page.on("close", () => console.log("socket counters", i, totals));
      if (rtt || mbps || compare) {
        // Model each direction independently with FIFO serialization and
        // half the requested round trip per hop. HTTP remains local.
        await page.addInitScript(
          ({ rtt, mbps, compare }) => {
            const timing = ((window as any).__strokeTiming = {
              down: [] as number[],
              packets: new Map<string, number>(),
              wire: new Map<string, number>(),
            });
            if (compare)
              addEventListener(
                "pointerdown",
                () => timing.down.push(Date.now()),
                true,
              );
            const mark = (data: unknown, target = timing.packets) => {
              if (
                !compare ||
                typeof data !== "string" ||
                !data.startsWith('42["element-update"')
              )
                return;
              const now = Date.now();
              for (const el of JSON.parse(data.slice(2))[1].elements ?? [])
                if (!target.has(el.id)) target.set(el.id, now);
            };
            // Keep the native handshake and browser cookies. Queue only the
            // application frames of the collaboration connection.
            const queue = () => {
              let freeAt = 0;
              return (data: unknown, deliver: () => void) => {
                const bytes =
                  typeof data === "string"
                    ? new TextEncoder().encode(data).length
                    : data instanceof Blob
                      ? data.size
                      : (data as ArrayBuffer).byteLength;
                const now = performance.now();
                freeAt =
                  Math.max(freeAt, now) +
                  (mbps ? (bytes * 8) / (1000 * mbps) : 0);
                setTimeout(deliver, freeAt - now + rtt / 2);
              };
            };
            const Native = window.WebSocket;
            window.WebSocket = class extends Native {
              private outbound = queue();
              private incoming = queue();
              private replayed = new WeakSet<Event>();
              constructor(url: string | URL, protocols?: string | string[]) {
                super(url, protocols);
                if (this.url.includes("/socket.io/"))
                  this.addEventListener("message", (event) => {
                    if (this.replayed.has(event)) return;
                    mark(event.data, timing.wire);
                    event.stopImmediatePropagation();
                    this.incoming(event.data, () => {
                      if (this.readyState !== Native.OPEN) return;
                      const delivered = new MessageEvent("message", {
                        data: event.data,
                        origin: event.origin,
                      });
                      this.replayed.add(delivered);
                      mark(event.data);
                      this.dispatchEvent(delivered);
                    });
                  });
              }
              send(data: Parameters<WebSocket["send"]>[0]) {
                if (!this.url.includes("/socket.io/")) return super.send(data);
                mark(data);
                this.outbound(data, () => {
                  if (this.readyState !== Native.OPEN) return;
                  mark(data, timing.wire);
                  super.send(data);
                });
              }
            };
          },
          { rtt, mbps, compare },
        );
      }
      await page.goto("/editor/" + id);
      await page.waitForFunction(
        () =>
          (window as any).__EXCALIDASH_SOCKET_STATUS__?.connected &&
          !!(window as any).__EXCALIDASH_EXCALIDRAW_API__,
        undefined,
        { timeout: 60000 },
      );
      return page;
    };
    const [a, b] = await Promise.all([open(0), open(1)]);
    await expect(a.getByTestId("collaborator-avatar")).toHaveCount(2, {
      timeout: 30000,
    });
    const draw = async (p: Page, x: number) => {
      await p.locator('label:has([data-testid="toolbar-freedraw"])').click();
      await p.mouse.move(x, 300);
      await p.mouse.down();
      await p.mouse.move(x + 65, 360, { steps: 6 });
      await p.mouse.up();
    };
    for (const p of [a, b]) {
      await expect.poll(() => count(p), { timeout: 30000 }).toBe(n);
      await p.waitForFunction(
        (expected) => {
          const api = (window as any).__EXCALIDASH_EXCALIDRAW_API__;
          return (
            Object.values(api.getFiles()).filter((file: any) =>
              file.dataURL.startsWith("data:"),
            ).length === expected
          );
        },
        Object.keys(data.files).length,
        { timeout: 60000 },
      );
    }
    if (image) {
      // Allow the autosave debounce to fire if hydration queued a write.
      await a.waitForTimeout(1500);
      expect(sceneWrites).toBe(0);
    }
    const times: number[] = [];
    const images = new Set<string>();
    for (const page of [a, b])
      page.on("request", (req) => {
        if (req.method() === "GET" && req.url().includes("/api/files/"))
          images.add(req.url());
      });
    await a.locator('label:has([data-testid="toolbar-freedraw"])').click();
    const observations: {
      id: string;
      start: number;
      inbound: number;
      arrived: number;
      seen: number;
      end: number;
    }[] = [];
    if (compare)
      await a.evaluate(() => ((window as any).__strokeTiming.down.length = 0));
    for (let i = 0; i < samples; i++) {
      await a.mouse.move(400 + (i % 40) * 8, 300);
      const received = b.evaluate(async (size) => {
        const api = (window as any).__EXCALIDASH_EXCALIDRAW_API__;
        const deadline = Date.now() + 20000;
        while (api.getSceneElements().length <= size && Date.now() < deadline)
          await new Promise(requestAnimationFrame);
        const element = api.getSceneElements()[size];
        if (!element) throw new Error("Remote stroke timed out");
        const seen = Date.now();
        const arrived = (window as any).__strokeTiming?.packets.get(element.id);
        const inbound = (window as any).__strokeTiming?.wire.get(element.id);
        await new Promise(requestAnimationFrame);
        return { id: element.id, inbound, arrived, seen, end: Date.now() };
      }, n + i);
      const start = Date.now();
      await a.mouse.down();
      await a.mouse.move(465 + (i % 40) * 8, 360, { steps: 6 });
      await a.mouse.up();
      const observation = await received;
      observations.push({ ...observation, start });
      const { end } = observation;
      expect(end).toBeGreaterThanOrEqual(start);
      times.push(end - start);
    }
    times.sort((a, b) => a - b);
    if (compare) {
      const stages = await a.evaluate((rows) => {
        const { down, packets, wire } = (window as any).__strokeTiming;
        return rows.map(({ id, start, inbound, arrived, seen, end }, i) => {
          const send = packets.get(id);
          const outbound = wire.get(id);
          return [
            down[i] - start,
            send - down[i],
            outbound - send,
            inbound - outbound,
            arrived - inbound,
            seen - arrived,
            end - seen,
          ];
        });
      }, observations);
      console.log(
        "profile",
        mode,
        "input, sender, outbound, transport, inbound, receiver, frame [count, median, p95]",
        JSON.stringify(
          stages[0].map((_, i) => {
            const column = stages
              .map((row) => row[i])
              .filter(Number.isFinite)
              .sort((a, b) => a - b);
            return [
              column.length,
              ...[0.5, 0.95].map(
                (q) => column[Math.ceil(q * column.length) - 1],
              ),
            ];
          }),
        ),
      );
    }
    console.log("stroke ms", {
      samples,
      rtt,
      mbps,
      median: times[Math.ceil(samples / 2) - 1],
      p95: times[Math.ceil(samples * 0.95) - 1],
      p99: times[Math.ceil(samples * 0.99) - 1],
      imageRefetches: images.size,
    });
    expect(images.size).toBe(0);
    await expect
      .poll(async () => (await getDrawing(request, id)).elements?.length, {
        timeout: 30000,
      })
      .toBe(n + samples);
    const c = await open(2);
    await expect.poll(() => count(c)).toBe(n + samples);
    await Promise.all([draw(a, 470), draw(b, 620)]);
    for (const p of [a, b, c])
      await expect
        .poll(() => count(p), { timeout: 30000 })
        .toBe(n + samples + 2);
    await expect
      .poll(async () => (await getDrawing(request, id)).elements?.length, {
        timeout: 45000,
      })
      .toBe(n + samples + 2);
    // Equal counts can mask an endless fight over the last two indices.
    // After pending saves settle, peers must agree and writes must stop.
    const tail = (page: Page) =>
      page.evaluate(() =>
        (window as any).__EXCALIDASH_EXCALIDRAW_API__
          .getSceneElements()
          .slice(-2)
          .map((el: { id: string }) => el.id),
      );
    await expect
      .poll(
        async () => {
          const orders = await Promise.all([a, b, c].map(tail));
          return new Set(orders.map((order) => JSON.stringify(order))).size;
        },
        { timeout: 30000 },
      )
      .toBe(1);
    await expect
      .poll(
        async () => {
          const first = await getDrawing(request, id);
          await new Promise((resolve) => setTimeout(resolve, 6000));
          const second = await getDrawing(request, id);
          return (
            typeof first.version === "number" &&
            first.version === second.version
          );
        },
        { timeout: 60000 },
      )
      .toBe(true);
    await c.reload();
    await c.waitForFunction(
      () => !!(window as any).__EXCALIDASH_EXCALIDRAW_API__,
    );
    await expect.poll(() => count(c)).toBe(n + samples + 2);
  } finally {
    await Promise.all(
      contexts.map((ctx) => Promise.all(ctx.pages().map((p) => p.close()))),
    );
    await deleteDrawing(request, id);
    await Promise.all(contexts.map((c) => c.close()));
  }
}
