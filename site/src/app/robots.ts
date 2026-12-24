import type { MetadataRoute } from "next";
import { SITE_CONFIG } from "@/lib/constants";

// Required for static export
export const dynamic = "force-static";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        // /_next/ stays crawlable: it holds the CSS, scripts and fonts every
        // page loads, and a crawler that can't fetch them renders the page
        // unstyled and may judge it broken.
        disallow: ["/api/"],
      },
    ],
    sitemap: `${SITE_CONFIG.url}/sitemap.xml`,
  };
}
