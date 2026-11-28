import { describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import { mkdtempSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { detectScript } from "@/lib/languages";
import { computeUrgency, isGrounded, isLongDuration } from "@/lib/pipeline/rules";
import { extractDuration, extractLandmark } from "@/lib/providers/extraction/rules";
import { sniffImage, imageSize } from "@/lib/images";
import { rateLimit } from "@/lib/ratelimit";
import { findCity, lookupDepartment, DEPARTMENTS } from "@/lib/departments/directory";
import { CATEGORIES, CLARIFICATION_TEMPLATES } from "@/lib/taxonomy/categories";
import { LANGUAGES } from "@/lib/languages";
import { FileStore } from "@/lib/store/file";
import { ComplaintSchema, ComplaintEditSchema, type Complaint } from "@/lib/schema/complaint";
import { recompute } from "@/lib/pipeline/pipeline";

describe("language detection", () => {
  it.each([
    ["ನಮ್ಮ ರಸ್ತೆ", "kn"],
    ["మా వీధి", "te"],
    ["हमारी सड़क", "hi"],
    ["our road", "en"],
  ])("%s → %s", (text, lang) => expect(detectScript(text).language).toBe(lang));

  it("flags code-mixed input", () => {
    const d = detectScript("ನಮ್ಮ road ತುಂಬಾ bad condition ಅಲ್ಲಿ");
    expect(d.mixed).toBe(true);
  });

  it("returns null for no letters", () => expect(detectScript("123 !!").language).toBeNull());
});

describe("urgency rules", () => {
  it("is low with no signals", () => expect(computeUrgency([], false).level).toBe("low"));
  it("is medium with one minor signal", () => expect(computeUrgency(["health_risk"], false).level).toBe("medium"));
  it("is high with flooding", () => expect(computeUrgency(["flooding"], false).level).toBe("high"));
  it("is high with three minor signals", () => expect(computeUrgency(["health_risk", "blocks_access"], true).level).toBe("high"));
  it("is high (never 'critical') for open manholes", () => expect(computeUrgency(["open_pit_or_manhole"], false).level).toBe("high"));
  it.each([
    ["2 months", true],
    ["3 weeks", true],
    ["1 week", false],
    ["5 days", false],
    ["20 days", true],
    ["दो महीने से", true],
    ["ಮೂರು ತಿಂಗಳಿಂದ", true],
    ["రెండు రోజులుగా", false],
    [null, false],
  ])("isLongDuration(%s) = %s", (d, exp) => expect(isLongDuration(d as string | null)).toBe(exp));
});

describe("extraction helpers", () => {
  it.each([
    ["Garbage not collected for 3 weeks now", "3 weeks"],
    ["एक हफ्ते से लाइट खराब है", "एक हफ्ते"],
    ["మూడు రోజులుగా నీళ్లు రావడం లేదు", "మూడు రోజులుగా"],
    ["ಎರಡು ತಿಂಗಳಿಂದ ಸಮಸ್ಯೆ", "ಎರಡು ತಿಂಗಳಿಂದ"],
  ])("duration in %s", (text, expected) => {
    expect(extractDuration(text)).toBe(expected);
  });
  it("does not match units inside words", () => expect(extractDuration("Today is Monday")).toBeNull());
  it("extracts English landmark phrases", () => expect(extractLandmark("Big pothole near the city library, very risky")).toBe("near the city library"));
  it("extracts Hindi landmark phrases", () => expect(extractLandmark("मंदिर के पास नाली बंद है")).toBe("मंदिर के पास"));
});

describe("grounding check", () => {
  it("accepts values present in source", () => expect(isGrounded("Jayanagar 4th Block", "pothole in jayanagar 4th block")).toBe(true));
  it("rejects invented values", () => expect(isGrounded("MG Road", "ನಮ್ಮ ರಸ್ತೆಯಲ್ಲಿ ಗುಂಡಿ")).toBe(false));
  it("handles Indic scripts", () => expect(isGrounded("ಜಯನಗರ", "ಜಯನಗರದಲ್ಲಿ ಕಸ")).toBe(true));
  it("rejects the whole description passed off as a location", () => {
    const text = "ನಮ್ಮ ರಸ್ತೆಯಲ್ಲಿ ತುಂಬಾ ಗುಂಡಿಗಳಿವೆ. ಮಳೆ ಬಂದಾಗ ನೀರು ನಿಂತುಕೊಳ್ಳುತ್ತದೆ.";
    expect(isGrounded(text, text)).toBe(false);
    expect(isGrounded("Exposed live wire hanging from the electric pole near Kukatpally bus stop, Hyderabad.", "Exposed live wire hanging from the electric pole near Kukatpally bus stop, Hyderabad. Children pass daily.")).toBe(false);
    expect(isGrounded("Kukatpally bus stop", "Exposed live wire hanging from the electric pole near Kukatpally bus stop, Hyderabad. Children pass daily.")).toBe(true);
  });
});

describe("images", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 1, 0, 0, 0, 0, 200, 8, 6, 0, 0, 0]);
  it("sniffs PNG and reads size", () => {
    expect(sniffImage(png)).toBe("image/png");
    expect(imageSize(png, "image/png")).toEqual({ width: 256, height: 200 });
  });
  it("sniffs JPEG and WebP", () => {
    expect(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe("image/jpeg");
    expect(sniffImage(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
  });
  it("rejects disguised files", () => {
    expect(sniffImage(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
    expect(sniffImage(new TextEncoder().encode("GIF89a.........."))).toBeNull();
  });
});

describe("rate limiter", () => {
  it("blocks after the limit within a window and resets after", () => {
    const k = randomUUID();
    for (let i = 0; i < 3; i++) expect(rateLimit(k, 3, 1000, 0).ok).toBe(true);
    expect(rateLimit(k, 3, 1000, 10)).toEqual({ ok: false, retryAfterSec: 1 });
    expect(rateLimit(k, 3, 1000, 1001).ok).toBe(true);
  });
});

describe("taxonomy and directory integrity", () => {
  it("covers all 14 categories with labels in every language", () => {
    expect(CATEGORIES).toHaveLength(14);
    for (const c of CATEGORIES) for (const l of LANGUAGES) expect(c.label[l]).toBeTruthy();
  });
  it("has clarification questions in every language", () => {
    for (const t of Object.values(CLARIFICATION_TEMPLATES)) for (const l of LANGUAGES) expect(t[l]).toBeTruthy();
  });
  it("every department has https URLs and a verification date", () => {
    for (const d of DEPARTMENTS) {
      expect(d.homepage).toMatch(/^https:\/\//);
      if (d.grievance_url) expect(d.grievance_url).toMatch(/^https:\/\//);
      expect(d.verified_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
  it("matches cities across scripts and returns null when unverified", () => {
    expect(findCity("Kukatpally, హైదరాబాద్")?.id).toBe("hyderabad");
    expect(findCity("ಜಯನಗರ, ಬೆಂಗಳೂರು")?.id).toBe("bengaluru");
    expect(lookupDepartment("municipal_corporation", "bengaluru")?.id).toBe("gba");
    expect(lookupDepartment("municipal_corporation", "hyderabad")?.id).toBe("ghmc");
    expect(lookupDepartment("electricity_distribution", "bengaluru")?.id).toBe("bescom");
    expect(lookupDepartment("traffic_police", "delhi")).toBeNull(); // not verified → unavailable
    expect(lookupDepartment("traffic_police", "hyderabad")).toBeNull();
  });
});

function sample(over: Partial<Complaint> = {}): Complaint {
  const ts = new Date().toISOString();
  return ComplaintSchema.parse({
    complaint_id: randomUUID(),
    category: "roads",
    subcategory: null,
    title: "Potholes",
    description: "Road has potholes.",
    original_transcript: "Road has potholes in Jayanagar",
    input_mode: "text",
    original_language: "en",
    detected_language: "en",
    translated_text: null,
    location: { text: "Jayanagar", area: null, city: null, source: "stated", coordinates: null },
    landmark: { value: null, source: null },
    duration: { value: null, source: null },
    observed_date: { value: null, source: null },
    frequency: { value: null, source: null },
    reported_impact: { value: null, source: null },
    hazard_signals: [],
    urgency: { level: "low", reasons: [], basis: "rules" },
    evidence_references: [],
    missing_fields: [],
    skipped_fields: [],
    clarification_question: null,
    suggested_department: null,
    department_source: "unavailable",
    processing_engine: "rules",
    processing_status: "ready_for_review",
    ready_for_review: true,
    created_at: ts,
    updated_at: ts,
    ...over,
  });
}

describe("schema", () => {
  it("rejects unknown categories and statuses", () => {
    expect(ComplaintSchema.safeParse({ ...sample(), category: "aliens" }).success).toBe(false);
    expect(ComplaintSchema.safeParse({ ...sample(), processing_status: "approved_by_government" }).success).toBe(false);
  });
  it("edit schema cannot change system fields", () => {
    const parsed = ComplaintEditSchema.parse({ title: "New", urgency: { level: "critical" }, processing_status: "submitted_externally" });
    expect(parsed).toEqual({ title: "New" });
  });
  it("recompute derives urgency from server rules, not client input", () => {
    const tampered = sample({ urgency: { level: "critical", reasons: [], basis: "rules" } });
    expect(recompute(tampered).urgency.level).toBe("low");
  });
});

describe("file store authorization", () => {
  const store = new FileStore(mkdtempSync(path.join(os.tmpdir(), "boloza-")));
  const alice = "a".repeat(32);
  const bob = "b".repeat(32);

  it("isolates complaints by owner", async () => {
    const c = sample();
    await store.saveComplaint(alice, c, "saved");
    expect(await store.getComplaint(alice, c.complaint_id)).not.toBeNull();
    expect(await store.getComplaint(bob, c.complaint_id)).toBeNull();
    expect(await store.listComplaints(bob)).toHaveLength(0);
    expect(await store.updateComplaint(bob, c.complaint_id, c, "exported", "exported")).toBeNull();
    expect(await store.deleteComplaint(bob, c.complaint_id)).toBe(false);
    await expect(store.saveComplaint(bob, c, "saved")).rejects.toThrow("conflict");
    const events = await store.listEvents(alice, c.complaint_id);
    expect(events.map((e) => e.type)).toEqual(["saved"]);
  });

  it("isolates evidence by owner", async () => {
    const id = randomUUID();
    await store.putEvidence({ id, owner_id: alice, mime: "image/png", size: 4, width: null, height: null, sha256: "x", created_at: new Date().toISOString() }, Buffer.from([1, 2, 3, 4]));
    expect((await store.getEvidence(alice, id))?.bytes.length).toBe(4);
    expect(await store.getEvidence(bob, id)).toBeNull();
    expect(await store.ownedEvidence(bob, [id])).toEqual([]);
    expect(await store.ownedEvidence(alice, [id, randomUUID()])).toEqual([id]);
    expect(await store.deleteEvidence(bob, id)).toBe(false);
    expect(await store.deleteEvidence(alice, id)).toBe(true);
  });

  it("serialises concurrent writes", async () => {
    const owner = "c".repeat(32);
    await Promise.all(Array.from({ length: 10 }, () => store.saveComplaint(owner, sample(), "saved")));
    expect(await store.listComplaints(owner)).toHaveLength(10);
  });
});
