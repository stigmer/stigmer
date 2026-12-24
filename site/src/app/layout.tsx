import type { Metadata, Viewport } from "next";
import { SITE_CONFIG } from "@/lib/constants";
import { SITE_OG_IMAGE } from "@/lib/page-metadata";
import { fontVariables } from "./fonts";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Dark-only site: one theme color regardless of the OS preference, and the
  // browser told the page is dark, so the scrollbars and controls it draws
  // itself (the page's own bar, the docs sidebar's, native inputs) come out
  // dark on Windows and Linux from the first paint (stigmer#3701).
  themeColor: "#0a0a0a",
  colorScheme: "dark",
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_CONFIG.url),
  title: {
    default: `${SITE_CONFIG.name} — ${SITE_CONFIG.headline}`,
    template: `%s | ${SITE_CONFIG.name}`,
  },
  description: SITE_CONFIG.description,
  authors: [{ name: "Stigmer Team" }],
  creator: SITE_CONFIG.name,
  publisher: SITE_CONFIG.name,
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon.ico", sizes: "32x32" },
      { url: "/favicon-16x16.png", sizes: "16x16", type: "image/png" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  openGraph: {
    type: "website",
    locale: "en_US",
    url: SITE_CONFIG.url,
    title: `${SITE_CONFIG.name} — ${SITE_CONFIG.headline}`,
    description: SITE_CONFIG.description,
    siteName: SITE_CONFIG.name,
    images: [SITE_OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: `${SITE_CONFIG.name} — ${SITE_CONFIG.headline}`,
    description: SITE_CONFIG.description,
    images: [SITE_OG_IMAGE.url],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  // Proves to Google Search Console that stigmer.ai is ours (a URL-prefix
  // property for https://stigmer.ai/). The token is public by design: Google
  // reads it from the page source. Bing Webmaster Tools imports the verified
  // property, so it needs no tag of its own.
  verification: {
    google: "3pJDl_A2xdiTn8WOpnxZPZoxEhJSWQ6tJpaJA3CLFpE",
  },
  other: {
    "github:repository": SITE_CONFIG.githubUrl,
    "license": SITE_CONFIG.copyright.license,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const structuredData = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE_CONFIG.url}/#organization`,
        "name": SITE_CONFIG.name,
        "url": SITE_CONFIG.url,
        "logo": {
          "@type": "ImageObject",
          "url": `${SITE_CONFIG.url}${SITE_OG_IMAGE.url}`,
        },
        "sameAs": [SITE_CONFIG.githubUrl],
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_CONFIG.url}/#software`,
        "name": SITE_CONFIG.name,
        "applicationCategory": "DeveloperApplication",
        "operatingSystem": "Linux, macOS, Windows",
        "offers": {
          "@type": "Offer",
          "price": "0",
          "priceCurrency": "USD",
        },
        "description": SITE_CONFIG.description,
        "url": SITE_CONFIG.url,
        "downloadUrl": SITE_CONFIG.githubUrl,
        "softwareVersion": "latest",
        "license": `https://www.apache.org/licenses/LICENSE-2.0`,
        "author": {
          "@id": `${SITE_CONFIG.url}/#organization`,
        },
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_CONFIG.url}/#website`,
        "url": SITE_CONFIG.url,
        "name": SITE_CONFIG.name,
        "description": SITE_CONFIG.description,
        "publisher": {
          "@id": `${SITE_CONFIG.url}/#organization`,
        },
      },
    ],
  };

  return (
    // Dark-only site: the class is a build-time fact. No theme provider
    // mounts anywhere (docs RootProvider passes `theme.enabled: false`), so
    // nothing ever mutates <html> on the client — no hydration suppression
    // needed. Vendor stylesheets key their dark tokens off this class.
    // The font variables sit here too, on the root, where globals.css and the
    // product theme resolve their font stacks (the console's place since
    // stigmer#2829).
    <html lang="en" className={`dark ${fontVariables}`}>
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
        />
      </head>
      <body className="font-sans min-h-screen">
        {children}
      </body>
    </html>
  );
}
