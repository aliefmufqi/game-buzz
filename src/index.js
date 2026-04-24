import { Hono } from "hono";
import { serveStatic, upgradeWebSocket, websocket } from "hono/bun";

const app = new Hono();

// ─── State ───────────────────────────────────────────────────────────────────
let isSessionOpen = false;
let winner = null;

/**
 * Client object shape:
 *   { ws, username, role: "host" | "player" }
 */
const clients = new Map();

// ─── Static files ─────────────────────────────────────────────────────────────
app.use("/client", serveStatic({ path: "./public/index.html" }));

// ─── REST: status endpoint ────────────────────────────────────────────────────
app.get("/status", (c) => {
  const players = [...clients.values()].filter((cl) => cl.role === "player").map((cl) => cl.username);
  const hosts   = [...clients.values()].filter((cl) => cl.role === "host").map((cl) => cl.username);

  return c.json({
    isSessionOpen,
    winner,
    connectedPlayers: players,
    connectedHosts:   hosts,
  });
});

// ─── WebSocket ────────────────────────────────────────────────────────────────
app.get(
  "/ws",
  upgradeWebSocket(() => {
    return {
      onOpen(_, ws) {
        clients.set(ws.raw, {
          ws,
          username: "Anonymous",
          role: "player",          // default role; diubah saat JOIN
        });
        console.log(`[CONNECT] total clients: ${clients.size}`);
      },

      onMessage(event, ws) {
        const client = clients.get(ws.raw);
        if (!client) return;

        let data;
        try {
          data = JSON.parse(event.data);
        } catch {
          client.ws.send(JSON.stringify({ type: "ERROR", message: "Invalid JSON" }));
          return;
        }

        // ── JOIN ─────────────────────────────────────────────────────────────
        if (data.type === "JOIN") {
          client.username = data.username ?? "Anonymous";
          client.role     = data.role === "host" ? "host" : "player";

          console.log(`[JOIN] ${client.username} as ${client.role}`);

          // Konfirmasi ke dirinya sendiri
          client.ws.send(JSON.stringify({
            type:     "JOIN_OK",
            username: client.username,
            role:     client.role,
          }));

          // Umumkan ke semua
          broadcast({
            type:    "INFO",
            message: `${client.username} bergabung sebagai ${client.role === "host" ? "Host 👑" : "Player 🎮"}`,
          });
        }

        // ── START_SESSION (host only) ─────────────────────────────────────────
        if (data.type === "START_SESSION") {
          if (client.role !== "host") {
            client.ws.send(JSON.stringify({
              type:    "ERROR",
              message: "Hanya Host yang bisa memulai sesi.",
            }));
            return;
          }

          isSessionOpen = true;
          winner        = null;

          console.log(`[SESSION] Dimulai oleh ${client.username}`);

          broadcast({
            type:    "SESSION_STARTED",
            message: "MULAI! Tekan BUZZ secepat mungkin!",
          });
        }

        // ── RESET_SESSION (host only) ─────────────────────────────────────────
        if (data.type === "RESET_SESSION") {
          if (client.role !== "host") {
            client.ws.send(JSON.stringify({
              type:    "ERROR",
              message: "Hanya Host yang bisa mereset sesi.",
            }));
            return;
          }

          isSessionOpen = false;
          winner        = null;

          console.log(`[RESET] Dilakukan oleh ${client.username}`);

          broadcast({
            type:    "SESSION_RESET",
            message: "Sesi direset. Tunggu Host memulai lagi.",
          });
        }

        // ── BUZZ (player only) ────────────────────────────────────────────────
        if (data.type === "BUZZ") {
          if (client.role !== "player") {
            client.ws.send(JSON.stringify({
              type:    "ERROR",
              message: "Host tidak bisa buzz.",
            }));
            return;
          }

          if (!isSessionOpen) {
            client.ws.send(JSON.stringify({
              type:    "ERROR",
              message: "Sesi belum dimulai!",
            }));
            return;
          }

          if (winner) {
            client.ws.send(JSON.stringify({
              type:    "ERROR",
              message: `Terlambat! ${winner} sudah buzz lebih dulu.`,
            }));
            return;
          }

          winner        = client.username;
          isSessionOpen = false;   // tutup sesi setelah ada pemenang

          console.log(`[BUZZ] Pemenang: ${winner}`);

          broadcast({
            type:   "WINNER_ANNOUNCED",
            winner,
          });
        }
      },

      onClose(_, ws) {
        const client = clients.get(ws.raw);
        if (client) {
          console.log(`[DISCONNECT] ${client.username} (${client.role})`);
          clients.delete(ws.raw);

          broadcast({
            type:    "INFO",
            message: `${client.username} meninggalkan ruangan.`,
          });
        }
      },

      onError(error, ws) {
        console.error("[WS ERROR]", error);
        clients.delete(ws.raw);
      },
    };
  })
);

// ─── Helpers ──────────────────────────────────────────────────────────────────
function broadcast(data) {
  const payload = JSON.stringify(data);
  for (const [, client] of clients) {
    client.ws.send(payload);
  }
}

/** Kirim pesan hanya ke semua host */
function broadcastToHosts(data) {
  const payload = JSON.stringify(data);
  for (const [, client] of clients) {
    if (client.role === "host") client.ws.send(payload);
  }
}

export default {
  port: 3000,
  fetch: app.fetch,
  websocket,
};