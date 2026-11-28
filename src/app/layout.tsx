import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { Instrument_Sans, Noto_Sans_Devanagari, Noto_Sans_Kannada, Noto_Sans_Telugu } from "next/font/google";
import { AppProvider, LANG_COOKIE } from "@/components/AppProvider";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { publicStatus } from "@/lib/config";
import { isLangChoice, type LangChoice } from "@/lib/languages";
import "./globals.css";

const instrument = Instrument_Sans({ subsets: ["latin"], variable: "--font-instrument", display: "swap" });
// Indic fonts are split by unicode-range, so a browser only downloads a script when it's on screen.
const notoKn = Noto_Sans_Kannada({ subsets: ["kannada"], variable: "--font-noto-kn", display: "swap", preload: false, weight: ["400", "500", "600"] });
const notoTe = Noto_Sans_Telugu({ subsets: ["telugu"], variable: "--font-noto-te", display: "swap", preload: false, weight: ["400", "500", "600"] });
const notoDeva = Noto_Sans_Devanagari({ subsets: ["devanagari"], variable: "--font-noto-deva", display: "swap", preload: false, weight: ["400", "500", "600"] });

export const metadata: Metadata = {
  title: { default: "Boloza — report public problems in your language", template: "%s · Boloza" },
  description: "Describe a public infrastructure problem by voice or text in Kannada, Telugu, Hindi or English. Boloza turns it into a clear, structured complaint.",
  icons: {
    icon: [{ url: "/brand/favicon-48.png", sizes: "48x48" }, { url: "/brand/icon-192.png", sizes: "192x192" }],
    apple: "/brand/apple-icon.png",
  },
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f7f5" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0b0a" },
  ],
};

// Light is the default. Applies a saved choice (dark, or follow the system) before first paint.
const themeScript = `try{var t=localStorage.getItem("bz_theme");if(t==="dark")document.documentElement.setAttribute("data-theme","dark");else if(t==="system")document.documentElement.removeAttribute("data-theme")}catch(e){}`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const raw = jar.get(LANG_COOKIE)?.value;
  const choice: LangChoice = isLangChoice(raw) ? raw : "auto";
  const htmlLang = choice === "auto" ? "en" : choice;

  return (
    <html lang={htmlLang} data-theme="light" className={`${instrument.variable} ${notoKn.variable} ${notoTe.variable} ${notoDeva.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <AppProvider initialChoice={choice} status={publicStatus()}>
          <SiteHeader />
          <main id="main" tabIndex={-1}>{children}</main>
          <SiteFooter />
        </AppProvider>
      </body>
    </html>
  );
}
