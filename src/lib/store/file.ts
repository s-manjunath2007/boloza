import { promises as fs } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Complaint, ComplaintStatus } from "@/lib/schema/complaint";
import type { ComplaintEvent, ComplaintRecord, EvidenceMeta, Store } from "./types";

interface Db {
  complaints: Array<ComplaintRecord & { owner_id: string }>;
  events: Array<ComplaintEvent & { owner_id: string }>;
  evidence: EvidenceMeta[];
}

/**
 * Single-instance JSON file store for local development and `docker compose` without Postgres.
 * Writes are serialised through a promise chain and committed atomically (write temp + rename).
 * Not for multi-instance or serverless production — use DATABASE_URL there.
 */
export class FileStore implements Store {
  readonly kind = "file" as const;
  private chain: Promise<unknown> = Promise.resolve();
  private dbPath: string;
  private evidenceDir: string;

  constructor(private dir: string) {
    this.dbPath = path.join(dir, "boloza.json");
    this.evidenceDir = path.join(dir, "evidence");
  }

  private async read(): Promise<Db> {
    try {
      return JSON.parse(await fs.readFile(this.dbPath, "utf8")) as Db;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return { complaints: [], events: [], evidence: [] };
      throw err;
    }
  }

  private async write(db: Db) {
    await fs.mkdir(this.dir, { recursive: true });
    const tmp = `${this.dbPath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(db), "utf8");
    await fs.rename(tmp, this.dbPath);
  }

  /** Serialise read-modify-write cycles so concurrent requests can't clobber each other. */
  private tx<T>(fn: (db: Db) => Promise<{ result: T; dirty: boolean }> | { result: T; dirty: boolean }): Promise<T> {
    const run = this.chain.then(async () => {
      const db = await this.read();
      const { result, dirty } = await fn(db);
      if (dirty) await this.write(db);
      return result;
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  private event(db: Db, owner: string, complaintId: string, type: ComplaintEvent["type"], detail: Record<string, unknown> | null) {
    db.events.push({ id: randomUUID(), owner_id: owner, complaint_id: complaintId, type, detail, created_at: new Date().toISOString() });
  }

  private strip({ owner_id: _o, ...rec }: ComplaintRecord & { owner_id: string }): ComplaintRecord {
    return rec;
  }

  saveComplaint(owner: string, complaint: Complaint, status: ComplaintStatus) {
    return this.tx((db) => {
      const ts = new Date().toISOString();
      const existing = db.complaints.find((c) => c.complaint.complaint_id === complaint.complaint_id);
      if (existing && existing.owner_id !== owner) throw new Error("conflict");
      const rec = { owner_id: owner, complaint, status, created_at: existing?.created_at ?? ts, updated_at: ts };
      if (existing) Object.assign(existing, rec);
      else db.complaints.push(rec);
      this.event(db, owner, complaint.complaint_id, "saved", null);
      return { result: this.strip(rec), dirty: true };
    });
  }

  updateComplaint(owner: string, id: string, complaint: Complaint, status: ComplaintStatus, type: ComplaintEvent["type"], detail?: Record<string, unknown>) {
    return this.tx((db) => {
      const rec = db.complaints.find((c) => c.owner_id === owner && c.complaint.complaint_id === id);
      if (!rec) return { result: null, dirty: false };
      rec.complaint = complaint;
      rec.status = status;
      rec.updated_at = new Date().toISOString();
      this.event(db, owner, id, type, detail ?? null);
      return { result: this.strip(rec), dirty: true };
    });
  }

  getComplaint(owner: string, id: string) {
    return this.tx((db) => {
      const rec = db.complaints.find((c) => c.owner_id === owner && c.complaint.complaint_id === id);
      return { result: rec ? this.strip(rec) : null, dirty: false };
    });
  }

  listComplaints(owner: string, limit = 100) {
    return this.tx((db) => ({
      result: db.complaints
        .filter((c) => c.owner_id === owner)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .slice(0, limit)
        .map((r) => this.strip(r)),
      dirty: false,
    }));
  }

  deleteComplaint(owner: string, id: string) {
    return this.tx((db) => {
      const before = db.complaints.length;
      db.complaints = db.complaints.filter((c) => !(c.owner_id === owner && c.complaint.complaint_id === id));
      const removed = db.complaints.length !== before;
      if (removed) db.events = db.events.filter((e) => e.complaint_id !== id);
      return { result: removed, dirty: removed };
    });
  }

  listEvents(owner: string, id: string) {
    return this.tx((db) => ({
      result: db.events
        .filter((e) => e.owner_id === owner && e.complaint_id === id)
        .map(({ owner_id: _o, ...e }) => e)
        .sort((a, b) => a.created_at.localeCompare(b.created_at)),
      dirty: false,
    }));
  }

  putEvidence(meta: EvidenceMeta, bytes: Buffer) {
    return this.tx(async (db) => {
      await fs.mkdir(this.evidenceDir, { recursive: true });
      await fs.writeFile(path.join(this.evidenceDir, `${meta.id}.bin`), bytes);
      db.evidence.push(meta);
      return { result: undefined, dirty: true };
    });
  }

  getEvidence(owner: string, id: string) {
    return this.tx(async (db) => {
      const meta = db.evidence.find((e) => e.id === id && e.owner_id === owner);
      if (!meta) return { result: null, dirty: false };
      const bytes = await fs.readFile(path.join(this.evidenceDir, `${meta.id}.bin`));
      return { result: { meta, bytes }, dirty: false };
    });
  }

  ownedEvidence(owner: string, ids: string[]) {
    return this.tx((db) => ({
      result: ids.filter((id) => db.evidence.some((e) => e.id === id && e.owner_id === owner)),
      dirty: false,
    }));
  }

  countEvidence(owner: string) {
    return this.tx((db) => ({ result: db.evidence.filter((e) => e.owner_id === owner).length, dirty: false }));
  }

  deleteEvidence(owner: string, id: string) {
    return this.tx(async (db) => {
      const meta = db.evidence.find((e) => e.id === id && e.owner_id === owner);
      if (!meta) return { result: false, dirty: false };
      db.evidence = db.evidence.filter((e) => e !== meta);
      await fs.rm(path.join(this.evidenceDir, `${meta.id}.bin`), { force: true });
      return { result: true, dirty: true };
    });
  }
}
