import { DOCS_ORIGIN } from "@quieter/env/public";
import { fromMarkdown } from "mdast-util-from-markdown";
import { toString as plainText } from "mdast-util-to-string";

const articles = import.meta.glob<string>("../content/*.md", {
  eager: true,
  import: "default",
  query: "?raw",
});

export const sectionId = (text: string) => {
  const words = text.toLowerCase().match(/[a-z0-9]+/gu);
  if (!words) {
    throw new Error(`Invalid section title: ${text}`);
  }
  return words.join("-");
};

const index = [
  { group: "Get started", slugs: ["quickstart", "domains", "authentication"] },
  { group: "Build", slugs: ["sdk", "agent-inboxes", "mcp"] },
  {
    group: "API reference",
    slugs: ["send", "send-status", "messages", "suppressions", "errors"],
  },
];

export const pages = index.flatMap(({ group, slugs }) =>
  slugs.map((slug) => {
    const source = articles[`../content/${slug}.md`];
    const { children } = fromMarkdown(source);
    const [title, intro] = children;
    if (
      title?.type !== "heading" ||
      title.depth !== 1 ||
      intro?.type !== "paragraph"
    ) {
      throw new Error(`Missing title or introduction for ${slug}`);
    }
    const headings = children.flatMap((block) => {
      if (block.type !== "heading" || block.depth !== 2) {
        return [];
      }
      const text = plainText(block);
      return [{ id: sectionId(text), text }];
    });
    return {
      description: plainText(intro),
      group,
      headings,
      markdown: source.replaceAll(
        /\]\(\/(?<slug>[a-z-]*)\)/gu,
        (_, target: string) => `](${DOCS_ORIGIN}/${target || "index"}.md)`
      ),
      markdownPath: slug === "quickstart" ? "/index.md" : `/${slug}.md`,
      method: /^`(?<method>GET|POST) \/api\//mu.exec(source)?.groups?.method,
      path: slug === "quickstart" ? "/" : `/${slug}`,
      searchable: children
        .map((block) => plainText(block))
        .join(" ")
        .toLowerCase(),
      source,
      title: plainText(title),
    };
  })
);

export type Page = (typeof pages)[number];

export const findPage = (pathname: string) => {
  const path = pathname.replace(/\/+$/u, "") || "/";
  if (path === "/quickstart" || path === "/quickstart.md") {
    return pages[0];
  }
  return pages.find((page) => page.path === path || page.markdownPath === path);
};
