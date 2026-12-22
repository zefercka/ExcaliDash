import type { Express } from "express";
import type { Server } from "socket.io";
import { monitorEventLoopDelay } from "node:perf_hooks";

const counters = new Map<
  string,
  { count: number; bytes: number; ms: number; maxBytes: number }
>();
export function recordMetric(key: string, bytes = 0, ms = 0) {
  const value = counters.get(key) ?? { count: 0, bytes: 0, ms: 0, maxBytes: 0 };
  value.count++;
  value.bytes += bytes;
  value.ms += ms;
  value.maxBytes = Math.max(value.maxBytes, bytes);
  counters.set(key, value);
}
export function attachMetrics(app: Express, io: Server) {
  const lag = monitorEventLoopDelay({ resolution: 20 });
  lag.enable();
  setInterval(() => {
    console.info(
      "[tutor]",
      JSON.stringify({
        windowSeconds: 10,
        lagP99Ms: lag.percentile(99) / 1e6,
        events: Object.fromEntries(counters),
      }),
    );
    counters.clear();
    lag.reset();
  }, 10000).unref();
  app.use((req, res, next) => {
    const save = req.method === "PUT" && req.path.startsWith("/drawings/");
    const image = req.method === "GET" && req.path.startsWith("/files/");
    if (save || image) {
      const start = performance.now();
      res.once("finish", () =>
        recordMetric(
          (save ? "put" : "image") + "." + res.statusCode,
          Number(req.headers["content-length"]) || 0,
          performance.now() - start,
        ),
      );
    }
    next();
  });
  const known = new Set([
    "element-update",
    "cursor-move",
    "visible-bounds",
    "presence-update",
    "join-room",
    "user-activity",
    "access-changed",
  ]);
  io.on("connection", (socket) => {
    const track =
      (dir: string) =>
      (event: string, ...args: unknown[]) => {
        try {
          recordMetric(
            dir + "." + (known.has(event) ? event : "other"),
            Buffer.byteLength(JSON.stringify(args)),
          );
        } catch {
          recordMetric("unmeasured");
        }
      };
    socket.onAny(track("in"));
    socket.onAnyOutgoing(track("out"));
  });
}
