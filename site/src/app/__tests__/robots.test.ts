/**
 * robots.txt lets every crawler read the site, its page assets included.
 *
 * /_next/ holds the CSS, scripts and fonts every page loads. A crawler that
 * can't fetch them sees the page unstyled, and Google reports that as a
 * problem with the page, so it is never disallowed. The sitemap is named so
 * a crawler finds every page from robots.txt alone.
 */
import { describe, expect, it } from "vitest";
import { SITE_CONFIG } from "@/lib/constants";
import robots from "../robots";

describe("robots", () => {
  const result = robots();
  const rules = Array.isArray(result.rules) ? result.rules : [result.rules];

  it("allows every crawler the whole site, page assets included", () => {
    expect(rules).toHaveLength(1);
    const [rule] = rules;
    expect(rule.userAgent).toBe("*");
    expect(rule.allow).toBe("/");
    expect([rule.disallow].flat()).not.toContain("/_next/");
  });

  it("names the sitemap", () => {
    expect(result.sitemap).toBe(`${SITE_CONFIG.url}/sitemap.xml`);
  });
});
