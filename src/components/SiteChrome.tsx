"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { useApp } from "./AppProvider";
import { Logo } from "./Logo";
import { LanguageSelect, ThemeCycle, ThemeToggle } from "./Controls";
import type { MessageKey } from "@/lib/i18n/messages";

const NAV: Array<{ href: string; key: MessageKey }> = [
  { href: "/", key: "nav.report" },
  { href: "/complaints", key: "nav.complaints" },
  { href: "/how-it-works", key: "nav.how" },
  { href: "/settings", key: "nav.settings" },
];

function isActive(path: string, href: string) {
  return href === "/" ? path === "/" : path.startsWith(href);
}

export function SiteHeader() {
  const { t, status } = useApp();
  const path = usePathname();
  // The menu belongs to the page it was opened on, so navigating closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === path;
  const setOpen = (fn: (o: boolean) => boolean) => setOpenOn(fn(open) ? path : null);

  return (
    <header className="site-header">
      <a className="skip-link" href="#main">{t("skip")}</a>
      <div className="container">
        <Link href="/" aria-label="Boloza — home" className="row" style={{ textDecoration: "none" }}>
          <Logo height={22} />
        </Link>
        <nav className="nav" aria-label="Main">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} aria-current={isActive(path, n.href) ? "page" : undefined}>
              {t(n.key)}
            </Link>
          ))}
        </nav>
        <div className="header-tools">
          {status.demo && (
            <Link href="/how-it-works#demo" className="demo-badge" title={t("demo.explain")}>
              {t("demo.badge")}
            </Link>
          )}
          <LanguageSelect compact id="lang-header" />
          <ThemeCycle />
        </div>
        <button
          type="button"
          className="icon-btn menu-button"
          aria-expanded={open}
          aria-controls="mobile-menu"
          aria-label={open ? t("nav.close") : t("nav.menu")}
          onClick={() => setOpen((o) => !o)}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
            {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
          </svg>
        </button>
      </div>
      {open && (
        <div id="mobile-menu" className="mobile-menu">
          <nav aria-label="Main">
            {NAV.map((n) => (
              <Link key={n.href} href={n.href} aria-current={isActive(path, n.href) ? "page" : undefined}>
                {t(n.key)}
              </Link>
            ))}
          </nav>
          <div className="row">
            <LanguageSelect compact id="lang-mobile" />
            <ThemeToggle />
          </div>
          {status.demo && <p className="meta" style={{ marginTop: 14 }}><span className="demo-badge">{t("demo.badge")}</span> {t("demo.explain")}</p>}
        </div>
      )}
    </header>
  );
}

export function SiteFooter() {
  const { t } = useApp();
  return (
    <footer className="site-footer">
      <div className="container">
        <Logo height={16} />
        <p className="meta">{t("footer.tagline")} {t("footer.disclaimer")}</p>
        <div className="footer-links">
          <Link href="/how-it-works">{t("nav.how")}</Link>
          <Link href="/how-it-works#privacy">{t("privacy.title")}</Link>
          <Link href="/settings">{t("nav.settings")}</Link>
        </div>
      </div>
    </footer>
  );
}
