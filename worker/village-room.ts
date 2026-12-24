import { decodePulse, type Seat } from "../shared/insideOut";
import { Server, type Connection, type ConnectionContext, type WSMessage } from "partyserver";
import type {
  BotRole,
  ClientMessage,
  CompoundPartSpec,
  PartTransform,
  PersistentPileItem,
  RoundPart,
  RoundStatus,
  RoundSummary,
  ServerMessage,
  SnapshotMessage,
  Vec3,
} from "../shared/protocol";

interface ConnectionMeta {
  role: BotRole;
  link?: Seat;
  lastMotion?: number;
  lastEvent?: number;
}

type RoundRow = {
  id: string;
  tale: string;
  whisper: string;
  status: string;
  expected_parts: number;
  artifact_key: string | null;
  artifact_url: string | null;
  created_at: number;
};

type PartRow = {
  round_id: string;
  part_id: string;
  label: string;
  glb_key: string;
  glb_url: string;
  size_json: string;
  eaten: number;
  transform_json: string | null;
};

type PileRow = {
  id: string;
  kind: string;
  round_id: string | null;
  part_id: string | null;
  label: string;
  glb_url: string;
  compound_json: string | null;
  position_json: string;
  rotation_json: string;
  scale: number;
  created_at: number;
};

const VALID_ROLES = new Set<BotRole>(["player", "wizard", "parts", "assembler"]);
const MAX_PILE_ROWS = 240;
const PUBLIC_ROOM_WRITES_PER_MIN = 60;

function extractManagedR2Key(glbUrl: string): string | null {
  return glbUrl.startsWith("/artifacts/rooms/") ? glbUrl.slice("/artifacts/".length) : null;
}

interface WorkshopSeedRecipe {
  readonly slug: string;
  readonly tale: string;
  readonly whisper: string;
  readonly artifactUrl: string;
  readonly parts: ReadonlyArray<{
    readonly partId: string;
    readonly label: string;
    readonly glbUrl: string;
    readonly sizeMeters: Vec3;
    readonly position: Vec3;
  }>;
}

const WORKSHOP_SEED_RECIPES: readonly WorkshopSeedRecipe[] = [
  {
    slug: "v8-kettle-scooter",
    tale: "A supercharged V8 rambutan kettle cart with a hydraulic drift handbrake.",
    whisper: "Supercharged V8 Kettle Scooter",
    artifactUrl: "/models/mng_mango_crate_scooter.glb",
    parts: [
      {
        partId: "v8-blower",
        label: "Supercharged V8 Blower",
        glbUrl: "/models/engine_blower_supercharged_v8.glb",
        sizeMeters: [0.68, 0.58, 0.72],
        position: [-1.15, 2.85, -0.85],
      },
      {
        partId: "kettle-boiler",
        label: "Rambutan Kettle Boiler",
        glbUrl: "/models/rmb_rambutan_kettle_grill.glb",
        sizeMeters: [0.62, 0.74, 0.62],
        position: [0.0, 2.85, -1.85],
      },
      {
        partId: "drift-handbrake",
        label: "Hydraulic Drift Handbrake",
        glbUrl: "/models/part_hydraulic_drift_handbrake.glb",
        sizeMeters: [0.36, 0.48, 0.52],
        position: [1.15, 2.85, -0.85],
      },
    ],
  },
  {
    slug: "clockwork-vespa",
    tale: "A clockwork crimson scooter driven by chattering brass teeth and a skull carburetor.",
    whisper: "Clockwork Crimson Vespa",
    artifactUrl: "/models/pom_crimson_vespa_scooter.glb",
    parts: [
      {
        partId: "clockwork-box",
        label: "Clockwork Music Gearbox",
        glbUrl: "/models/pom_clockwork_music_box.glb",
        sizeMeters: [0.48, 0.44, 0.48],
        position: [-1.15, 2.85, -0.9],
      },
      {
        partId: "chatter-cam",
        label: "Chattering Brass Teeth",
        glbUrl: "/models/windup_chattering_teeth.glb",
        sizeMeters: [0.42, 0.38, 0.44],
        position: [0.0, 2.85, -1.9],
      },
      {
        partId: "skull-carb",
        label: "Brass Skull Carburetor",
        glbUrl: "/models/ashtray_skull_brass.glb",
        sizeMeters: [0.44, 0.36, 0.46],
        position: [1.15, 2.85, -0.9],
      },
    ],
  },
  {
    slug: "espresso-hover",
    tale: "An espresso-pressurized crimson hover scooter with a glass beaker condenser and V8 blower.",
    whisper: "Espresso Hover Drift Scooter",
    artifactUrl: "/models/rmb_crimson_hover_scooter.glb",
    parts: [
      {
        partId: "espresso-lever",
        label: "Espresso Pressure Lever",
        glbUrl: "/models/pom_crimson_espresso_lever.glb",
        sizeMeters: [0.48, 0.62, 0.52],
        position: [-1.15, 2.85, -0.85],
      },
      {
        partId: "beaker-condenser",
        label: "Glass Beaker Condenser",
        glbUrl: "/models/bong_beaker_base.glb",
        sizeMeters: [0.38, 0.58, 0.38],
        position: [0.0, 2.85, -1.85],
      },
      {
        partId: "v8-core",
        label: "Supercharged V8 Core",
        glbUrl: "/models/engine_blower_supercharged_v8.glb",
        sizeMeters: [0.68, 0.58, 0.72],
        position: [1.15, 2.85, -0.85],
      },
    ],
  },
];

function findWorkshopRecipe(roundId: string): WorkshopSeedRecipe | undefined {
  for (const r of WORKSHOP_SEED_RECIPES) {
    if (roundId.startsWith(`r-workshop-${r.slug}`)) return r;
  }
  return undefined;
}

function autoLayoutVehicleParts(parts: readonly PartRow[]): PartTransform[] {
  let frontCount = 0;
  let rearCount = 0;
  let topCount = 0;
  let centerCount = 0;

  return parts.map((p) => {
    const tag = `${p.part_id} ${p.label}`.toLowerCase();
    const size = parseJson<Vec3>(p.size_json, [0.5, 0.5, 0.5]);
    const halfY = Math.max(0.12, size[1] * 0.5);

    if (/front|nose|bumper|drill|auger|plow|head/.test(tag)) {
      const z = 0.58 + frontCount * 0.28;
      frontCount++;
      return { partId: p.part_id, position: [0, halfY + 0.14, z], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] };
    }
    if (/rear|back|tail|thruster|exhaust|spoiler|bogie|axle|wheel/.test(tag)) {
      const z = rearCount % 2 === 0 ? -0.52 - rearCount * 0.18 : 0.48;
      rearCount++;
      return { partId: p.part_id, position: [0, halfY + 0.06, z], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] };
    }
    if (/turret|hat|top|roof|whistle|tower|gavel|scale|cannon|seat|cockpit/.test(tag)) {
      const y = 0.58 + topCount * 0.32;
      const z = -0.08 * topCount;
      topCount++;
      return { partId: p.part_id, position: [0, y, z], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] };
    }
    const y = 0.28 + centerCount * 0.3;
    centerCount++;
    return { partId: p.part_id, position: [0, y, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] };
  });
}

function parseRole(raw: string | null): BotRole {
  if (raw && VALID_ROLES.has(raw as BotRole)) {
    return raw as BotRole;
  }
  return "player";
}

function parseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
}

function deterministicDropPos(seed: string, fallbackY = 3.4): Vec3 {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const angle = ((h >>> 0) % 360) * (Math.PI / 180);
  const radius = 0.4 + (((h >>> 8) % 100) / 100) * 1.4;
  return [
    Number((Math.cos(angle) * radius).toFixed(3)),
    fallbackY,
    Number((-1.4 + Math.sin(angle) * radius).toFixed(3)),
  ];
}

function deterministicRot(seed: string): Vec3 {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) | 0;
  }
  return [
    Number((((h & 0xff) / 255) * 0.4 - 0.2).toFixed(3)),
    Number(((((h >>> 8) & 0xff) / 255) * Math.PI * 2).toFixed(3)),
    Number(((((h >>> 16) & 0xff) / 255) * 0.4 - 0.2).toFixed(3)),
  ];
}

export class VillageRoom extends Server<Env> {
  static options = { hibernate: true };

  private schemaReady = false;

  private ensureSchema(): void {
    if (this.schemaReady) return;
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS rounds (
        id TEXT PRIMARY KEY,
        tale TEXT NOT NULL,
        whisper TEXT NOT NULL,
        status TEXT NOT NULL,
        expected_parts INTEGER NOT NULL,
        artifact_key TEXT,
        artifact_url TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS round_parts (
        round_id TEXT NOT NULL,
        part_id TEXT NOT NULL,
        label TEXT NOT NULL,
        glb_key TEXT NOT NULL,
        glb_url TEXT NOT NULL,
        size_json TEXT NOT NULL,
        eaten INTEGER NOT NULL DEFAULT 0,
        eaten_at INTEGER,
        transform_json TEXT,
        PRIMARY KEY (round_id, part_id)
      );

      CREATE TABLE IF NOT EXISTS pile_items (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        round_id TEXT,
        part_id TEXT,
        label TEXT NOT NULL,
        glb_url TEXT NOT NULL,
        compound_json TEXT,
        position_json TEXT NOT NULL,
        rotation_json TEXT NOT NULL,
        scale REAL NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_rounds_created ON rounds (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_pile_created ON pile_items (created_at ASC);
      CREATE TABLE IF NOT EXISTS rate_window (ts INTEGER NOT NULL);
    `);
    this.schemaReady = true;
  }

  private collectRowR2Keys(rows: readonly Pick<PileRow, "glb_url" | "compound_json">[]): string[] {
    const out = new Set<string>();
    for (const r of rows) {
      const k = extractManagedR2Key(r.glb_url);
      if (k) out.add(k);
      if (r.compound_json) {
        for (const cp of parseJson<CompoundPartSpec[]>(r.compound_json, [])) {
          const ck = extractManagedR2Key(cp.glbUrl);
          if (ck) out.add(ck);
        }
      }
    }
    return Array.from(out);
  }

  private sweepUnreferencedR2Keys(candidates: readonly string[]): void {
    if (candidates.length === 0) return;
    const activePile = this.ctx.storage.sql
      .exec<Pick<PileRow, "glb_url" | "compound_json">>("SELECT glb_url, compound_json FROM pile_items")
      .toArray();
    const stillUsed = new Set(this.collectRowR2Keys(activePile));
    const latest = this.getLatestRound();
    if (latest && latest.status !== "coughed") {
      for (const p of this.getRoundParts(latest.id)) {
        const pk = extractManagedR2Key(p.glb_url);
        if (pk) stillUsed.add(pk);
      }
    }
    const doomed = candidates.filter((k) => !stillUsed.has(k));
    if (doomed.length > 0) {
      this.ctx.waitUntil(this.env.ARTIFACTS.delete(doomed));
    }
  }

  private clearLoosePartItems(): void {
    const oldParts = this.ctx.storage.sql
      .exec<Pick<PileRow, "glb_url" | "compound_json">>(
        "SELECT glb_url, compound_json FROM pile_items WHERE kind = 'part'",
      )
      .toArray();
    this.ctx.storage.sql.exec("DELETE FROM pile_items WHERE kind = 'part'");
    this.sweepUnreferencedR2Keys(this.collectRowR2Keys(oldParts));
  }

  onStart(): void {
    this.ensureSchema();
  }

  onConnect(connection: Connection, ctx: ConnectionContext): void {
    this.ensureSchema();
    const url = new URL(ctx.request.url);
    const role = parseRole(url.searchParams.get("role"));

    const link = url.searchParams.get("link");
    if (role === "player" && (link === "driver" || link === "engine")) {
      connection.setState({ role, link });
      return;
    }
    connection.setState({ role });
    if (role === "player") {
      this.ensureInitialWorkshopSeed();
    }
    const snapshot = this.buildSnapshot(role);
    connection.send(JSON.stringify(snapshot));
  }

  onMessage(connection: Connection, message: WSMessage): void {
    this.ensureSchema();
    if (typeof message !== "string") {
      this.sendError(connection, "Binary WebSocket messages are not supported.");
      return;
    }

    const peer = connection.state as ConnectionMeta | null;
    if (peer?.link) {
      const pulse = decodePulse(peer.link, message);
      if (!pulse) return;
      const key = pulse.type === "motion" ? "lastMotion" : "lastEvent";
      const now = Date.now();
      if (now - (peer[key] ?? 0) < (key === "lastMotion" ? 65 : 650)) return;
      connection.setState({ ...peer, [key]: now });
      const packet = JSON.stringify(pulse);
      for (const other of this.getConnections<ConnectionMeta>()) {
        if (other.state?.link && other.state.link !== peer.link) other.send(packet);
      }
      return;
    }

    let parsed: ClientMessage;
    try {
      parsed = JSON.parse(message) as ClientMessage;
    } catch {
      this.sendError(connection, "Invalid JSON payload.");
      return;
    }

    const role = peer?.role ?? "player";
    const result = this.handleEvent(role, parsed);
    if (!result.ok) {
      this.sendError(connection, result.error);
    }
  }

  async onRequest(request: Request): Promise<Response> {
    this.ensureSchema();
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname.endsWith("/state")) {
      const role = parseRole(url.searchParams.get("role"));
      if (role === "player") {
        this.ensureInitialWorkshopSeed();
      }
      return Response.json(this.buildSnapshot(role));
    }

    if (request.method === "POST" && url.pathname.endsWith("/rate-check")) {
      const now = Date.now();
      this.ctx.storage.sql.exec("DELETE FROM rate_window WHERE ts < ?", now - 60_000);
      const row = this.ctx.storage.sql
        .exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM rate_window")
        .one();
      if (row.cnt >= PUBLIC_ROOM_WRITES_PER_MIN) {
        return Response.json(
          { error: `Room compile/seed limit (${PUBLIC_ROOM_WRITES_PER_MIN}/min) reached. Wait a moment.` },
          { status: 429 },
        );
      }
      this.ctx.storage.sql.exec("INSERT INTO rate_window (ts) VALUES (?)", now);
      return Response.json({ ok: true });
    }

    if (request.method === "POST" && url.pathname.endsWith("/seed")) {
      if (url.searchParams.get("reset") === "1") {
        const allPile = this.ctx.storage.sql
          .exec<Pick<PileRow, "glb_url" | "compound_json">>("SELECT glb_url, compound_json FROM pile_items")
          .toArray();
        const allParts = this.ctx.storage.sql
          .exec<{ glb_url: string }>("SELECT glb_url FROM round_parts")
          .toArray();
        const keys = new Set(this.collectRowR2Keys(allPile));
        for (const p of allParts) {
          const k = extractManagedR2Key(p.glb_url);
          if (k) keys.add(k);
        }
        this.ctx.storage.sql.exec("DELETE FROM pile_items; DELETE FROM round_parts; DELETE FROM rounds;");
        if (keys.size > 0) this.ctx.waitUntil(this.env.ARTIFACTS.delete(Array.from(keys)));
      }
      const seeded = this.seedWorkshopRound(true);
      return Response.json({ ok: true, round: seeded }, { status: 200 });
    }

    if (request.method === "POST" && url.pathname.endsWith("/event")) {
      let body: { role?: BotRole; event?: ClientMessage } | ClientMessage;
      try {
        body = (await request.json()) as { role?: BotRole; event?: ClientMessage } | ClientMessage;
      } catch {
        return Response.json({ error: "Invalid JSON body." }, { status: 400 });
      }

      const event = "event" in body && body.event ? body.event : (body as ClientMessage);
      const explicitRole = "role" in body && body.role ? parseRole(body.role) : this.inferRoleForEvent(event);
      const result = this.handleEvent(explicitRole, event);

      if (!result.ok) {
        return Response.json({ error: result.error }, { status: result.status });
      }
      return Response.json(result.data, { status: 200 });
    }

    return Response.json({ error: "Not found" }, { status: 404 });
  }

  private inferRoleForEvent(event: ClientMessage): BotRole {
    switch (event.type) {
      case "wizard_tale":
        return "wizard";
      case "part_yeeted":
      case "parts_done":
      case "slop_yeeted":
        return "parts";
      case "assembly_ready":
        return "assembler";
      case "goblin_eat":
      default:
        return "player";
    }
  }

  private sendError(connection: Connection, message: string): void {
    const err: ServerMessage = { type: "error", message };
    connection.send(JSON.stringify(err));
  }

  private broadcastToRoles(
    buildMsg: (role: BotRole) => ServerMessage | null
  ): void {
    for (const conn of this.getConnections<ConnectionMeta>()) {
      if (conn.state?.link) continue;
      const role = conn.state?.role ?? "player";
      const msg = buildMsg(role);
      if (msg) {
        conn.send(JSON.stringify(msg));
      }
    }
  }

  private toRoundSummary(row: RoundRow, redactTale = false): RoundSummary {
    return {
      id: row.id,
      tale: redactTale ? "" : row.tale,
      whisper: row.whisper,
      status: row.status as RoundStatus,
      expectedParts: row.expected_parts,
      artifactKey: row.artifact_key,
      artifactUrl: row.artifact_url,
      createdAt: row.created_at,
    };
  }

  private toRoundPart(row: PartRow): RoundPart {
    return {
      roundId: row.round_id,
      partId: row.part_id,
      label: row.label,
      glbKey: row.glb_key,
      glbUrl: row.glb_url,
      sizeMeters: parseJson<Vec3>(row.size_json, [0.4, 0.4, 0.4]),
      eaten: row.eaten === 1,
      transform: row.transform_json
        ? parseJson<PartTransform | undefined>(row.transform_json, undefined)
        : undefined,
    };
  }

  private toPileItem(row: PileRow): PersistentPileItem {
    return {
      id: row.id,
      kind: row.kind as PersistentPileItem["kind"],
      roundId: row.round_id ?? undefined,
      partId: row.part_id ?? undefined,
      label: row.label,
      glbUrl: row.glb_url,
      compoundParts: row.compound_json
        ? parseJson<CompoundPartSpec[] | undefined>(row.compound_json, undefined)
        : undefined,
      position: parseJson<Vec3>(row.position_json, [0, 3, 2.5]),
      rotation: parseJson<Vec3>(row.rotation_json, [0, 0, 0]),
      scale: row.scale,
      createdAt: row.created_at,
    };
  }

  private getLatestRound(): RoundRow | null {
    const rows = this.ctx.storage.sql
      .exec<RoundRow>("SELECT * FROM rounds ORDER BY created_at DESC LIMIT 1")
      .toArray();
    return rows[0] ?? null;
  }

  private getRound(roundId: string): RoundRow | null {
    const rows = this.ctx.storage.sql
      .exec<RoundRow>("SELECT * FROM rounds WHERE id = ?", roundId)
      .toArray();
    return rows[0] ?? null;
  }

  private getRoundParts(roundId: string): PartRow[] {
    return this.ctx.storage.sql
      .exec<PartRow>("SELECT * FROM round_parts WHERE round_id = ? ORDER BY rowid ASC", roundId)
      .toArray();
  }

  private ensureInitialWorkshopSeed(): void {
    const countRow = this.ctx.storage.sql
      .exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM rounds")
      .one();
    if (countRow.cnt === 0) {
      this.seedWorkshopRound(false);
    }
  }

  private seedWorkshopRound(broadcast: boolean): RoundSummary {
    const countRow = this.ctx.storage.sql
      .exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM rounds")
      .one();
    const recipe = WORKSHOP_SEED_RECIPES[countRow.cnt % WORKSHOP_SEED_RECIPES.length]!;
    const roundId = `r-workshop-${recipe.slug}-${countRow.cnt + 1}`;
    const createdAt = Date.now();

    this.ctx.storage.sql.exec(
      `INSERT INTO rounds (id, tale, whisper, status, expected_parts, artifact_key, artifact_url, created_at)
       VALUES (?, ?, ?, 'eating', ?, NULL, NULL, ?)`,
      roundId,
      recipe.tale,
      recipe.whisper,
      recipe.parts.length,
      createdAt
    );
    this.clearLoosePartItems();

    const summary: RoundSummary = {
      id: roundId,
      tale: recipe.tale,
      whisper: recipe.whisper,
      status: "eating",
      expectedParts: recipe.parts.length,
      artifactKey: null,
      artifactUrl: null,
      createdAt,
    };

    if (broadcast) {
      const redacted: RoundSummary = { ...summary, tale: "" };
      this.broadcastToRoles((r) => ({
        type: "round_started",
        round: r === "assembler" ? redacted : summary,
      }));
    }

    for (const p of recipe.parts) {
      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO round_parts
         (round_id, part_id, label, glb_key, glb_url, size_json, eaten, eaten_at, transform_json)
         VALUES (?, ?, ?, ?, ?, ?, 0, NULL, NULL)`,
        roundId,
        p.partId,
        p.label,
        p.glbUrl,
        p.glbUrl,
        JSON.stringify(p.sizeMeters)
      );

      const pileId = `part:${roundId}:${p.partId}`;
      const rotation = deterministicRot(pileId);
      this.ctx.storage.sql.exec(
        `INSERT OR REPLACE INTO pile_items
         (id, kind, round_id, part_id, label, glb_url, compound_json, position_json, rotation_json, scale, created_at)
         VALUES (?, 'part', ?, ?, ?, ?, NULL, ?, ?, 1.0, ?)`,
        pileId,
        roundId,
        p.partId,
        p.label,
        p.glbUrl,
        JSON.stringify(p.position),
        JSON.stringify(rotation),
        createdAt
      );

      if (broadcast) {
        const part: RoundPart = {
          roundId,
          partId: p.partId,
          label: p.label,
          glbKey: p.glbUrl,
          glbUrl: p.glbUrl,
          sizeMeters: p.sizeMeters,
          eaten: false,
        };
        const pileItem: PersistentPileItem = {
          id: pileId,
          kind: "part",
          roundId,
          partId: p.partId,
          label: p.label,
          glbUrl: p.glbUrl,
          position: p.position,
          rotation,
          scale: 1.0,
          createdAt,
        };
        this.broadcastToRoles(() => ({
          type: "part_dropped",
          part,
          pileItem,
        }));
      }
    }

    return summary;
  }

  private hasConnectedAssembler(): boolean {
    for (const conn of this.getConnections<ConnectionMeta>()) {
      if (conn.state?.role === "assembler") return true;
    }
    return false;
  }

  private maybeTriggerAssemble(roundId: string): boolean {
    const round = this.getRound(roundId);
    if (!round || round.status !== "eating") return false;
    const allParts = this.getRoundParts(round.id);
    if (allParts.length === 0 || allParts.length < round.expected_parts) return false;
    const eatenCount = allParts.filter((p) => p.eaten === 1).length;
    if (eatenCount < allParts.length) return false;

    this.ctx.storage.sql.exec("UPDATE rounds SET status = 'assembling' WHERE id = ?", round.id);
    const assembleParts = allParts.map((p) => ({
      partId: p.part_id,
      label: p.label,
      glbUrl: p.glb_url,
      sizeMeters: parseJson<Vec3>(p.size_json, [0.4, 0.4, 0.4]),
    }));
    this.broadcastToRoles(() => ({
      type: "assemble_request",
      roundId: round.id,
      whisper: round.whisper,
      parts: assembleParts,
    }));

    // Built-in Scrap Blacksmith auto-assembly whenever no external assembler WS is attached
    if (!this.hasConnectedAssembler()) {
      const seededRecipe = findWorkshopRecipe(round.id);
      const transforms = autoLayoutVehicleParts(allParts);
      this.handleEvent("assembler", {
        type: "assembly_ready",
        roundId: round.id,
        transforms,
        artifactUrl: seededRecipe?.artifactUrl,
      });
    }

    return true;
  }

  private pruneOldPileIfNeeded(): void {
    const countRow = this.ctx.storage.sql
      .exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM pile_items")
      .one();
    if (countRow.cnt <= MAX_PILE_ROWS) return;
    const excess = countRow.cnt - MAX_PILE_ROWS;
    const doomedRows = this.ctx.storage.sql
      .exec<Pick<PileRow, "id" | "glb_url" | "compound_json">>(
        `SELECT id, glb_url, compound_json FROM pile_items
         WHERE kind != 'part'
         ORDER BY created_at ASC
         LIMIT ?`,
        excess,
      )
      .toArray();
    if (doomedRows.length === 0) return;
    for (const r of doomedRows) {
      this.ctx.storage.sql.exec("DELETE FROM pile_items WHERE id = ?", r.id);
    }
    this.sweepUnreferencedR2Keys(this.collectRowR2Keys(doomedRows));
  }

  private buildSnapshot(role: BotRole): SnapshotMessage {
    const redactTale = role === "assembler";
    const latest = this.getLatestRound();
    const activeRound =
      latest && latest.status !== "coughed"
        ? this.toRoundSummary(latest, redactTale)
        : null;

    const parts = activeRound
      ? this.getRoundParts(activeRound.id).map((r) => this.toRoundPart(r))
      : [];

    const pileRows = this.ctx.storage.sql
      .exec<PileRow>("SELECT * FROM pile_items ORDER BY created_at ASC")
      .toArray();

    const museumRows = this.ctx.storage.sql
      .exec<RoundRow>(
        "SELECT * FROM rounds WHERE status = 'coughed' ORDER BY created_at DESC LIMIT 25"
      )
      .toArray();

    return {
      type: "snapshot",
      roomId: this.name,
      activeRound,
      parts,
      pile: pileRows.map((r) => this.toPileItem(r)),
      museum: museumRows.map((r) => this.toRoundSummary(r, redactTale)),
    };
  }

  private handleEvent(
    role: BotRole,
    msg: ClientMessage
  ): { ok: true; data: unknown } | { ok: false; status: number; error: string } {
    switch (msg.type) {
      case "wizard_tale": {
        if (role !== "wizard") {
          return { ok: false, status: 403, error: "Only wizard role may start a round." };
        }
        const roundId = sanitizeId(msg.roundId || `r-${Date.now()}`);
        if (!roundId) {
          return { ok: false, status: 400, error: "Invalid roundId." };
        }
        if (this.getRound(roundId)) {
          return { ok: false, status: 409, error: `Round ${roundId} already exists.` };
        }
        const tale = String(msg.tale || "").trim();
        const whisper = String(msg.whisper || "").trim();
        const expectedParts = Math.max(1, Math.min(16, Math.round(msg.expectedParts || 3)));
        if (!tale || !whisper) {
          return { ok: false, status: 400, error: "tale and whisper are required." };
        }
        const createdAt = Date.now();

        this.ctx.storage.sql.exec(
          `INSERT INTO rounds (id, tale, whisper, status, expected_parts, artifact_key, artifact_url, created_at)
           VALUES (?, ?, ?, 'making_parts', ?, NULL, NULL, ?)`,
          roundId,
          tale,
          whisper,
          expectedParts,
          createdAt
        );
        // Clear leftover uneaten loose round-parts from prior unfinished rounds
        // only after the new round row is persisted, and sweep their R2 objects.
        this.clearLoosePartItems();

        const fullSummary: RoundSummary = {
          id: roundId,
          tale,
          whisper,
          status: "making_parts",
          expectedParts,
          artifactKey: null,
          artifactUrl: null,
          createdAt,
        };
        const redactedSummary: RoundSummary = { ...fullSummary, tale: "" };

        this.broadcastToRoles((r) => ({
          type: "round_started",
          round: r === "assembler" ? redactedSummary : fullSummary,
        }));

        return { ok: true, data: { round: fullSummary } };
      }

      case "part_yeeted": {
        if (role !== "parts") {
          return { ok: false, status: 403, error: "Only parts role may yeet round parts." };
        }
        const round = this.getRound(msg.roundId);
        if (!round) {
          return { ok: false, status: 404, error: `Unknown round: ${msg.roundId}` };
        }
        if (round.status === "assembling" || round.status === "coughed") {
          return { ok: false, status: 409, error: `Round ${round.id} is already ${round.status}.` };
        }
        const latest = this.getLatestRound();
        if (latest && latest.id !== round.id) {
          return { ok: false, status: 409, error: `Round ${round.id} was superseded by ${latest.id}.` };
        }

        const partId = sanitizeId(msg.partId);
        if (!partId) {
          return { ok: false, status: 400, error: "Invalid partId." };
        }
        const label = String(msg.label || partId).slice(0, 64);
        const sizeMeters: Vec3 = msg.sizeMeters ?? [0.45, 0.45, 0.45];
        const sizeJson = JSON.stringify(sizeMeters);

        this.ctx.storage.sql.exec(
          `INSERT OR REPLACE INTO round_parts
           (round_id, part_id, label, glb_key, glb_url, size_json, eaten, eaten_at, transform_json)
           VALUES (?, ?, ?, ?, ?, ?, 0, NULL, NULL)`,
          round.id,
          partId,
          label,
          msg.glbKey,
          msg.glbUrl,
          sizeJson
        );

        const pileId = `part:${round.id}:${partId}`;
        const position = msg.position ?? deterministicDropPos(pileId, 3.6);
        const rotation = deterministicRot(pileId);
        const createdAt = Date.now();

        this.ctx.storage.sql.exec(
          `INSERT OR REPLACE INTO pile_items
           (id, kind, round_id, part_id, label, glb_url, compound_json, position_json, rotation_json, scale, created_at)
           VALUES (?, 'part', ?, ?, ?, ?, NULL, ?, ?, 1.0, ?)`,
          pileId,
          round.id,
          partId,
          label,
          msg.glbUrl,
          JSON.stringify(position),
          JSON.stringify(rotation),
          createdAt
        );
        this.pruneOldPileIfNeeded();

        const part: RoundPart = {
          roundId: round.id,
          partId,
          label,
          glbKey: msg.glbKey,
          glbUrl: msg.glbUrl,
          sizeMeters,
          eaten: false,
        };
        const pileItem: PersistentPileItem = {
          id: pileId,
          kind: "part",
          roundId: round.id,
          partId,
          label,
          glbUrl: msg.glbUrl,
          position,
          rotation,
          scale: 1.0,
          createdAt,
        };

        this.broadcastToRoles(() => ({
          type: "part_dropped",
          part,
          pileItem,
        }));

        const parts = this.getRoundParts(round.id);
        if (round.status === "making_parts" && parts.length >= round.expected_parts) {
          this.ctx.storage.sql.exec("UPDATE rounds SET status = 'eating' WHERE id = ?", round.id);
          this.maybeTriggerAssemble(round.id);
        }

        return { ok: true, data: { part, pileItem } };
      }

      case "parts_done": {
        if (role !== "parts") {
          return { ok: false, status: 403, error: "Only parts role may mark parts_done." };
        }
        const round = this.getRound(msg.roundId);
        if (!round) {
          return { ok: false, status: 404, error: `Unknown round: ${msg.roundId}` };
        }
        const parts = this.getRoundParts(round.id);
        if (parts.length === 0) {
          return { ok: false, status: 400, error: "Cannot finish parts with zero parts." };
        }
        if (round.status === "making_parts") {
          this.ctx.storage.sql.exec(
            "UPDATE rounds SET status = 'eating', expected_parts = ? WHERE id = ?",
            parts.length,
            round.id
          );
          this.maybeTriggerAssemble(round.id);
        }
        const updated = this.getRound(round.id);
        return {
          ok: true,
          data: {
            roundId: round.id,
            status: updated?.status ?? "eating",
            count: parts.length,
          },
        };
      }

      case "slop_yeeted": {
        if (role === "player") {
          return { ok: false, status: 403, error: "Bot authentication required to yeet slop." };
        }
        const id = sanitizeId(msg.id || `slop-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`);
        if (!id) {
          return { ok: false, status: 400, error: "Invalid slop id." };
        }
        const existingSlop = this.ctx.storage.sql
          .exec<{ id: string }>("SELECT id FROM pile_items WHERE id = ?", id)
          .toArray();
        if (existingSlop.length > 0) {
          return { ok: false, status: 409, error: `Pile item ${id} already exists.` };
        }
        const label = String(msg.label || "slop").slice(0, 64);
        const position = msg.position ?? deterministicDropPos(id, 4.4);
        const rotation = deterministicRot(id);
        const scale = Math.max(0.35, Math.min(2.5, msg.scale ?? 1.0));
        const createdAt = Date.now();

        this.ctx.storage.sql.exec(
          `INSERT INTO pile_items
           (id, kind, round_id, part_id, label, glb_url, compound_json, position_json, rotation_json, scale, created_at)
           VALUES (?, 'slop', NULL, NULL, ?, ?, NULL, ?, ?, ?, ?)`,
          id,
          label,
          msg.glbUrl,
          JSON.stringify(position),
          JSON.stringify(rotation),
          scale,
          createdAt
        );
        this.pruneOldPileIfNeeded();

        const pileItem: PersistentPileItem = {
          id,
          kind: "slop",
          label,
          glbUrl: msg.glbUrl,
          position,
          rotation,
          scale,
          createdAt,
        };

        this.broadcastToRoles(() => ({
          type: "slop_dropped",
          pileItem,
        }));

        return { ok: true, data: { pileItem } };
      }

      case "goblin_eat": {
        const round = this.getRound(msg.roundId);
        if (!round) {
          return { ok: false, status: 404, error: `Unknown round: ${msg.roundId}` };
        }
        if (round.status === "assembling" || round.status === "coughed") {
          return { ok: false, status: 409, error: `Round ${round.id} already finished eating.` };
        }

        const partRows = this.ctx.storage.sql
          .exec<PartRow>(
            "SELECT * FROM round_parts WHERE round_id = ? AND part_id = ?",
            round.id,
            msg.partId
          )
          .toArray();
        const target = partRows[0];
        if (!target) {
          return {
            ok: false,
            status: 400,
            error: `Part ${msg.partId} does not belong to round ${round.id}.`,
          };
        }

        if (target.eaten === 0) {
          this.ctx.storage.sql.exec(
            "UPDATE round_parts SET eaten = 1, eaten_at = ? WHERE round_id = ? AND part_id = ?",
            Date.now(),
            round.id,
            target.part_id
          );
          this.ctx.storage.sql.exec(
            "DELETE FROM pile_items WHERE id = ?",
            `part:${round.id}:${target.part_id}`
          );
        }

        const allParts = this.getRoundParts(round.id);
        const eatenCount = allParts.filter((p) => p.eaten === 1).length;
        const totalCount =
          round.status === "making_parts"
            ? Math.max(allParts.length, round.expected_parts)
            : allParts.length;

        this.broadcastToRoles(() => ({
          type: "part_eaten",
          roundId: round.id,
          partId: target.part_id,
          eatenCount,
          totalCount,
        }));

        this.maybeTriggerAssemble(round.id);

        return { ok: true, data: { roundId: round.id, partId: target.part_id, eatenCount, totalCount } };
      }

      case "assembly_ready": {
        if (role !== "assembler") {
          return { ok: false, status: 403, error: "Only assembler role may submit assembly." };
        }
        const round = this.getRound(msg.roundId);
        if (!round) {
          return { ok: false, status: 404, error: `Unknown round: ${msg.roundId}` };
        }
        if (round.status !== "assembling") {
          return {
            ok: false,
            status: 409,
            error: `Round ${round.id} is in status '${round.status}' (expected 'assembling').`,
          };
        }
        const allParts = this.getRoundParts(round.id);
        const uneaten = allParts.filter((p) => p.eaten === 0);
        if (uneaten.length > 0 || allParts.length === 0) {
          return {
            ok: false,
            status: 409,
            error: "Potato Goblin must eat every piece from this round before coughing.",
          };
        }
        if (!Array.isArray(msg.transforms)) {
          return { ok: false, status: 400, error: "transforms must be an array." };
        }

        const isFiniteVec = (v: unknown, len: number): boolean =>
          Array.isArray(v) && v.length === len && v.every((n) => typeof n === "number" && Number.isFinite(n));

        const partById = new Map(allParts.map((p) => [p.part_id, p]));
        const seenPartIds = new Set<string>();
        const validTransforms: PartTransform[] = [];
        for (const t of msg.transforms) {
          if (!t || !partById.has(t.partId)) {
            return {
              ok: false,
              status: 400,
              error: `Assembler referenced unknown partId ${t?.partId} for round ${round.id}.`,
            };
          }
          if (seenPartIds.has(t.partId)) {
            return {
              ok: false,
              status: 400,
              error: `Duplicate transform for partId ${t.partId} in round ${round.id}.`,
            };
          }
          if (!isFiniteVec(t.position, 3) || !isFiniteVec(t.quaternion, 4) || !isFiniteVec(t.scale, 3)) {
            return {
              ok: false,
              status: 400,
              error: `Invalid transform vectors for partId ${t.partId}.`,
            };
          }
          seenPartIds.add(t.partId);
          validTransforms.push(t);
        }

        if (validTransforms.length !== allParts.length) {
          return {
            ok: false,
            status: 400,
            error: `Assembler must place all ${allParts.length} eaten parts (got ${validTransforms.length}).`,
          };
        }

        for (const t of validTransforms) {
          this.ctx.storage.sql.exec(
            "UPDATE round_parts SET transform_json = ? WHERE round_id = ? AND part_id = ?",
            JSON.stringify(t),
            round.id,
            t.partId
          );
        }

        const compoundParts: CompoundPartSpec[] = validTransforms.map((t) => {
          const p = partById.get(t.partId)!;
          return {
            partId: p.part_id,
            label: p.label,
            glbUrl: p.glb_url,
            transform: t,
          };
        });

        const artifactUrl = msg.artifactUrl ?? compoundParts[0]!.glbUrl;
        const artifactKey = msg.artifactKey ?? null;
        const createdAt = Date.now();
        const pileId = `artifact:${round.id}`;
        const position = deterministicDropPos(pileId, 2.45);
        const rotation: Vec3 = [0, 0, 0];

        this.ctx.storage.sql.exec(
          `UPDATE rounds
           SET status = 'coughed', artifact_key = ?, artifact_url = ?
           WHERE id = ?`,
          artifactKey,
          msg.artifactUrl ?? null,
          round.id
        );

        this.ctx.storage.sql.exec(
          `INSERT OR REPLACE INTO pile_items
           (id, kind, round_id, part_id, label, glb_url, compound_json, position_json, rotation_json, scale, created_at)
           VALUES (?, 'artifact', ?, NULL, ?, ?, ?, ?, ?, 1.0, ?)`,
          pileId,
          round.id,
          round.whisper,
          artifactUrl,
          msg.artifactUrl ? null : JSON.stringify(compoundParts),
          JSON.stringify(position),
          JSON.stringify(rotation),
          createdAt
        );
        this.pruneOldPileIfNeeded();

        const roundSummary: RoundSummary = {
          id: round.id,
          tale: round.tale,
          whisper: round.whisper,
          status: "coughed",
          expectedParts: round.expected_parts,
          artifactKey,
          artifactUrl: msg.artifactUrl ?? null,
          createdAt: round.created_at,
        };
        const redactedSummary: RoundSummary = { ...roundSummary, tale: "" };

        const pileItem: PersistentPileItem = {
          id: pileId,
          kind: "artifact",
          roundId: round.id,
          label: round.whisper,
          glbUrl: artifactUrl,
          compoundParts: msg.artifactUrl ? undefined : compoundParts,
          position,
          rotation,
          scale: 1.0,
          createdAt,
        };

        this.broadcastToRoles((r) => ({
          type: "goblin_cough",
          round: r === "assembler" ? redactedSummary : roundSummary,
          transforms: validTransforms,
          pileItem,
        }));

        return { ok: true, data: { round: roundSummary, pileItem } };
      }
    }
  }
}
