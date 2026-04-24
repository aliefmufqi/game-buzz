/**
 * tests/buzzer.test.js
 *
 * Unit Tests — Buzzer Game (Host/Player Role Separation)
 * Jalankan: bun test tests/buzzer.test.js
 */

import { describe, test, expect, beforeEach } from "bun:test";

// ─── Simulasi state & logika server ──────────────────────────────────────────
function createState() {
  return { isSessionOpen: false, winner: null };
}

function createClient(username, role) {
  const sent = [];
  return {
    username,
    role,
    sent,
    ws: { send: (m) => sent.push(JSON.parse(m)) },
  };
}

/**
 * Versi murni (pure) dari handler onMessage server.
 * Menggunakan state yang diberikan — tidak bergantung pada global.
 */
function handleMessage(state, client, data) {
  const out = [];
  const broadcast = (msg) => out.push({ to: "all", msg });
  const reply     = (msg) => out.push({ to: "self", msg });

  if (data.type === "JOIN") {
    client.username = data.username ?? "Anonymous";
    client.role     = data.role === "host" ? "host" : "player";
    reply({ type: "JOIN_OK", username: client.username, role: client.role });
    broadcast({ type: "INFO", message: `${client.username} bergabung sebagai ${client.role}` });
  }

  if (data.type === "START_SESSION") {
    if (client.role !== "host") {
      reply({ type: "ERROR", message: "Hanya Host yang bisa memulai sesi." });
      return out;
    }
    state.isSessionOpen = true;
    state.winner = null;
    broadcast({ type: "SESSION_STARTED", message: "MULAI!" });
  }

  if (data.type === "RESET_SESSION") {
    if (client.role !== "host") {
      reply({ type: "ERROR", message: "Hanya Host yang bisa mereset sesi." });
      return out;
    }
    state.isSessionOpen = false;
    state.winner = null;
    broadcast({ type: "SESSION_RESET", message: "Sesi direset." });
  }

  if (data.type === "BUZZ") {
    if (client.role !== "player") {
      reply({ type: "ERROR", message: "Host tidak bisa buzz." });
      return out;
    }
    if (!state.isSessionOpen) {
      reply({ type: "ERROR", message: "Sesi belum dimulai!" });
      return out;
    }
    if (state.winner) {
      reply({ type: "ERROR", message: `Terlambat! ${state.winner} sudah buzz lebih dulu.` });
      return out;
    }
    state.winner = client.username;
    state.isSessionOpen = false;
    broadcast({ type: "WINNER_ANNOUNCED", winner: state.winner });
  }

  return out;
}

// ─── Helper ───────────────────────────────────────────────────────────────────
const selfMsg  = (out) => out.filter(o => o.to === "self").map(o => o.msg);
const allMsg   = (out) => out.filter(o => o.to === "all").map(o => o.msg);
const firstSelf = (out) => selfMsg(out)[0];
const firstAll  = (out) => allMsg(out)[0];

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("🔑 JOIN — Role Assignment", () => {
  test("JOIN dengan role 'host' → role tersimpan sebagai host", () => {
    const state  = createState();
    const client = createClient("Anonymous", "player");
    const out    = handleMessage(state, client, { type: "JOIN", username: "Admin", role: "host" });

    expect(client.role).toBe("host");
    expect(firstSelf(out)).toMatchObject({ type: "JOIN_OK", role: "host" });
  });

  test("JOIN dengan role 'player' → role tersimpan sebagai player", () => {
    const state  = createState();
    const client = createClient("Anonymous", "player");
    handleMessage(state, client, { type: "JOIN", username: "Budi", role: "player" });

    expect(client.role).toBe("player");
  });

  test("JOIN tanpa role → default 'player'", () => {
    const state  = createState();
    const client = createClient("Anonymous", "player");
    handleMessage(state, client, { type: "JOIN", username: "Budi" });

    expect(client.role).toBe("player");
  });

  test("JOIN broadcast info ke semua", () => {
    const state  = createState();
    const client = createClient("Anonymous", "player");
    const out    = handleMessage(state, client, { type: "JOIN", username: "Budi", role: "player" });

    expect(firstAll(out)?.type).toBe("INFO");
    expect(firstAll(out)?.message).toContain("Budi");
  });
});

describe("🎬 START_SESSION — Host Only", () => {
  test("Host bisa memulai sesi", () => {
    const state  = createState();
    const host   = createClient("Admin", "host");
    const out    = handleMessage(state, host, { type: "START_SESSION" });

    expect(state.isSessionOpen).toBe(true);
    expect(firstAll(out)?.type).toBe("SESSION_STARTED");
  });

  test("Player tidak bisa memulai sesi", () => {
    const state  = createState();
    const player = createClient("Budi", "player");
    const out    = handleMessage(state, player, { type: "START_SESSION" });

    expect(state.isSessionOpen).toBe(false);
    expect(firstSelf(out)?.type).toBe("ERROR");
    expect(firstSelf(out)?.message).toContain("Host");
  });

  test("START_SESSION reset winner lama", () => {
    const state  = createState();
    state.winner = "OldWinner";
    const host   = createClient("Admin", "host");
    handleMessage(state, host, { type: "START_SESSION" });

    expect(state.winner).toBeNull();
  });
});

describe("🔄 RESET_SESSION — Host Only", () => {
  test("Host bisa reset sesi", () => {
    const state     = createState();
    state.isSessionOpen = true;
    state.winner    = "Budi";
    const host      = createClient("Admin", "host");
    const out       = handleMessage(state, host, { type: "RESET_SESSION" });

    expect(state.isSessionOpen).toBe(false);
    expect(state.winner).toBeNull();
    expect(firstAll(out)?.type).toBe("SESSION_RESET");
  });

  test("Player tidak bisa reset sesi", () => {
    const state  = createState();
    const player = createClient("Budi", "player");
    const out    = handleMessage(state, player, { type: "RESET_SESSION" });

    expect(firstSelf(out)?.type).toBe("ERROR");
  });
});

describe("⚡ BUZZ — Player Only", () => {
  test("Player berhasil buzz saat sesi terbuka", () => {
    const state  = createState();
    state.isSessionOpen = true;
    const player = createClient("Budi", "player");
    const out    = handleMessage(state, player, { type: "BUZZ" });

    expect(state.winner).toBe("Budi");
    expect(state.isSessionOpen).toBe(false);
    expect(firstAll(out)?.type).toBe("WINNER_ANNOUNCED");
    expect(firstAll(out)?.winner).toBe("Budi");
  });

  test("Host tidak bisa buzz", () => {
    const state = createState();
    state.isSessionOpen = true;
    const host  = createClient("Admin", "host");
    const out   = handleMessage(state, host, { type: "BUZZ" });

    expect(state.winner).toBeNull();
    expect(firstSelf(out)?.type).toBe("ERROR");
    expect(firstSelf(out)?.message).toContain("Host tidak bisa buzz");
  });

  test("Buzz gagal jika sesi belum dimulai", () => {
    const state  = createState();
    const player = createClient("Budi", "player");
    const out    = handleMessage(state, player, { type: "BUZZ" });

    expect(firstSelf(out)?.type).toBe("ERROR");
    expect(firstSelf(out)?.message).toContain("belum dimulai");
  });

  test("Buzz kedua gagal setelah ada pemenang", () => {
    const state = createState();
    state.isSessionOpen = true;
    const p1    = createClient("Budi", "player");
    const p2    = createClient("Sari", "player");

    handleMessage(state, p1, { type: "BUZZ" });   // Budi menang
    const out = handleMessage(state, p2, { type: "BUZZ" }); // Sari terlambat

    expect(firstSelf(out)?.type).toBe("ERROR");
    expect(firstSelf(out)?.message).toContain("Terlambat");
    expect(state.winner).toBe("Budi"); // tidak berubah
  });
});

describe("🔃 Full Game Flow", () => {
  test("Sesi lengkap: start → buzz → reset → start lagi", () => {
    const state  = createState();
    const host   = createClient("Admin", "host");
    const player = createClient("Budi", "player");

    // Round 1
    handleMessage(state, host, { type: "START_SESSION" });
    expect(state.isSessionOpen).toBe(true);

    handleMessage(state, player, { type: "BUZZ" });
    expect(state.winner).toBe("Budi");
    expect(state.isSessionOpen).toBe(false);

    // Reset
    handleMessage(state, host, { type: "RESET_SESSION" });
    expect(state.winner).toBeNull();

    // Round 2 — harus bisa jalan
    handleMessage(state, host, { type: "START_SESSION" });
    const out = handleMessage(state, player, { type: "BUZZ" });
    expect(firstAll(out)?.type).toBe("WINNER_ANNOUNCED");
    expect(firstAll(out)?.winner).toBe("Budi");
  });
});