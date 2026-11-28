import type { Complaint, ComplaintStatus } from "@/lib/schema/complaint";

export interface ComplaintRecord {
  complaint: Complaint;
  status: ComplaintStatus;
  created_at: string;
  updated_at: string;
}

export interface ComplaintEvent {
  id: string;
  complaint_id: string;
  type: "saved" | "edited" | "exported" | "evidence_added" | "evidence_removed";
  detail: Record<string, unknown> | null;
  created_at: string;
}

export interface EvidenceMeta {
  id: string;
  owner_id: string;
  mime: "image/jpeg" | "image/png" | "image/webp";
  size: number;
  width: number | null;
  height: number | null;
  sha256: string;
  created_at: string;
}

/**
 * Storage port. Every method takes the owner id and must enforce it — a visitor can only ever
 * read or change their own complaints and evidence.
 */
export interface Store {
  readonly kind: "supabase" | "postgres" | "file";
  saveComplaint(owner: string, complaint: Complaint, status: ComplaintStatus): Promise<ComplaintRecord>;
  updateComplaint(owner: string, id: string, complaint: Complaint, status: ComplaintStatus, event: ComplaintEvent["type"], detail?: Record<string, unknown>): Promise<ComplaintRecord | null>;
  getComplaint(owner: string, id: string): Promise<ComplaintRecord | null>;
  listComplaints(owner: string, limit?: number): Promise<ComplaintRecord[]>;
  deleteComplaint(owner: string, id: string): Promise<boolean>;
  listEvents(owner: string, id: string): Promise<ComplaintEvent[]>;
  putEvidence(meta: EvidenceMeta, bytes: Buffer): Promise<void>;
  getEvidence(owner: string, id: string): Promise<{ meta: EvidenceMeta; bytes: Buffer } | null>;
  /** Returns only the ids from `ids` that exist and belong to `owner`. */
  ownedEvidence(owner: string, ids: string[]): Promise<string[]>;
  /** Number of photos this owner has stored (used to cap uploads per visitor). */
  countEvidence(owner: string): Promise<number>;
  deleteEvidence(owner: string, id: string): Promise<boolean>;
}
