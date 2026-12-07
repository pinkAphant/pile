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
import { getBotSecret } from "./env";

interface ConnectionMeta {
  role: BotRole;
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

function deterministicDropPos(seed: string, fallbackY = 3.2): Vec3 {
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
    Number((2.4 + Math.sin(angle) * radius).toFixed(3)),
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
    `);
    this.schemaReady = true;
  }

  onStart(): void {
    this.ensureSchema();
  }

  private verifyBotAuth(request: Request, role: BotRole): boolean {
    if (role === "player") return true;
    const secret = getBotSecret(this.env);
    if (!secret) return true;
    const url = new URL(request.url);
    const headerSecret = request.headers.get("X-Bot-Secret");
    const querySecret = url.searchParams.get("token");
    return headerSecret === secret || querySecret === secret;
  }

  onConnect(connection: Connection, ctx: ConnectionContext): void {
    this.ensureSchema();
    const url = new URL(ctx.request.url);
    const role = parseRole(url.searchParams.get("role"));

    if (!this.verifyBotAuth(ctx.request, role)) {
      connection.close(1008, "Unauthorized bot role");
      return;
    }

    connection.setState({ role });
    const snapshot = this.buildSnapshot(role);
    connection.send(JSON.stringify(snapshot));
  }

  onMessage(connection: Connection, message: WSMessage): void {
    this.ensureSchema();
    if (typeof message !== "string") {
      this.sendError(connection, "Binary WebSocket messages are not supported.");
      return;
    }

    let parsed: ClientMessage;
    try {
      parsed = JSON.parse(message) as ClientMessage;
    } catch {
      this.sendError(connection, "Invalid JSON payload.");
      return;
    }

    const meta = connection.state as ConnectionMeta | null;
    const role = meta?.role ?? "player";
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
      return Response.json(this.buildSnapshot(role));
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

  private pruneOldPileIfNeeded(): void {
    const countRow = this.ctx.storage.sql
      .exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM pile_items")
      .one();
    if (countRow.cnt <= MAX_PILE_ROWS) return;
    const excess = countRow.cnt - MAX_PILE_ROWS;
    this.ctx.storage.sql.exec(
      `DELETE FROM pile_items
       WHERE id IN (
         SELECT id FROM pile_items
         WHERE kind != 'part'
         ORDER BY created_at ASC
         LIMIT ?
       )`,
      excess
    );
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
        const tale = String(msg.tale || "").trim();
        const whisper = String(msg.whisper || "").trim();
        const expectedParts = Math.max(1, Math.min(16, Math.round(msg.expectedParts || 3)));
        if (!tale || !whisper) {
          return { ok: false, status: 400, error: "tale and whisper are required." };
        }
        const createdAt = Date.now();

        // Clear any leftover uneaten loose round-parts from prior unfinished rounds
        // while leaving permanent slop and coughed artifacts untouched in the pile.
        this.ctx.storage.sql.exec("DELETE FROM pile_items WHERE kind = 'part'");

        this.ctx.storage.sql.exec(
          `INSERT INTO rounds (id, tale, whisper, status, expected_parts, artifact_key, artifact_url, created_at)
           VALUES (?, ?, ?, 'making_parts', ?, NULL, NULL, ?)`,
          roundId,
          tale,
          whisper,
          expectedParts,
          createdAt
        );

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

        const partId = sanitizeId(msg.partId);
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
        }
        return { ok: true, data: { roundId: round.id, status: "eating", count: parts.length } };
      }

      case "slop_yeeted": {
        if (role === "player") {
          return { ok: false, status: 403, error: "Bot authentication required to yeet slop." };
        }
        const id = sanitizeId(msg.id || `slop-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`);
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
        const totalCount = allParts.length;

        this.broadcastToRoles(() => ({
          type: "part_eaten",
          roundId: round.id,
          partId: target.part_id,
          eatenCount,
          totalCount,
        }));

        if (totalCount > 0 && eatenCount === totalCount) {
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
        }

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
        const allParts = this.getRoundParts(round.id);
        const uneaten = allParts.filter((p) => p.eaten === 0);
        if (uneaten.length > 0 || allParts.length === 0) {
          return {
            ok: false,
            status: 409,
            error: "Potato Goblin must eat every piece from this round before coughing.",
          };
        }

        const partById = new Map(allParts.map((p) => [p.part_id, p]));
        const validTransforms: PartTransform[] = [];
        for (const t of msg.transforms) {
          if (!partById.has(t.partId)) {
            return {
              ok: false,
              status: 400,
              error: `Assembler referenced unknown partId ${t.partId} for round ${round.id}.`,
            };
          }
          validTransforms.push(t);
          this.ctx.storage.sql.exec(
            "UPDATE round_parts SET transform_json = ? WHERE round_id = ? AND part_id = ?",
            JSON.stringify(t),
            round.id,
            t.partId
          );
        }

        if (validTransforms.length !== allParts.length) {
          return {
            ok: false,
            status: 400,
            error: `Assembler must place all ${allParts.length} eaten parts (got ${validTransforms.length}).`,
          };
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
        const position = deterministicDropPos(pileId, 1.8);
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
