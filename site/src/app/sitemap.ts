import type { MetadataRoute } from "next";
import { blog, source } from "@/lib/source";
import { SITE_CONFIG } from "@/lib/constants";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = SITE_CONFIG.url;

  // A date is given only where the page knows when it last changed: a blog
  // post's frontmatter `date`. Search engines use a sitemap's dates only while
  // they prove accurate, and a build-time stamp on every page would teach
  // them to ignore all of them.
  const routes: MetadataRoute.Sitemap = [
    {
      url: baseUrl,
      changeFrequency: "weekly",
      priority: 1,
    },
    {
      url: `${baseUrl}/llms.txt`,
      changeFrequency: "weekly",
      priority: 0.3,
    },
    {
      url: `${baseUrl}/privacy`,
      changeFrequency: "yearly",
      priority: 0.3,
    },
  ];

  // Every static page outside the docs; a test fails when a new one is missing here.
  for (const path of [
    "/pricing",
    "/contact-sales",
    "/compare/claude-managed-agents",
    "/about",
    "/download",
    "/blog",
    "/releases",
  ]) {
    routes.push({
      url: `${baseUrl}${path}`,
      changeFrequency: "weekly",
      priority: 0.8,
    });
  }

  for (const page of source.getPages()) {
    routes.push({
      url: `${baseUrl}${page.url}`,
      changeFrequency: "weekly",
      priority: 0.7,
    });
  }

  for (const page of blog.getPages()) {
    routes.push({
      url: `${baseUrl}${page.url}`,
      lastModified: new Date(page.data.date),
      changeFrequency: "monthly",
      priority: 0.6,
    });
  }

  return routes;
}
