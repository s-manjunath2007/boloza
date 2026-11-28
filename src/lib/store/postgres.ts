import { Pool } from "pg";
import type { Complaint, ComplaintStatus } from "@/lib/schema/complaint";
import type { ComplaintEvent, ComplaintRecord, EvidenceMeta, Store } from "./types";
import { pgConfig } from "./pgconfig";

type Row = { data: Complaint; status: ComplaintStatus; created_at: Date; updated_at: Date };
const toRecord = (r: Row): ComplaintRecord => ({
  complaint: r.data,
  status: r.status,
  created_at: r.created_at.toISOString(),
  updated_at: r.updated_at.toISOString(),
});

/**
 * PostgreSQL store (works with the bundled docker-compose Postgres or a Supabase connection string).
 * All queries are parameterised and scoped by owner_id. Schema: db/migrations.
 */
export class PostgresStore implements Store {
  readonly kind = "postgres" as const;
  private pool: Pool;

  constructor(connectionString: string) {
    this.pool = new Pool(pgConfig(connectionString));
  }

  async saveComplaint(owner: string, c: Complaint, status: ComplaintStatus) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query<Row>(
        `INSERT INTO complaints (id, owner_id, status, category, urgency, data)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, category = EXCLUDED.category,
           urgency = EXCLUDED.urgency, data = EXCLUDED.data, updated_at = now()
           WHERE complaints.owner_id = EXCLUDED.owner_id
         RETURNING data, status, created_at, updated_at`,
        [c.complaint_id, owner, status, c.category, c.urgency.level, c],
      );
      if (!rows[0]) throw new Error("conflict");
      await client.query(`UPDATE complaint_evidence SET complaint_id = $1 WHERE owner_id = $2 AND id = ANY($3::uuid[])`, [
        c.complaint_id,
        owner,
        c.evidence_references,
      ]);
      await client.query(`INSERT INTO complaint_events (complaint_id, owner_id, type) VALUES ($1, $2, 'saved')`, [c.complaint_id, owner]);
      await client.query("COMMIT");
      return toRecord(rows[0]);
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async updateComplaint(owner: string, id: string, c: Complaint, status: ComplaintStatus, type: ComplaintEvent["type"], detail?: Record<string, unknown>) {
    const { rows } = await this.pool.query<Row>(
      `WITH upd AS (
         UPDATE complaints SET data = $3, status = $4, category = $5, urgency = $6, updated_at = now()
         WHERE id = $1 AND owner_id = $2 RETURNING data, status, created_at, updated_at
       ), ev AS (
         INSERT INTO complaint_events (complaint_id, owner_id, type, detail)
         SELECT $1, $2, $7, $8 FROM upd
       )
       SELECT * FROM upd`,
      [id, owner, c, status, c.category, c.urgency.level, type, detail ?? null],
    );
    return rows[0] ? toRecord(rows[0]) : null;
  }

  async getComplaint(owner: string, id: string) {
    const { rows } = await this.pool.query<Row>(
      `SELECT data, status, created_at, updated_at FROM complaints WHERE id = $1 AND owner_id = $2`,
      [id, owner],
    );
    return rows[0] ? toRecord(rows[0]) : null;
  }

  async listComplaints(owner: string, limit = 100) {
    const { rows } = await this.pool.query<Row>(
      `SELECT data, status, created_at, updated_at FROM complaints WHERE owner_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [owner, limit],
    );
    return rows.map(toRecord);
  }

  async deleteComplaint(owner: string, id: string) {
    const res = await this.pool.query(`DELETE FROM complaints WHERE id = $1 AND owner_id = $2`, [id, owner]);
    return (res.rowCount ?? 0) > 0;
  }

  async listEvents(owner: string, id: string) {
    const { rows } = await this.pool.query<{ id: string; complaint_id: string; type: ComplaintEvent["type"]; detail: Record<string, unknown> | null; created_at: Date }>(
      `SELECT id::text, complaint_id::text, type, detail, created_at FROM complaint_events
       WHERE complaint_id = $1 AND owner_id = $2 ORDER BY created_at ASC`,
      [id, owner],
    );
    return rows.map((r) => ({ ...r, created_at: r.created_at.toISOString() }));
  }

  async putEvidence(meta: EvidenceMeta, bytes: Buffer) {
    await this.pool.query(
      `INSERT INTO complaint_evidence (id, owner_id, mime, size, width, height, sha256, bytes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [meta.id, meta.owner_id, meta.mime, meta.size, meta.width, meta.height, meta.sha256, bytes],
    );
  }

  async getEvidence(owner: string, id: string) {
    const { rows } = await this.pool.query<{ id: string; owner_id: string; mime: EvidenceMeta["mime"]; size: number; width: number | null; height: number | null; sha256: string; created_at: Date; bytes: Buffer }>(
      `SELECT id::text, owner_id, mime, size, width, height, sha256, created_at, bytes FROM complaint_evidence WHERE id = $1 AND owner_id = $2`,
      [id, owner],
    );
    const r = rows[0];
    if (!r) return null;
    const { bytes, created_at, ...rest } = r;
    return { meta: { ...rest, created_at: created_at.toISOString() }, bytes };
  }

  async ownedEvidence(owner: string, ids: string[]) {
    if (ids.length === 0) return [];
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT id::text FROM complaint_evidence WHERE owner_id = $1 AND id = ANY($2::uuid[])`,
      [owner, ids],
    );
    const found = new Set(rows.map((r) => r.id));
    return ids.filter((id) => found.has(id));
  }

  async countEvidence(owner: string) {
    const { rows } = await this.pool.query<{ n: string }>(`SELECT count(*)::text AS n FROM complaint_evidence WHERE owner_id = $1`, [owner]);
    return Number(rows[0]?.n ?? 0);
  }

  async deleteEvidence(owner: string, id: string) {
    const res = await this.pool.query(`DELETE FROM complaint_evidence WHERE id = $1 AND owner_id = $2`, [id, owner]);
    return (res.rowCount ?? 0) > 0;
  }
}
