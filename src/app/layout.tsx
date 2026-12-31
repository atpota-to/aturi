import type { Metadata, Viewport } from "next";
import { Analytics } from "@vercel/analytics/next";
import { AtprotoSessionProvider } from "@/components/AtprotoSessionProvider";
import { PreferencesProvider } from "@/components/PreferencesProvider";
import { PreferredClientsProvider } from "@/components/PreferredClientsProvider";
import { KeyboardShortcutsProvider } from "@/components/KeyboardShortcutsProvider";
import Footer from "@/components/Footer";
import PageTransition from "@/components/PageTransition";
import ThemeSync from "@/components/ThemeSync";
import ColorSchemeSync from "@/components/ColorSchemeSync";
import AutoRedirectSync from "@/components/AutoRedirectSync";
import WhatsNewModal from "@/components/whatsnew/WhatsNewModal";
import FontScaleSync from "@/components/FontScaleSync";
import A11ySync from "@/components/A11ySync";
import KeyChipPress from "@/components/KeyChipPress";
import PhoneSearchHost from "@/components/explore/PhoneSearchSheet";
import RelationshipHost from "@/components/explore/relationship/RelationshipHost";
import { DEFAULT_THEME, THEME_INIT_SCRIPT } from "@/lib/theme";
import {
  COLOR_SCHEME_INIT_SCRIPT,
  DEFAULT_COLOR_SCHEME,
} from "@/lib/colorScheme";
import { FONT_SCALE_INIT_SCRIPT } from "@/lib/fontScale";
import { A11Y_INIT_SCRIPT } from "@/lib/a11y";
import { getSiteUrl } from "@/lib/config";
import { APP_STORE_ID } from "@/lib/appStore";
import { buildSiteJsonLd } from "@/lib/structuredData";
import { serializeJsonLd } from "@/utils/sanitize";
import "./globals.css";
// Field Notes styles, one sheet per surface. Loaded after globals.css so a
// surface's rules win over the shared base at equal specificity.
import "@/styles/fieldnotes/chrome.css";
import "@/styles/fieldnotes/home.css";
import "@/styles/fieldnotes/explore.css";
// The folder tabs, before the surfaces that place them (explorer, account).
import "@/styles/fieldnotes/tabs.css";
import "@/styles/fieldnotes/explorer.css";
import "@/styles/fieldnotes/record.css";
import "@/styles/fieldnotes/link.css";
import "@/styles/fieldnotes/content.css";
import "@/styles/fieldnotes/landing.css";
import "@/styles/fieldnotes/account.css";
import "@/styles/fieldnotes/graph.css";
import "@/styles/fieldnotes/relationship.css";
import "@/styles/fieldnotes/network.css";
import "@/styles/fieldnotes/tools.css";
import "@/styles/fieldnotes/tool-pages.css";
// Motion shared across surfaces, last so it can restate their transitions.
import "@/styles/fieldnotes/motion.css";

export const metadata: Metadata = {
  title: "aturi.to: Tour the Atmosphere",
  description: "Travel between clients with the browser extension, share universal Atmosphere links, and explore any account's PDS data.",
  // Use the deploy's actual origin (testing.aturi.to on staging, a preview
  // URL on Vercel previews) so OG image URLs resolve against THIS deploy
  // and not production. Without this, embeds on staging would render
  // whatever OG image production happened to have built.
  metadataBase: new URL(getSiteUrl()),
  // A relative canonical resolves against metadataBase *and the current
  // route*, so every page canonicalizes to itself rather than to the origin.
  // Routes that need a different target — the profile and record pages, which
  // canonicalize the handle spelling onto the DID one — set their own and
  // override this.
  alternates: { canonical: './' },
  manifest: '/site.webmanifest',
  openGraph: {
    title: "aturi.to: Tour the Atmosphere",
    description: "Travel between clients with the browser extension, share universal Atmosphere links, and explore any account's PDS data.",
    type: "website",
    images: [
      {
        url: '/og-images/aturi-home.png',
        width: 1200,
        height: 630,
        alt: 'aturi.to: jump between clients, share universal links, browse any PDS',
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "aturi.to: Tour the Atmosphere",
    description: "Travel between clients with the browser extension, share universal Atmosphere links, and explore any account's PDS data.",
    images: ['/og-images/aturi-home.png'],
  },
  // Safari's Smart App Banner on iPhone and iPad: a strip at the top of the
  // page that offers the Aturi app with one tap, or Open once it is
  // installed (Safari works out which). Safari draws and dismisses it itself;
  // other browsers ignore the tag. Only once the App Store listing's id is
  // configured (src/lib/appStore.ts).
  ...(APP_STORE_ID ? { itunes: { appId: APP_STORE_ID } } : {}),
};

/**
 * `viewportFit: 'cover'` lets the page run under the iPhone's home indicator
 * and rounded corners, which is the only way iOS will report how much of the
 * screen they take: without it every `env(safe-area-inset-*)` reads 0.
 *
 * The phone toolbar needs that number. It sits on the bottom edge and pads
 * itself by `env(safe-area-inset-bottom)` (chrome.css, Phone toolbar), and
 * in a home-screen install there is no Safari toolbar under it to lift it
 * clear of the home indicator, so without the inset it sat under the bar.
 *
 * Width and scale restate Next's defaults, which a `viewport` export
 * replaces rather than extends. The sides are put back inside the safe area
 * on <body> (globals.css), so landscape keeps the inset Safari used to add.
 */
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      data-theme={DEFAULT_THEME}
      data-scheme={DEFAULT_COLOR_SCHEME}
      suppressHydrationWarning
    >
      <head>
        {/* Apple TN3156 requires an `application/activity+json` link element
            on social-network post pages for rich previews in Messages. It
            asks only for a link with that type, "as described in" the
            ActivityPub spec, whose own example is rel="alternate". Bluesky's
            bskyweb template emits one with no rel and an empty href, as did
            this one, but React 19 never matched a rel-less <link> in <head>
            to the server's copy, with or without the href (checked against
            the dev server's diff), so it threw the whole page away and
            rendered it again in the browser on every load (error #418).
            With a rel it hydrates. No href: React drops an empty one on the
            server anyway. */}
        <link rel="alternate" type="application/activity+json" />
        {/* Apply the saved theme before first paint to avoid a dark/light
            flash on cold loads. The script reads from localStorage and sets
            data-theme on <html> synchronously. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {/* Same idea for the color scheme (the hue family each theme is
            painted in). Preferences are the source of truth and sync to the
            PDS, but they aren't readable until React mounts — this reads the
            localStorage cache ColorSchemeSync keeps current so a cold load
            doesn't paint the default palette first. */}
        <script dangerouslySetInnerHTML={{ __html: COLOR_SCHEME_INIT_SCRIPT }} />
        {/* Apply the saved font scale before first paint to avoid a reflow
            on cold loads. Reads from localStorage and sets the root
            font-size on <html> synchronously; "default" resolves to the
            same 16px the CSS already sets, so the baseline is unchanged. */}
        <script dangerouslySetInnerHTML={{ __html: FONT_SCALE_INIT_SCRIPT }} />
        {/* Apply saved reduce-motion / high-contrast choices before first
            paint so cold loads don't flash the motion background or a
            low-contrast palette. Each falls back to the matching OS
            preference when the user hasn't chosen explicitly. */}
        <script dangerouslySetInnerHTML={{ __html: A11Y_INIT_SCRIPT }} />
      </head>
      <body>
        {/* The first stop for keyboard users: past the bar's links and
            fields to the page itself. Off screen until focused (chrome.css);
            the target is drawn at the end of <Header>. */}
        <a href="#main-content" className="fn-skip-link">
          Skip to content
        </a>
        {/* Site-level identity for machine readers: who runs this, what the
            site is, what the software does. Record and profile pages add
            their own more specific JSON-LD alongside it. */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(buildSiteJsonLd()) }}
        />
        <ThemeSync />
        <FontScaleSync />
        <A11ySync />
        <KeyChipPress />
        <AtprotoSessionProvider>
          <PreferencesProvider>
            {/* The account's public preferred-clients declaration, which
                auto-redirect follows where no favorite is set. */}
            <PreferredClientsProvider>
              <ColorSchemeSync />
              {/* Keeps the pre-paint auto-redirect cache in step with the
                  synced preference, so the next waypoint page can decide
                  before it paints. */}
              <AutoRedirectSync />
              {/* Self-triggering: decides once, after preferences settle, and
                  renders nothing for a reader who is already caught up. */}
              <WhatsNewModal />
              <KeyboardShortcutsProvider>
                <PageTransition>
                  {/* Above the footer (z 1), not just the motion background
                      (z 0): the explorer's chrome bar is fixed inside <main>
                      and overlaps the footer near the end of a page. At equal
                      z-index the footer would win on DOM order and swallow
                      clicks meant for the bar. */}
                  <main style={{ position: 'relative', zIndex: 2 }}>{children}</main>
                </PageTransition>
                {/* The phone toolbar's search sheet. Here rather than in the
                    toolbar, which belongs to a page: the sheet stays up through
                    a navigation it started and fades out over the next page. */}
                <PhoneSearchHost />
                {/* The relationship explorer, which any page can open by its
                    hash (components/explore/relationship/open.ts). */}
                <RelationshipHost />
              </KeyboardShortcutsProvider>
            </PreferredClientsProvider>
          </PreferencesProvider>
        </AtprotoSessionProvider>
        <Footer />
        <Analytics />
      </body>
    </html>
  );
}
