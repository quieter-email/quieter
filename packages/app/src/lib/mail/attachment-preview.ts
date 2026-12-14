import { toastError } from "@quieter/app/lib/error-toast";

import { createPdfSurface } from "./attachment-pdf";

export const attachmentPreviewDocument =
  "<!doctype html><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src blob:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\"><body>Loading attachment…</body>";

export const isPdfAttachment = (mimeType: string, fileName: string) => {
  const mime = mimeType.split(";")[0]?.trim().toLowerCase();
  return mime === "application/pdf" || /\.pdf$/iu.test(fileName.trim());
};

// Browsers can hide canvas pixels in frames that disallow scripts.
export const attachmentPreviewImage = async (
  canvas: HTMLCanvasElement,
  signal: AbortSignal
) => {
  const { promise, resolve } = Promise.withResolvers<Blob | null>();
  canvas.toBlob(resolve);
  const blob = await promise;
  signal.throwIfAborted();
  if (!blob) {
    throw new Error("Could not display this page.");
  }
  const image = canvas.ownerDocument.createElement("img");
  const url = URL.createObjectURL(blob);
  try {
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
};

export const openAttachmentPdf = async (
  file: File,
  ownerDocument: Document,
  signal: AbortSignal
) => {
  const [pdfjs, worker, data] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    file.arrayBuffer(),
  ]);
  signal.throwIfAborted();
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const loading = pdfjs.getDocument({
    data: new Uint8Array(data),
    disableFontFace: true,
    maxImageSize: 16_000_000,
    ownerDocument,
    useWasm: false,
  });
  signal.addEventListener(
    "abort",
    () => {
      void (async () => {
        try {
          await loading.destroy();
        } catch {
          // The PDF worker may already have stopped as the preview closed.
        }
      })();
    },
    { once: true }
  );
  return await loading.promise;
};

export const renderAttachmentPreview = async ({
  frame,
  fileName,
  loadFile,
  signal,
}: {
  frame: HTMLIFrameElement;
  fileName: string;
  loadFile: () => Promise<File>;
  signal: AbortSignal;
}) => {
  const previewDocument = frame.contentDocument;
  if (!previewDocument) {
    throw new Error("The attachment preview could not be opened.");
  }
  const theme = getComputedStyle(document.documentElement);
  previewDocument.body.style.cssText =
    "box-sizing:border-box;margin:0;padding:1rem;font-size:14px;line-height:1.5";
  previewDocument.body.style.fontFamily = getComputedStyle(
    document.body
  ).fontFamily;
  previewDocument.body.style.background = theme.getPropertyValue("--panel");
  previewDocument.body.style.color = theme.getPropertyValue("--fg");
  previewDocument.body.textContent = "Loading attachment…";
  try {
    const file = await loadFile();
    if (signal.aborted) {
      return;
    }
    const mime = file.type.split(";")[0]?.trim().toLowerCase() ?? "";
    const objectUrl = URL.createObjectURL(file);
    signal.addEventListener(
      "abort",
      () => {
        URL.revokeObjectURL(objectUrl);
      },
      { once: true }
    );
    previewDocument.body.replaceChildren();
    const header = previewDocument.createElement("header");
    header.style.cssText = "display:flex;align-items:center;gap:1rem";
    const download = previewDocument.createElement("a");
    download.href = objectUrl;
    download.download = fileName;
    download.textContent = "Download";
    download.style.cssText =
      "display:inline-flex;align-items:center;flex-shrink:0;padding:.5rem .75rem;text-decoration:none;font-weight:500";
    download.style.borderRadius = theme.getPropertyValue("--radius-md");
    download.style.background = theme.getPropertyValue("--primary");
    download.style.color = theme.getPropertyValue("--primary-fg");
    header.append(download);
    previewDocument.body.append(header);
    if (/^image\/(?:avif|bmp|gif|jpeg|png|svg\+xml|webp)$/u.test(mime)) {
      const image = previewDocument.createElement("img");
      image.alt = fileName;
      image.src = objectUrl;
      image.style.display = "block";
      image.style.maxWidth = "100%";
      image.style.marginTop = "1rem";
      previewDocument.body.append(image);
    } else if (isPdfAttachment(mime, fileName)) {
      const pdf = await openAttachmentPdf(file, previewDocument, signal);
      if (signal.aborted) {
        return;
      }
      let pageNumber = 1;
      let rendering = false;
      const previous = previewDocument.createElement("button");
      previous.textContent = "Previous";
      const next = previewDocument.createElement("button");
      next.textContent = "Next";
      const status = previewDocument.createElement("span");
      status.setAttribute("aria-live", "polite");
      for (const button of [previous, next]) {
        button.style.cssText = download.style.cssText;
        button.style.border = "0";
        button.style.font = "inherit";
        button.style.background = theme.getPropertyValue("--secondary");
        button.style.color = theme.getPropertyValue("--secondary-fg");
      }
      download.before(previous, status, next);
      header.style.flexWrap = "wrap";
      const canvas = previewDocument.createElement("canvas");
      const surface = createPdfSurface(previewDocument, signal);
      surface.element.style.margin = "1rem auto 0";
      previewDocument.body.append(surface.element);
      const renderPage = async () => {
        rendering = true;
        previous.disabled = true;
        next.disabled = true;
        try {
          const page = await pdf.getPage(pageNumber);
          const baseViewport = page.getViewport({ scale: 1 });
          const scale = Math.min(
            Math.max(1, frame.clientWidth - 32) / baseViewport.width,
            1.5,
            2048 / Math.max(baseViewport.width, baseViewport.height)
          );
          const viewport = page.getViewport({ scale });
          const pixelScale = Math.min(window.devicePixelRatio, 2);
          canvas.width = Math.floor(viewport.width * pixelScale);
          canvas.height = Math.floor(viewport.height * pixelScale);
          await page.render({
            canvas,
            // The originating app tab can be backgrounded while this preview is visible.
            intent: "print",
            transform: [pixelScale, 0, 0, pixelScale, 0, 0],
            viewport,
          }).promise;
          page.cleanup();
          const image = await attachmentPreviewImage(canvas, signal);
          image.alt = `Page ${pageNumber} of ${pdf.numPages}`;
          await surface.show(page, image, signal);
          surface.element.style.width = `${viewport.width}px`;
          status.textContent = `${pageNumber} / ${pdf.numPages}`;
        } finally {
          rendering = false;
          previous.disabled = pageNumber === 1;
          next.disabled = pageNumber === pdf.numPages;
        }
      };
      const changePage = async (direction: number) => {
        if (rendering || signal.aborted) {
          return;
        }
        pageNumber += direction;
        try {
          await renderPage();
        } catch (error) {
          if (signal.aborted) {
            return;
          }
          status.textContent =
            "Could not display this page. Download to view it.";
          toastError(error, { boundary: "attachment-pdf-preview" });
        }
      };
      previous.addEventListener("click", () => {
        void changePage(-1);
      });
      next.addEventListener("click", () => {
        void changePage(1);
      });
      await renderPage();
    } else if (
      mime.startsWith("text/") ||
      ["application/json", "application/xml", "application/xhtml+xml"].includes(
        mime
      )
    ) {
      const content = previewDocument.createElement("pre");
      content.style.whiteSpace = "pre-wrap";
      content.style.overflowWrap = "anywhere";
      content.textContent = await file.text();
      if (!signal.aborted) {
        previewDocument.body.append(content);
      }
    } else {
      const unavailable = previewDocument.createElement("p");
      unavailable.textContent = "Download this file to view it.";
      previewDocument.body.append(unavailable);
    }
  } catch (error) {
    if (signal.aborted) {
      return;
    }
    if (previewDocument.querySelector("a[download]")) {
      const unavailable = previewDocument.createElement("p");
      unavailable.textContent =
        "Could not display this file. Download to view it.";
      previewDocument.body.append(unavailable);
    } else {
      previewDocument.body.textContent =
        "Could not load this file. Close the preview and try again.";
    }
    throw error;
  }
};
