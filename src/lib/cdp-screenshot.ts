// Node-only CDP screenshot helper. Imports the `ws` package, so it must only
// be imported from Convex modules marked "use node" (or plain Node scripts).
import WebSocket from "ws";

// Best-effort CDP screenshot over a WebSocket. The browser's cdpUrl embeds
// its auth (per Browser Use docs) and is the browser-level endpoint, so page
// screenshots require attaching to a page target first (Target.attachToTarget,
// flatten mode) and sending Page.captureScreenshot with that session id.
// Returns a data: URL or null; never throws.
export async function captureCdpScreenshot(cdpUrl: string): Promise<string | null> {
  try {
    const ws = new WebSocket(cdpUrl);
    const open = await new Promise<boolean>((resolve) => {
      const t = setTimeout(() => resolve(false), 10_000);
      ws.once("open", () => { clearTimeout(t); resolve(true); });
      ws.once("error", () => { clearTimeout(t); resolve(false); });
    });
    if (!open) {
      try { ws.close(); } catch { /* ignore */ }
      return null;
    }

    let nextId = 1;
    const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
    ws.on("message", (raw: unknown) => {
      try {
        const msg = JSON.parse(String(raw)) as { id?: number; result?: unknown; error?: { message?: string } };
        if (typeof msg.id === "number" && pending.has(msg.id)) {
          const entry = pending.get(msg.id)!;
          pending.delete(msg.id);
          if (msg.error) entry.reject(new Error(msg.error.message ?? "CDP error"));
          else entry.resolve(msg.result);
        }
      } catch { /* ignore malformed frames */ }
    });
    const rpc = (method: string, params: Record<string, unknown> = {}, sessionId?: string) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const id = nextId++;
        const t = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP timeout: ${method}`));
        }, 15_000);
        pending.set(id, {
          resolve: (v) => { clearTimeout(t); resolve(v as Record<string, unknown>); },
          reject: (e) => { clearTimeout(t); reject(e); },
        });
        ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
      });

    try {
      const { targetInfos } = await rpc("Target.getTargets");
      const targets = (targetInfos as Array<{ targetId: string; type: string; url?: string }> | undefined) ?? [];
      const pages = targets.filter((t) => t.type === "page");
      // Prefer the page the agent actually browsed over internal blanks.
      const page = pages.find((t) => /^https?:/i.test(t.url ?? "")) ?? pages[0];
      let targetId = page?.targetId;
      if (!targetId) {
        const created = await rpc("Target.createTarget", { url: "about:blank" });
        targetId = String(created.targetId);
      }
      const attached = await rpc("Target.attachToTarget", { targetId, flatten: true });
      const shot = await rpc(
        "Page.captureScreenshot",
        { format: "jpeg", quality: 70 },
        String(attached.sessionId),
      );
      const data = (shot as { data?: string }).data;
      return typeof data === "string" ? `data:image/jpeg;base64,${data}` : null;
    } finally {
      try { ws.close(); } catch { /* ignore */ }
    }
  } catch {
    return null;
  }
}
