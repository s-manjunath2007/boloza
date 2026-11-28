import type { HazardSignal } from "@/lib/taxonomy/categories";
import type { Lang } from "@/lib/languages";

/** Keyword cues the rule-based engine uses to spot hazard signals. Lowercase substrings. */
export const SIGNAL_KEYWORDS: Record<HazardSignal, Partial<Record<Lang, string[]>>> = {
  electrical_hazard: {
    en: ["live wire", "exposed wire", "hanging wire", "sparking", "electric shock", "shock"],
    kn: ["ವಿದ್ಯುತ್ ತಂತಿ", "ಶಾಕ್", "ಕಿಡಿ"],
    te: ["కరెంట్ తీగ", "షాక్", "నిప్పురవ్వ"],
    hi: ["करंट", "खुले तार", "लटकते तार", "चिंगारी"],
  },
  open_pit_or_manhole: {
    en: ["open manhole", "uncovered", "no cover", "open pit", "deep hole"],
    kn: ["ತೆರೆದ ಮ್ಯಾನ್‌ಹೋಲ್", "ಮುಚ್ಚಳ ಇಲ್ಲ"],
    te: ["మూత లేదు", "తెరిచిన మ్యాన్‌హోల్"],
    hi: ["खुला मैनहोल", "ढक्कन नहीं", "ढक्कन गायब"],
  },
  injury_reported: {
    en: ["injured", "injury", "fell down", "got hurt", "broke his", "broke her"],
    kn: ["ಗಾಯ", "ಬಿದ್ದು"],
    te: ["గాయ", "పడిపోయ"],
    hi: ["घायल", "चोट", "गिर गए", "गिर गया", "गिर गई"],
  },
  accident_reported: {
    en: ["accident", "accidents", "crash"],
    kn: ["ಅಪಘಾತ"],
    te: ["ప్రమాదం", "ప్రమాదాలు"],
    hi: ["दुर्घटना", "हादसा", "एक्सीडेंट"],
  },
  traffic_obstruction: {
    en: ["traffic jam", "blocking traffic", "blocks traffic", "vehicles cannot"],
    kn: ["ಟ್ರಾಫಿಕ್ ಜಾಮ್", "ವಾಹನ ಸಂಚಾರಕ್ಕೆ ತೊಂದರೆ"],
    te: ["ట్రాఫిక్ జామ్", "వాహనాలకు ఇబ్బంది"],
    hi: ["जाम", "गाड़ियां नहीं"],
  },
  health_risk: {
    en: ["mosquito", "mosquitoes", "smell", "stink", "disease", "dengue", "malaria"],
    kn: ["ಸೊಳ್ಳೆ", "ವಾಸನೆ", "ರೋಗ"],
    te: ["దోమ", "దుర్వాసన", "వ్యాధి"],
    hi: ["मच्छर", "बदबू", "बीमारी", "डेंगू"],
  },
  water_wastage: {
    en: ["wasting water", "water is wasted", "water wastage", "leaking"],
    kn: ["ನೀರು ಪೋಲು", "ಸೋರುತ್ತಿದೆ"],
    te: ["నీరు వృథా", "లీక్ అవుతోంది"],
    hi: ["पानी बर्बाद", "पानी बह रहा"],
  },
  vulnerable_people_affected: {
    en: ["children", "kids", "school", "elderly", "old people", "senior citizens", "pregnant", "wheelchair"],
    kn: ["ಮಕ್ಕಳು", "ಶಾಲೆ", "ವೃದ್ಧ", "ಹಿರಿಯ"],
    te: ["పిల్లలు", "పాఠశాల", "వృద్ధ"],
    hi: ["बच्चे", "स्कूल", "बुजुर्ग"],
  },
  blocks_access: {
    en: ["cannot walk", "can't walk", "no way to walk", "blocked the way", "cannot pass"],
    kn: ["ನಡೆಯಲು ಆಗುತ್ತಿಲ್ಲ"],
    te: ["నడవలేము", "నడవడానికి వీలు లేదు"],
    hi: ["चल नहीं सकते", "रास्ता बंद"],
  },
  poor_visibility_at_night: {
    en: ["dark at night", "pitch dark", "completely dark", "no light at night"],
    kn: ["ಕತ್ತಲೆ"],
    te: ["చీకటి"],
    hi: ["अंधेरा"],
  },
  flooding: {
    en: ["flood", "waterlogged", "water logging", "waterlogging", "water stagnates", "stagnant water", "water collects"],
    kn: ["ನೀರು ನಿಂತು", "ನೀರು ನಿಲ್ಲುತ್ತದೆ", "ಪ್ರವಾಹ"],
    te: ["నీరు నిలిచి", "నీళ్లు నిలుస్తాయి", "నీళ్లు నిలిచి", "వరద"],
    hi: ["पानी भर", "जलभराव", "बाढ़", "पानी जमा"],
  },
};
