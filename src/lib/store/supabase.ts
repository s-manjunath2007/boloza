import type { SupabaseClient } from "@supabase/supabase-js";
import type { Complaint, ComplaintStatus } from "@/lib/schema/complaint";
import type { ComplaintEvent, ComplaintRecord, EvidenceMeta, Store } from "./types";

const BUCKET = "evidence";
const EXT: Record<EvidenceMeta["mime"], string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

type Row = { data: Complaint; status: ComplaintStatus; created_at: string; updated_at: string };
const toRecord = (r: Row): ComplaintRecord => ({ complaint: r.data, status: r.status, created_at: r.created_at, updated_at: r.updated_at });

class StoreError extends Error {
  constructor(op: string, detail?: string) {
    super(`supabase ${op} failed${detail ? `: ${detail}` : ""}`);
  }
}

/**
 * Store backed by Supabase Postgres + Storage, using a client bound to the visitor's own session.
 * RLS enforces ownership; the explicit owner filters below are defence in depth.
 */
export class SupabaseStore implements Store {
  readonly kind = "supabase" as const;
  constructor(private db: SupabaseClient) {}

  private async event(owner: string, complaintId: string, type: ComplaintEvent["type"], detail?: Record<string, unknown>) {
    const { error } = await this.db.from("complaint_events").insert({ complaint_id: complaintId, owner_id: owner, type, detail: detail ?? null });
    if (error) throw new StoreError("event insert", error.code);
  }

  async saveComplaint(owner: string, c: Complaint, status: ComplaintStatus) {
    // Insert first; if the id exists, update only if it is ours (RLS hides other owners' rows).
    const now = new Date().toISOString();
    let { data, error } = await this.db
      .from("complaints")
      .insert({ id: c.complaint_id, owner_id: owner, status, category: c.category, urgency: c.urgency.level, data: c })
      .select("data, status, created_at, updated_at")
      .single<Row>();
    if (error?.code === "23505") {
      ({ data, error } = await this.db
        .from("complaints")
        .update({ status, category: c.category, urgency: c.urgency.level, data: c, updated_at: now })
        .eq("id", c.complaint_id)
        .eq("owner_id", owner)
        .select("data, status, created_at, updated_at")
        .maybeSingle<Row>());
      if (!error && !data) throw new Error("conflict");
    }
    if (error || !data) throw new StoreError("save", error?.code);
    if (c.evidence_references.length) {
      const { error: linkErr } = await this.db
        .from("complaint_evidence")
        .update({ complaint_id: c.complaint_id })
        .eq("owner_id", owner)
        .in("id", c.evidence_references);
      if (linkErr) throw new StoreError("evidence link", linkErr.code);
    }
    await this.event(owner, c.complaint_id, "saved");
    return toRecord(data);
  }

  async updateComplaint(owner: string, id: string, c: Complaint, status: ComplaintStatus, type: ComplaintEvent["type"], detail?: Record<string, unknown>) {
    const { data, error } = await this.db
      .from("complaints")
      .update({ status, category: c.category, urgency: c.urgency.level, data: c, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("owner_id", owner)
      .select("data, status, created_at, updated_at")
      .maybeSingle<Row>();
    if (error) throw new StoreError("update", error.code);
    if (!data) return null;
    await this.event(owner, id, type, detail);
    return toRecord(data);
  }

  async getComplaint(owner: string, id: string) {
    const { data, error } = await this.db.from("complaints").select("data, status, created_at, updated_at").eq("id", id).eq("owner_id", owner).maybeSingle<Row>();
    if (error) throw new StoreError("get", error.code);
    return data ? toRecord(data) : null;
  }

  async listComplaints(owner: string, limit = 100) {
    const { data, error } = await this.db
      .from("complaints")
      .select("data, status, created_at, updated_at")
      .eq("owner_id", owner)
      .order("created_at", { ascending: false })
      .limit(limit)
      .returns<Row[]>();
    if (error) throw new StoreError("list", error.code);
    return (data ?? []).map(toRecord);
  }

  async deleteComplaint(owner: string, id: string) {
    const { data, error } = await this.db.from("complaints").delete().eq("id", id).eq("owner_id", owner).select("id");
    if (error) throw new StoreError("delete", error.code);
    return (data?.length ?? 0) > 0;
  }

  async listEvents(owner: string, id: string) {
    const { data, error } = await this.db
      .from("complaint_events")
      .select("id, complaint_id, type, detail, created_at")
      .eq("complaint_id", id)
      .eq("owner_id", owner)
      .order("created_at", { ascending: true });
    if (error) throw new StoreError("events", error.code);
    return (data ?? []).map((e) => ({ ...e, id: String(e.id) })) as ComplaintEvent[];
  }

  async putEvidence(meta: EvidenceMeta, bytes: Buffer) {
    const path = `${meta.owner_id}/${meta.id}.${EXT[meta.mime]}`;
    const up = await this.db.storage.from(BUCKET).upload(path, bytes, { contentType: meta.mime, upsert: false });
    if (up.error) throw new StoreError("upload", up.error.message);
    const { error } = await this.db.from("complaint_evidence").insert({
      id: meta.id,
      owner_id: meta.owner_id,
      storage_path: path,
      mime: meta.mime,
      size: meta.size,
      width: meta.width,
      height: meta.height,
      sha256: meta.sha256,
    });
    if (error) {
      await this.db.storage.from(BUCKET).remove([path]);
      throw new StoreError("evidence insert", error.code);
    }
  }

  async getEvidence(owner: string, id: string) {
    const { data: row, error } = await this.db
      .from("complaint_evidence")
      .select("id, owner_id, storage_path, mime, size, width, height, sha256, created_at")
      .eq("id", id)
      .eq("owner_id", owner)
      .maybeSingle();
    if (error) throw new StoreError("evidence get", error.code);
    if (!row) return null;
    const dl = await this.db.storage.from(BUCKET).download(row.storage_path);
    if (dl.error || !dl.data) return null;
    const { storage_path: _p, ...meta } = row;
    return { meta: meta as EvidenceMeta, bytes: Buffer.from(await dl.data.arrayBuffer()) };
  }

  async ownedEvidence(owner: string, ids: string[]) {
    if (!ids.length) return [];
    const { data, error } = await this.db.from("complaint_evidence").select("id").eq("owner_id", owner).in("id", ids);
    if (error) throw new StoreError("evidence owned", error.code);
    const found = new Set((data ?? []).map((r) => r.id as string));
    return ids.filter((id) => found.has(id));
  }

  async countEvidence(owner: string) {
    const { count, error } = await this.db.from("complaint_evidence").select("id", { count: "exact", head: true }).eq("owner_id", owner);
    if (error) throw new StoreError("evidence count", error.code);
    return count ?? 0;
  }

  async deleteEvidence(owner: string, id: string) {
    const { data, error } = await this.db.from("complaint_evidence").delete().eq("id", id).eq("owner_id", owner).select("storage_path");
    if (error) throw new StoreError("evidence delete", error.code);
    if (!data?.length) return false;
    await this.db.storage.from(BUCKET).remove(data.map((d) => d.storage_path as string));
    return true;
  }
}
