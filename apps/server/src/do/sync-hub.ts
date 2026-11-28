import { DurableObject } from "cloudflare:workers";

/**
 * One hub per user. Devices hold a hibernatable WebSocket; when anything they can read
 * changes, the hub sends a tiny "changed" hint and the device pulls /sync. No vault data
 * ever flows through the socket.
 */
export class SyncHub extends DurableObject {
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    // Keep-alive pings are answered by the runtime without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  override async fetch(req: Request): Promise<Response> {
    if (req.headers.get("Upgrade") !== "websocket") return new Response("expected websocket", { status: 426 });
    const deviceId = req.headers.get("X-Device-Id") ?? "";
    // Bound the number of sockets per user (a runaway client must not grow this forever).
    const open = this.ctx.getWebSockets();
    if (open.length >= 20) open[0]!.close(1013, "too many connections");
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [deviceId]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  /** RPC from the Worker after a mutation. */
  async notify(hint: { vaultId?: string; rev?: number; reason?: string; fromDevice?: string }): Promise<number> {
    const msg = JSON.stringify({ t: "changed", ...hint });
    let n = 0;
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
        n++;
      } catch {
        /* closed */
      }
    }
    return n;
  }

  /** Clients never need to send anything but pings (auto-answered). */
  override async webSocketMessage(ws: WebSocket): Promise<void> {
    ws.close(1003, "unexpected message");
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try {
      ws.close(code, "bye");
    } catch {
      /* already closed */
    }
  }
}
