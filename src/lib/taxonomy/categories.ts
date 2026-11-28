import type { Lang } from "@/lib/languages";

/**
 * Configurable civic issue taxonomy.
 *
 * Everything category-specific lives here: labels, subcategories, detection keywords for the
 * rule-based engine, which details are required before a complaint is ready, and which
 * department type usually handles it. The pipeline, UI and validation read this config —
 * no category-specific logic is hard-coded elsewhere.
 */

export type Localized = Record<Lang, string>;

export const COMPLAINT_FIELDS = ["location", "landmark", "duration", "observed_date", "frequency", "reported_impact"] as const;
export type FactField = (typeof COMPLAINT_FIELDS)[number];

/** Hazard signals the extractor may report. Urgency is derived from these by transparent rules. */
export const HAZARD_SIGNALS = [
  "electrical_hazard",
  "open_pit_or_manhole",
  "injury_reported",
  "accident_reported",
  "traffic_obstruction",
  "health_risk",
  "water_wastage",
  "vulnerable_people_affected",
  "blocks_access",
  "poor_visibility_at_night",
  "flooding",
] as const;
export type HazardSignal = (typeof HAZARD_SIGNALS)[number];

/** Department types — a city's verified directory maps these to real authorities. */
export type DepartmentType =
  | "municipal_corporation"
  | "water_and_sewerage"
  | "electricity_distribution"
  | "traffic_police";

export interface CategoryDefinition {
  id: string;
  label: Localized;
  /** Plain-English description given to the AI classifier. */
  description: string;
  subcategories: Array<{ id: string; label: string }>;
  /** Keywords for the rule-based (demo) engine, lowercase, per language. */
  keywords: Partial<Record<Lang, string[]>>;
  /** Details that must be present before the complaint is ready for review. */
  required: FactField[];
  /** Details worth asking for once; the citizen may skip. */
  recommended: FactField[];
  /** Signals implied by the category itself (e.g. an exposed wire is always an electrical hazard). */
  impliedSignals?: HazardSignal[];
  departmentType: DepartmentType | null;
}

export const CATEGORIES: CategoryDefinition[] = [
  {
    id: "roads",
    label: { en: "Roads and potholes", kn: "ರಸ್ತೆ ಮತ್ತು ಗುಂಡಿಗಳು", te: "రోడ్లు మరియు గుంతలు", hi: "सड़कें और गड्ढे" },
    description: "Damaged road surfaces, potholes, broken or unfinished roads, waterlogging on roads, dug-up roads not restored.",
    subcategories: [
      { id: "pothole", label: "Potholes" },
      { id: "damaged_surface", label: "Damaged or broken road surface" },
      { id: "waterlogging", label: "Waterlogging on road" },
      { id: "unrestored_digging", label: "Road dug up and not restored" },
    ],
    keywords: {
      en: ["pothole", "potholes", "road", "roads", "tar", "asphalt", "crater", "speed breaker"],
      kn: ["ರಸ್ತೆ", "ಗುಂಡಿ", "ಗುಂಡಿಗಳು", "ಗುಂಡಿಗಳಿವೆ", "ಡಾಂಬರು"],
      te: ["రోడ్డు", "రోడ్", "గుంత", "గుంతలు", "తారు"],
      hi: ["सड़क", "गड्ढा", "गड्ढे", "रोड", "sadak", "gadda", "gaddhe"],
    },
    required: ["location"],
    recommended: ["landmark", "duration"],
    departmentType: "municipal_corporation",
  },
  {
    id: "footpaths",
    label: { en: "Footpaths and pedestrian infrastructure", kn: "ಪಾದಚಾರಿ ಮಾರ್ಗಗಳು", te: "ఫుట్‌పాత్‌లు", hi: "फुटपाथ और पैदल मार्ग" },
    description: "Broken footpaths, missing pavement slabs, encroached sidewalks, unsafe pedestrian crossings, missing foot over-bridges.",
    subcategories: [
      { id: "broken_footpath", label: "Broken footpath" },
      { id: "encroachment", label: "Footpath encroached" },
      { id: "missing_crossing", label: "Unsafe or missing pedestrian crossing" },
    ],
    keywords: {
      en: ["footpath", "sidewalk", "pavement", "pedestrian", "zebra crossing", "slab"],
      kn: ["ಪಾದಚಾರಿ", "ಫುಟ್‌ಪಾತ್", "ಫುಟ್ಪಾತ್"],
      te: ["ఫుట్‌పాత్", "ఫుట్పాత్", "పాదచారులు"],
      hi: ["फुटपाथ", "पैदल", "footpath"],
    },
    required: ["location"],
    recommended: ["landmark"],
    impliedSignals: ["blocks_access"],
    departmentType: "municipal_corporation",
  },
  {
    id: "garbage",
    label: { en: "Garbage and waste management", kn: "ಕಸ ಮತ್ತು ತ್ಯಾಜ್ಯ ನಿರ್ವಹಣೆ", te: "చెత్త మరియు వ్యర్థాల నిర్వహణ", hi: "कचरा और अपशिष्ट प्रबंधन" },
    description: "Uncollected garbage, overflowing bins, illegal dumping, burning of waste, missed door-to-door collection.",
    subcategories: [
      { id: "uncollected", label: "Garbage not collected" },
      { id: "overflowing_bin", label: "Overflowing bin" },
      { id: "dumping", label: "Illegal dumping" },
      { id: "burning", label: "Waste burning" },
    ],
    keywords: {
      en: ["garbage", "trash", "waste", "rubbish", "dump", "dumping", "bin", "litter", "burning waste"],
      kn: ["ಕಸ", "ತ್ಯಾಜ್ಯ", "ಕಸದ"],
      te: ["చెత్త", "వ్యర్థాలు", "చెత్తకుండీ"],
      hi: ["कचरा", "कूड़ा", "गंदगी", "kachra", "kooda"],
    },
    required: ["location"],
    recommended: ["landmark", "duration"],
    impliedSignals: ["health_risk"],
    departmentType: "municipal_corporation",
  },
  {
    id: "drainage",
    label: { en: "Drainage and sewage", kn: "ಚರಂಡಿ ಮತ್ತು ಒಳಚರಂಡಿ", te: "డ్రైనేజీ మరియు మురుగు", hi: "नाली और सीवेज" },
    description: "Blocked or overflowing drains, sewage overflow onto streets, stormwater drains choked, foul smell from sewers.",
    subcategories: [
      { id: "blocked_drain", label: "Blocked drain" },
      { id: "sewage_overflow", label: "Sewage overflow" },
      { id: "stormwater", label: "Stormwater drain choked" },
    ],
    keywords: {
      en: ["drain", "drainage", "sewage", "sewer", "gutter", "overflow", "nala"],
      kn: ["ಚರಂಡಿ", "ಒಳಚರಂಡಿ", "ಕೊಳಚೆ"],
      te: ["డ్రైనేజీ", "మురుగు", "కాలువ", "డ్రైనేజ్"],
      hi: ["नाली", "सीवर", "नाला", "गटर", "naali"],
    },
    required: ["location"],
    recommended: ["landmark", "duration"],
    impliedSignals: ["health_risk"],
    departmentType: "water_and_sewerage",
  },
  {
    id: "water_supply",
    label: { en: "Water supply and leakage", kn: "ನೀರು ಸರಬರಾಜು ಮತ್ತು ಸೋರಿಕೆ", te: "నీటి సరఫరా మరియు లీకేజీ", hi: "जल आपूर्ति और रिसाव" },
    description: "No water supply, irregular supply, contaminated water, burst or leaking pipelines, public taps broken.",
    subcategories: [
      { id: "no_supply", label: "No or irregular water supply" },
      { id: "leakage", label: "Pipeline leakage" },
      { id: "contamination", label: "Contaminated water" },
    ],
    keywords: {
      en: ["water supply", "no water", "pipeline", "pipe", "leak", "leakage", "tap", "contaminated water", "dirty water"],
      kn: ["ನೀರು ಬರುತ್ತಿಲ್ಲ", "ಪೈಪ್", "ಸೋರಿಕೆ", "ನಲ್ಲಿ", "ಕುಡಿಯುವ ನೀರು"],
      te: ["నీటి సరఫరా", "నీళ్లు రావడం లేదు", "పైప్", "లీకేజీ", "కుళాయి"],
      hi: ["पानी नहीं", "पाइप", "रिसाव", "लीक", "नल", "जल आपूर्ति", "paani"],
    },
    required: ["location"],
    recommended: ["duration", "landmark"],
    departmentType: "water_and_sewerage",
  },
  {
    id: "streetlights",
    label: { en: "Streetlights and public lighting", kn: "ಬೀದಿ ದೀಪಗಳು", te: "వీధి దీపాలు", hi: "स्ट्रीट लाइट" },
    description: "Streetlights not working, flickering lights, lights on during the day, dark stretches with no lighting.",
    subcategories: [
      { id: "not_working", label: "Streetlight not working" },
      { id: "flickering", label: "Flickering light" },
      { id: "no_lighting", label: "Stretch with no lighting" },
    ],
    keywords: {
      en: ["streetlight", "street light", "lamp post", "light pole", "dark", "lights not working"],
      kn: ["ಬೀದಿ ದೀಪ", "ದೀಪ", "ಕತ್ತಲೆ", "ಲೈಟ್"],
      te: ["వీధి దీపం", "వీధి దీపాలు", "లైట్", "చీకటి"],
      hi: ["स्ट्रीट लाइट", "बत्ती", "अंधेरा", "लाइट"],
    },
    required: ["location"],
    recommended: ["landmark", "duration"],
    impliedSignals: ["poor_visibility_at_night"],
    departmentType: "municipal_corporation",
  },
  {
    id: "traffic_signals",
    label: { en: "Traffic signals and road safety", kn: "ಸಂಚಾರ ಸಿಗ್ನಲ್ ಮತ್ತು ರಸ್ತೆ ಸುರಕ್ಷತೆ", te: "ట్రాఫిక్ సిగ్నల్స్ మరియు రోడ్డు భద్రత", hi: "ट्रैफिक सिग्नल और सड़क सुरक्षा" },
    description: "Traffic signals not working, missing road signs, faded lane markings, broken medians or barriers.",
    subcategories: [
      { id: "signal_down", label: "Signal not working" },
      { id: "missing_signage", label: "Missing or damaged signage" },
      { id: "markings", label: "Faded road markings" },
    ],
    keywords: {
      en: ["traffic signal", "signal", "traffic light", "sign board", "road sign", "median", "divider", "zebra"],
      kn: ["ಸಿಗ್ನಲ್", "ಸಂಚಾರ"],
      te: ["సిగ్నల్", "ట్రాఫిక్"],
      hi: ["सिग्नल", "ट्रैफिक", "signal"],
    },
    required: ["location"],
    recommended: ["landmark"],
    impliedSignals: ["traffic_obstruction"],
    departmentType: "traffic_police",
  },
  {
    id: "manholes",
    label: { en: "Manholes and open drains", kn: "ಮ್ಯಾನ್‌ಹೋಲ್ ಮತ್ತು ತೆರೆದ ಚರಂಡಿ", te: "మ్యాన్‌హోల్స్ మరియు తెరిచిన కాలువలు", hi: "मैनहोल और खुले नाले" },
    description: "Open or missing manhole covers, broken covers, uncovered drains that people or vehicles can fall into.",
    subcategories: [
      { id: "open_manhole", label: "Open manhole" },
      { id: "broken_cover", label: "Broken cover" },
      { id: "open_drain", label: "Uncovered drain" },
    ],
    keywords: {
      en: ["manhole", "open drain", "uncovered drain", "cover missing"],
      kn: ["ಮ್ಯಾನ್‌ಹೋಲ್", "ಮ್ಯಾನ್ಹೋಲ್", "ತೆರೆದ ಚರಂಡಿ"],
      te: ["మ్యాన్‌హోల్", "మ్యాన్హోల్", "తెరిచిన కాలువ"],
      hi: ["मैनहोल", "खुला नाला", "ढक्कन"],
    },
    required: ["location"],
    recommended: ["landmark"],
    impliedSignals: ["open_pit_or_manhole"],
    departmentType: "water_and_sewerage",
  },
  {
    id: "electrical",
    label: { en: "Electrical infrastructure and exposed wires", kn: "ವಿದ್ಯುತ್ ಮೂಲಸೌಕರ್ಯ ಮತ್ತು ತೆರೆದ ತಂತಿಗಳು", te: "విద్యుత్ మౌలిక సదుపాయాలు మరియు బయటపడిన తీగలు", hi: "बिजली ढांचा और खुले तार" },
    description: "Exposed or hanging electric wires, damaged transformers, leaning or broken electric poles, sparking.",
    subcategories: [
      { id: "exposed_wire", label: "Exposed or hanging wires" },
      { id: "transformer", label: "Damaged transformer" },
      { id: "pole", label: "Leaning or broken pole" },
    ],
    keywords: {
      en: ["wire", "wires", "exposed wire", "live wire", "transformer", "electric pole", "sparking", "electricity"],
      kn: ["ತಂತಿ", "ವಿದ್ಯುತ್", "ಟ್ರಾನ್ಸ್‌ಫಾರ್ಮರ್", "ಕಂಬ"],
      te: ["తీగ", "తీగలు", "విద్యుత్", "ట్రాన్స్‌ఫార్మర్", "స్తంభం", "కరెంట్"],
      hi: ["तार", "बिजली", "ट्रांसफार्मर", "खंभा", "करंट"],
    },
    required: ["location"],
    recommended: ["landmark"],
    impliedSignals: ["electrical_hazard"],
    departmentType: "electricity_distribution",
  },
  {
    id: "public_toilets",
    label: { en: "Public toilets and sanitation", kn: "ಸಾರ್ವಜನಿಕ ಶೌಚಾಲಯ", te: "పబ్లిక్ టాయిలెట్లు", hi: "सार्वजनिक शौचालय" },
    description: "Dirty, locked, broken or non-functional public toilets, no water in toilets, missing toilets in public areas.",
    subcategories: [
      { id: "unclean", label: "Unclean toilet" },
      { id: "non_functional", label: "Locked or not working" },
    ],
    keywords: {
      en: ["toilet", "toilets", "washroom", "urinal", "restroom", "sanitation"],
      kn: ["ಶೌಚಾಲಯ"],
      te: ["టాయిలెట్", "మరుగుదొడ్డి"],
      hi: ["शौचालय", "टॉयलेट"],
    },
    required: ["location"],
    recommended: ["landmark"],
    impliedSignals: ["health_risk"],
    departmentType: "municipal_corporation",
  },
  {
    id: "parks",
    label: { en: "Parks and playgrounds", kn: "ಉದ್ಯಾನ ಮತ್ತು ಆಟದ ಮೈದಾನ", te: "పార్కులు మరియు ఆట స్థలాలు", hi: "पार्क और खेल के मैदान" },
    description: "Broken play equipment, unmaintained parks, fallen trees in parks, locked or unsafe playgrounds.",
    subcategories: [
      { id: "equipment", label: "Broken play equipment" },
      { id: "maintenance", label: "Poor maintenance" },
      { id: "fallen_tree", label: "Fallen tree or branch" },
    ],
    keywords: {
      en: ["park", "playground", "swing", "slide", "garden", "fallen tree"],
      kn: ["ಉದ್ಯಾನ", "ಪಾರ್ಕ್", "ಆಟದ ಮೈದಾನ"],
      te: ["పార్క్", "ఆట స్థలం", "తోట"],
      hi: ["पार्क", "बगीचा", "खेल का मैदान", "झूला"],
    },
    required: ["location"],
    recommended: ["landmark"],
    departmentType: "municipal_corporation",
  },
  {
    id: "public_buildings",
    label: { en: "Public buildings and facilities", kn: "ಸಾರ್ವಜನಿಕ ಕಟ್ಟಡಗಳು", te: "ప్రభుత్వ భవనాలు", hi: "सार्वजनिक भवन और सुविधाएं" },
    description: "Damaged government schools, hospitals, bus shelters, markets, community halls or other public buildings.",
    subcategories: [
      { id: "bus_shelter", label: "Bus shelter" },
      { id: "school", label: "Government school building" },
      { id: "other_building", label: "Other public building" },
    ],
    keywords: {
      en: ["bus stop", "bus shelter", "government school", "hospital", "community hall", "market", "building"],
      kn: ["ಬಸ್ ನಿಲ್ದಾಣ", "ಸರ್ಕಾರಿ ಶಾಲೆ", "ಆಸ್ಪತ್ರೆ", "ಕಟ್ಟಡ"],
      te: ["బస్ స్టాప్", "ప్రభుత్వ పాఠశాల", "ఆసుపత్రి", "భవనం"],
      hi: ["बस स्टॉप", "सरकारी स्कूल", "अस्पताल", "भवन", "इमारत"],
    },
    required: ["location"],
    recommended: ["landmark"],
    departmentType: null,
  },
  {
    id: "accessibility",
    label: { en: "Accessibility infrastructure", kn: "ಪ್ರವೇಶಸಾಧ್ಯತೆ ಮೂಲಸೌಕರ್ಯ", te: "అందుబాటు మౌలిక సదుపాయాలు", hi: "सुगम्यता ढांचा" },
    description: "Missing ramps, broken tactile paving, inaccessible public spaces for wheelchair users, elderly or people with disabilities.",
    subcategories: [
      { id: "ramp", label: "Missing or broken ramp" },
      { id: "tactile", label: "Tactile paving" },
      { id: "inaccessible_facility", label: "Inaccessible facility" },
    ],
    keywords: {
      en: ["ramp", "wheelchair", "disabled", "disability", "accessible", "tactile", "elderly"],
      kn: ["ರ‍್ಯಾಂಪ್", "ಗಾಲಿಕುರ್ಚಿ", "ಅಂಗವಿಕಲ"],
      te: ["ర్యాంప్", "వీల్‌చైర్", "దివ్యాంగులు"],
      hi: ["रैंप", "व्हीलचेयर", "दिव्यांग", "विकलांग"],
    },
    required: ["location"],
    recommended: ["landmark"],
    impliedSignals: ["vulnerable_people_affected", "blocks_access"],
    departmentType: "municipal_corporation",
  },
  {
    id: "other",
    label: { en: "Other public infrastructure", kn: "ಇತರೆ ಸಾರ್ವಜನಿಕ ಮೂಲಸೌಕರ್ಯ", te: "ఇతర ప్రజా మౌలిక సదుపాయాలు", hi: "अन्य सार्वजनिक ढांचा" },
    description: "Any other problem with public infrastructure or civic services not covered above.",
    subcategories: [],
    keywords: {},
    required: ["location"],
    recommended: ["landmark"],
    departmentType: null,
  },
];

export const CATEGORY_IDS = CATEGORIES.map((c) => c.id) as [string, ...string[]];

export function getCategory(id: string | null | undefined): CategoryDefinition | undefined {
  return CATEGORIES.find((c) => c.id === id);
}

/** Clarification question templates, per field and language. Short and natural on purpose. */
export const CLARIFICATION_TEMPLATES: Record<FactField | "category", Localized> = {
  location: {
    en: "Which area or street is this in?",
    kn: "ಇದು ಯಾವ ಪ್ರದೇಶ ಅಥವಾ ರಸ್ತೆಯಲ್ಲಿದೆ?",
    te: "ఇది ఏ ప్రాంతం లేదా వీధిలో ఉంది?",
    hi: "यह किस इलाके या सड़क पर है?",
  },
  landmark: {
    en: "Is there a nearby landmark?",
    kn: "ಹತ್ತಿರದಲ್ಲಿ ಯಾವುದಾದರೂ ಗುರುತಿನ ಸ್ಥಳ ಇದೆಯೇ?",
    te: "దగ్గరలో ఏదైనా గుర్తింపు ప్రదేశం ఉందా?",
    hi: "पास में कोई जानी-पहचानी जगह है?",
  },
  duration: {
    en: "How long has this been happening?",
    kn: "ಈ ಸಮಸ್ಯೆ ಎಷ್ಟು ದಿನಗಳಿಂದ ಇದೆ?",
    te: "ఈ సమస్య ఎన్ని రోజులుగా ఉంది?",
    hi: "यह समस्या कब से है?",
  },
  observed_date: {
    en: "When did you notice it?",
    kn: "ಇದನ್ನು ನೀವು ಯಾವಾಗ ಗಮನಿಸಿದಿರಿ?",
    te: "మీరు దీన్ని ఎప్పుడు గమనించారు?",
    hi: "आपने इसे कब देखा?",
  },
  frequency: {
    en: "Does this happen all the time or only sometimes?",
    kn: "ಇದು ಯಾವಾಗಲೂ ಆಗುತ್ತದೆಯೇ ಅಥವಾ ಕೆಲವೊಮ್ಮೆ ಮಾತ್ರವೇ?",
    te: "ఇది ఎప్పుడూ జరుగుతుందా లేక అప్పుడప్పుడు మాత్రమేనా?",
    hi: "क्या यह हमेशा होता है या कभी-कभी?",
  },
  reported_impact: {
    en: "How is this affecting people?",
    kn: "ಇದು ಜನರ ಮೇಲೆ ಹೇಗೆ ಪರಿಣಾಮ ಬೀರುತ್ತಿದೆ?",
    te: "ఇది ప్రజలపై ఎలా ప్రభావం చూపుతోంది?",
    hi: "इससे लोगों को क्या परेशानी हो रही है?",
  },
  category: {
    en: "What kind of problem is it?",
    kn: "ಇದು ಯಾವ ರೀತಿಯ ಸಮಸ್ಯೆ?",
    te: "ఇది ఏ రకమైన సమస్య?",
    hi: "यह किस तरह की समस्या है?",
  },
};
