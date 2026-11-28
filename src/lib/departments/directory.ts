import type { DepartmentType } from "@/lib/taxonomy/categories";

/**
 * Verified directory of official civic authorities.
 *
 * Rules for adding an entry:
 *  1. Every URL and helpline must have been read on the authority's own official website.
 *  2. Record the date you checked it in `verified_on`.
 *  3. If you could not confirm something (e.g. a grievance link), leave it null.
 *  4. Never add a guessed authority. Boloza shows "department information unavailable" instead.
 *
 * Boloza does NOT submit complaints to any of these bodies. It only points citizens to the
 * official channel. See README → "Department directory".
 */
export interface DepartmentEntry {
  id: string;
  name: string;
  cityId: string;
  types: DepartmentType[];
  homepage: string;
  grievance_url: string | null;
  helpline: string | null;
  verified_on: string;
  note: string | null;
}

export interface CityEntry {
  id: string;
  name: string;
  /** Lowercase spellings we match in a stated location, across scripts. */
  aliases: string[];
}

/**
 * Indic aliases are word stems, because case endings attach directly to the name:
 * ಬೆಂಗಳೂರು / ಬೆಂಗಳೂರಿನ / ಬೆಂಗಳೂರಲ್ಲಿ all start with "ಬೆಂಗಳೂರ"; హైదరాబాద్ / హైదరాబాదులో with "హైదరాబాద".
 */
export const CITIES: CityEntry[] = [
  { id: "hyderabad", name: "Hyderabad", aliases: ["hyderabad", "secunderabad", "హైదరాబాద", "సికింద్రాబాద", "हैदराबाद", "ಹೈದರಾಬಾದ"] },
  { id: "bengaluru", name: "Bengaluru", aliases: ["bengaluru", "bangalore", "bengalooru", "ಬೆಂಗಳೂರ", "బెంగళూర", "बेंगलुरु", "बेंगलूरु", "बैंगलोर", "बंगलौर"] },
  { id: "delhi", name: "Delhi", aliases: ["delhi", "दिल्ली", "ದೆಹಲಿ", "ఢిల్లీ"] },
];

export const DEPARTMENTS: DepartmentEntry[] = [
  {
    id: "ghmc",
    name: "Greater Hyderabad Municipal Corporation (GHMC)",
    cityId: "hyderabad",
    types: ["municipal_corporation"],
    homepage: "https://www.ghmc.gov.in/",
    grievance_url: "https://igs.ghmc.gov.in/operator/send_otp_mobile",
    helpline: null,
    verified_on: "2026-11-28",
    note:
      "GHMC's site states it has been split into GHMC, Cyberabad and Malkajgiri municipal corporations. Check which corporation covers your area.",
  },
  {
    id: "hmwssb",
    name: "Hyderabad Metropolitan Water Supply and Sewerage Board (HMWSSB)",
    cityId: "hyderabad",
    types: ["water_and_sewerage"],
    homepage: "https://www.hyderabadwater.gov.in/",
    grievance_url: "https://www.hyderabadwater.gov.in/en/index.php/services/customers-services/register-grievances",
    helpline: "155313",
    verified_on: "2026-11-28",
    note: null,
  },
  {
    id: "tgspdcl",
    name: "Southern Power Distribution Company of Telangana Limited (TGSPDCL)",
    cityId: "hyderabad",
    types: ["electricity_distribution"],
    homepage: "https://tgsouthernpower.org/",
    grievance_url: null,
    helpline: null,
    verified_on: "2026-11-28",
    note: "Grievance channel not verified yet — use the official website.",
  },
  {
    id: "gba",
    name: "Greater Bengaluru Authority (GBA)",
    cityId: "bengaluru",
    types: ["municipal_corporation"],
    homepage: "https://gba.karnataka.gov.in/",
    // "Namma Bengaluru (Sahaaya 2.0)" complaint portal, linked from the GBA homepage.
    grievance_url: "https://sahaaya2.bbmp.gov.in/",
    helpline: "1533",
    verified_on: "2026-11-28",
    note: "Bengaluru is now served by five city corporations under GBA. The GBA website has a tool to find your corporation and ward.",
  },
  {
    id: "bwssb",
    name: "Bangalore Water Supply and Sewerage Board (BWSSB)",
    cityId: "bengaluru",
    types: ["water_and_sewerage"],
    homepage: "https://bwssb.karnataka.gov.in/",
    grievance_url: null,
    helpline: "1916",
    verified_on: "2026-11-28",
    note: "Online grievance page not verified yet — use the helpline or the official website.",
  },
  {
    id: "bescom",
    name: "Bengaluru Electricity Supply Company Limited (BESCOM)",
    cityId: "bengaluru",
    types: ["electricity_distribution"],
    homepage: "https://bescom.karnataka.gov.in/",
    grievance_url: null,
    helpline: "1912",
    verified_on: "2026-11-28",
    note: null,
  },
  {
    id: "btp",
    name: "Bengaluru Traffic Police",
    cityId: "bengaluru",
    types: ["traffic_police"],
    homepage: "https://btp.karnataka.gov.in/",
    grievance_url: "https://btp.karnataka.gov.in/complaint/en",
    helpline: null,
    verified_on: "2026-11-28",
    note: null,
  },
  {
    id: "djb",
    name: "Delhi Jal Board",
    cityId: "delhi",
    types: ["water_and_sewerage"],
    homepage: "https://delhijalboard.delhi.gov.in/",
    grievance_url: "https://delhijalboard.delhi.gov.in/jalboard/djb-department",
    helpline: "1916",
    verified_on: "2026-11-28",
    note: null,
  },
  {
    id: "mcd",
    name: "Municipal Corporation of Delhi (MCD)",
    cityId: "delhi",
    types: ["municipal_corporation"],
    homepage: "https://mcdonline.nic.in/portal",
    grievance_url: null,
    helpline: "155305",
    verified_on: "2026-11-28",
    note: "MCD's site lists its Citizen's Call Center and the MCD311 app for complaints. Parts of Delhi (NDMC, Cantonment) are served by other bodies.",
  },
];

export function findCity(...texts: Array<string | null | undefined>): CityEntry | null {
  const hay = texts.filter(Boolean).join(" ").toLowerCase();
  if (!hay) return null;
  return CITIES.find((c) => c.aliases.some((a) => hay.includes(a))) ?? null;
}

export function lookupDepartment(type: DepartmentType | null, cityId: string | null): DepartmentEntry | null {
  if (!type || !cityId) return null;
  return DEPARTMENTS.find((d) => d.cityId === cityId && d.types.includes(type)) ?? null;
}
