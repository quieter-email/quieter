import { captureException } from "@sentry/react";
import type { PDFPageProxy } from "pdfjs-dist";
import { z } from "zod";

import pageStyles from "./attachment-pdf.css?inline";

const webLink = z.object({
  rect: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  subtype: z.literal("Link"),
  url: z.url({ protocol: /^https?$/u }),
});
const point = z.tuple([z.number(), z.number()]);

const pageLinks = async (page: PDFPageProxy, frame: Document) => {
  const links = frame.createDocumentFragment();
  const viewport = page.getViewport({ scale: 1 });
  const annotations: unknown[] = await page.getAnnotations();
  for (const annotation of annotations) {
    const { data } = webLink.safeParse(annotation);
    if (!data) {
      continue;
    }
    const {
      url,
      rect: [left, bottom, right, top],
    } = data;
    const [x1, y1] = point.parse(viewport.convertToViewportPoint(left, bottom));
    const [x2, y2] = point.parse(viewport.convertToViewportPoint(right, top));
    const link = frame.createElement("a");
    link.href = url;
    link.title = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.style.left = `${(Math.min(x1, x2) / viewport.width) * 100}%`;
    link.style.top = `${(Math.min(y1, y2) / viewport.height) * 100}%`;
    link.style.width = `${(Math.abs(x1 - x2) / viewport.width) * 100}%`;
    link.style.height = `${(Math.abs(y1 - y2) / viewport.height) * 100}%`;
    const open = (event: MouseEvent) => {
      event.preventDefault();
      if (event.button === 0 || event.button === 1) {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    };
    link.addEventListener("click", open);
    link.addEventListener("auxclick", open);
    links.append(link);
  }
  return links;
};

export const createPdfSurface = (frame: Document, lifetime: AbortSignal) => {
  const styles = frame.createElement("style");
  styles.textContent = pageStyles;
  frame.head.append(styles);
  const element = frame.createElement("div");
  element.className = "pdf-page";
  const observer = new ResizeObserver(([entry]) => {
    element.style.setProperty("--page-width", String(entry.contentRect.width));
  });
  observer.observe(element);
  lifetime.addEventListener(
    "abort",
    () => {
      observer.disconnect();
      styles.remove();
    },
    { once: true }
  );

  const show = async (
    page: PDFPageProxy,
    image: HTMLImageElement,
    signal: AbortSignal
  ) => {
    const viewport = page.getViewport({ scale: 1 });
    const text = frame.createElement("div");
    text.className = "pdf-text";
    text.style.setProperty(
      "--total-scale-factor",
      `calc(var(--page-width) * ${viewport.userUnit / viewport.width})`
    );
    const { TextLayer } = await import("pdfjs-dist");
    signal.throwIfAborted();
    const layer = new TextLayer({
      container: text,
      textContentSource: page.streamTextContent(),
      viewport,
    });
    const cancel = () => {
      layer.cancel();
    };
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const [content, links] = await Promise.allSettled([
        layer.render(),
        pageLinks(page, frame),
      ]);
      signal.throwIfAborted();
      for (const result of [content, links]) {
        if (result.status === "rejected") {
          captureException(result.reason, {
            tags: { boundary: "attachment-pdf-layer" },
          });
        }
      }
      element.replaceChildren(image, text);
      if (links.status === "fulfilled") {
        element.append(links.value);
      }
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  };
  return { element, show };
};
