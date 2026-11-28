import type { Lang } from "@/lib/languages";

/** Example descriptions shown on the report screen. Clearly presented as examples, never as real reports. */
export const EXAMPLES: Array<{ lang: Lang; text: string }> = [
  { lang: "kn", text: "ನಮ್ಮ ರಸ್ತೆಯಲ್ಲಿ ತುಂಬಾ ಗುಂಡಿಗಳಿವೆ. ಮಳೆ ಬಂದಾಗ ನೀರು ನಿಂತುಕೊಳ್ಳುತ್ತದೆ." },
  { lang: "te", text: "మెట్రో స్టేషన్ దగ్గర మ్యాన్‌హోల్ మూత లేదు. రాత్రి పూట చాలా ప్రమాదకరంగా ఉంది." },
  { lang: "hi", text: "हमारी गली में दो हफ्ते से कचरा नहीं उठाया गया, बदबू और मच्छर बहुत हैं।" },
  { lang: "en", text: "Exposed wires are hanging from the electric pole near the bus stop. Children walk past it every day." },
];
