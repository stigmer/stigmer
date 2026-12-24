import {
  defineDocs,
  defineCollections,
  defineConfig,
  frontmatterSchema,
} from "fumadocs-mdx/config";
import { z } from "zod";
import remarkMermaid from "./src/lib/remark-mermaid";
import remarkSnippetSetup from "./src/lib/remark-snippet-setup";
import { CODE_HIGHLIGHT } from "./src/lib/code-highlight";

export const docs = defineDocs({
  dir: "../docs",
  docs: {
    files: ["**/*.mdx", "!_archive/**"],
    schema: frontmatterSchema.extend({
      // Landing pages set `hero: true` to render their own header (a <Hero>
      // in the MDX body) instead of the default DocsTitle/DocsDescription row
      // — same per-page layout-control idiom as Fumadocs' built-in `full`.
      // Consumed in app/docs/[[...slug]]/page.tsx.
      hero: z.boolean().optional(),
      // A page whose title is one of Stigmer's terms ("Approval Flows") can
      // set `searchTitle` to the words a developer searches with ("Human
      // approval for AI agent tool calls"). It becomes the page's <title> and
      // link preview only; the heading, sidebar, search and llms.txt keep
      // `title`. Consumed in app/docs/[[...slug]]/page.tsx.
      searchTitle: z.string().optional(),
    }),
  },
  meta: {
    files: ["**/meta.json", "!_archive/**"],
  },
});

export const blogPosts = defineCollections({
  type: "doc",
  dir: "../blog",
  schema: frontmatterSchema.extend({
    author: z.string().optional(),
    date: z.string().date().or(z.date()),
    github: z.string().optional(),
  }),
});

export default defineConfig({
  mdxOptions: {
    remarkPlugins: (plugins) => [remarkSnippetSetup, remarkMermaid, ...plugins],
    // Readable comments on the dark code ground (src/lib/code-highlight.ts).
    rehypeCodeOptions: CODE_HIGHLIGHT,
  },
});
