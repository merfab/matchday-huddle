import type { Metadata } from "next";
import { Inter } from "next/font/google";
import Link from "next/link";

import { ChatDock } from "@/components/ChatDock";
import { JsonLd } from "@/components/JsonLd";
import { Navbar } from "@/components/Navbar";
import { PageContextProvider } from "@/lib/PageContext";
import { SITE_URL } from "@/lib/siteUrl";

import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const SITE_NAME = "Matchday Huddle";
const DESCRIPTION =
  "Live tables, fixtures, match centre, news and FPL for the Premier League, La Liga, Bundesliga, Serie A, Ligue 1 and the Champions League.";

export const metadata: Metadata = {
  metadataBase: SITE_URL,
  // Relative, so every page names its own address without the query string.
  alternates: { canonical: "./" },
  title: { default: SITE_NAME, template: `%s | ${SITE_NAME}` },
  description: DESCRIPTION,
  openGraph: { siteName: SITE_NAME, type: "website" },
  twitter: { card: "summary_large_image" },
  // The home-screen name and status bar colour on iPhones.
  appleWebApp: { title: "Matchday", statusBarStyle: "black" },
  // Next only writes the newer "mobile-web-app-capable"; iPhones are reported to ignore
  // statusBarStyle without this one.
  other: { "apple-mobile-web-app-capable": "yes" },
};

const SITE = { name: SITE_NAME, url: SITE_URL.href };
// The name and logo Google shows beside our pages. On every page because "/" only redirects.
const SITE_DATA = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebSite", ...SITE },
    {
      "@type": "Organization",
      ...SITE,
      logo: new URL("/icon-512.png", SITE_URL).href,
    },
  ],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="app-shell min-h-screen text-white font-sans antialiased">
        <JsonLd data={SITE_DATA} />
        <PageContextProvider>
          <Navbar />
          {/* Keeps the footer below the fold so late-loading content can't shift it. */}
          <main className="min-h-screen p-4 lg:p-6">{children}</main>
          <footer className="mt-8 border-t border-white/5 px-4 py-6 lg:px-6 lg:pb-24">
            <div className="max-w-360 mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-400">
              <span>© 2026 Matchday Huddle. All rights reserved.</span>
              <Link
                href="/worldcup"
                className="whitespace-nowrap hover:text-slate-300 transition underline underline-offset-2"
              >
                World Cup
              </Link>
              <span className="text-center">
                Match data provided by{" "}
                <a
                  href="https://www.football-data.org"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-slate-300 transition underline underline-offset-2"
                >
                  football-data.org
                </a>{" "}
                · News from BBC Sport, ESPN, The Guardian, Sky Sports
              </span>
            </div>
          </footer>
          <ChatDock />
        </PageContextProvider>
      </body>
    </html>
  );
}
