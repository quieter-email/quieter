"use client";

import {
  Add01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Download01Icon,
  MinusSignIcon,
} from "@hugeicons/core-free-icons";
import { toastError } from "@quieter/app/lib/error-toast";
import type { MessageAttachment } from "@quieter/app/lib/mail";
import {
  downloadAttachmentFromServer,
  formatAttachmentSize,
  loadMessageAttachment,
} from "@quieter/app/lib/mail/attachments";
import { subscribeQuerySessionInvalidation } from "@quieter/app/lib/query-persister";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Kbd } from "@quieter/ui/kbd";
import { Surface } from "@quieter/ui/surface";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, useEffect, useEffectEvent, useState } from "react";

import {
  attachmentPreviewDocument,
  openAttachmentPdf,
} from "../../../lib/mail/attachment-preview";

export type ProofAttachment = MessageAttachment & {
  mailboxId: string;
  messageId: string;
};
export const AttachmentProofContext = createContext<
  ((file: ProofAttachment) => void) | null
>(null);

export const useAttachmentDownload = () => {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<"pending" | "failed" | null>(null);
  const download = async (attachment: ProofAttachment) => {
    setStatus("pending");
    const controller = new AbortController();
    const unsubscribe = subscribeQuerySessionInvalidation(queryClient, () => {
      controller.abort();
    });
    try {
      await downloadAttachmentFromServer(
        attachment.mailboxId,
        attachment.messageId,
        attachment.attachmentId,
        attachment.fileName,
        attachment.mimeType,
        controller.signal,
        queryClient
      );
      setStatus(null);
    } catch (error) {
      if (!controller.signal.aborted) {
        setStatus("failed");
        toastError(error, { boundary: "attachment-download" });
      }
    } finally {
      unsubscribe();
    }
  };
  return { download, status };
};

type ProofDocument = {
  file: Awaited<ReturnType<typeof openAttachmentPdf>> | ImageBitmap;
  lifetime: AbortController;
};
type Artwork = { page: number; ratio: number; dimensions: string };

const useArtwork = (
  attachment: ProofAttachment,
  page: number,
  onClose: () => void
) => {
  const queryClient = useQueryClient();
  const [frame, setFrame] = useState<Document | null>(null);
  const [source, setSource] = useState<ProofDocument | null>(null);
  const [artwork, setArtwork] = useState<Artwork | "failed" | null>(null);
  const { mailboxId, messageId, attachmentId, fileName, mimeType } = attachment;
  const close = useEffectEvent(() => {
    setArtwork("failed");
    frame?.body.replaceChildren();
    onClose();
  });
  const fail = useEffectEvent((cause: unknown) => {
    setArtwork("failed");
    toastError(cause, {
      boundary: "attachment-preview",
      fallback: "Could not preview this file. Download it to view it.",
    });
  });

  useEffect((): (() => void) | undefined => {
    if (!frame) {
      return undefined;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const retire = () => {
      controller.abort();
      close();
    };
    const unsubscribe = subscribeQuerySessionInvalidation(queryClient, retire);
    window.addEventListener("pagehide", retire);
    void (async () => {
      try {
        const file = await loadMessageAttachment({
          attachment: { attachmentId, fileName, mimeType },
          mailboxId,
          messageId,
          queryClient,
          signal,
        });
        signal.throwIfAborted();
        if (
          mimeType.split(";")[0]?.trim().toLowerCase() === "application/pdf" ||
          /\.pdf$/iu.test(fileName)
        ) {
          const pdf = await openAttachmentPdf(file, frame, signal);
          if (!signal.aborted) {
            setSource({ file: pdf, lifetime: controller });
          }
        } else {
          const image = await createImageBitmap(file);
          if (signal.aborted) {
            image.close();
            return;
          }
          signal.addEventListener(
            "abort",
            () => {
              image.close();
            },
            { once: true }
          );
          setSource({ file: image, lifetime: controller });
        }
      } catch (error) {
        if (!signal.aborted) {
          controller.abort();
          fail(error);
        }
      }
    })();
    return () => {
      controller.abort();
      unsubscribe();
      window.removeEventListener("pagehide", retire);
    };
  }, [
    frame,
    attachmentId,
    fileName,
    mailboxId,
    messageId,
    mimeType,
    queryClient,
  ]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      if (!source || !frame || source.lifetime.signal.aborted) {
        return;
      }
      const canvas = frame.createElement("canvas");
      canvas.style.cssText = "width:100%;height:auto;display:block";
      frame.body.replaceChildren(canvas);
      const { file, lifetime } = source;
      const signal = AbortSignal.any([controller.signal, lifetime.signal]);
      try {
        const maxSide = 3072;
        if ("getPage" in file) {
          const pdfPage = await file.getPage(page);
          signal.throwIfAborted();
          const { width, height } = pdfPage.getViewport({ scale: 1 });
          const viewport = pdfPage.getViewport({
            scale: maxSide / Math.max(width, height),
          });
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          const task = pdfPage.render({ canvas, intent: "print", viewport });
          signal.addEventListener(
            "abort",
            () => {
              task.cancel();
            },
            { once: true }
          );
          await task.promise;
          pdfPage.cleanup();
          signal.throwIfAborted();
          setArtwork({
            dimensions: `${Math.round((width * 25.4) / 72)} × ${Math.round((height * 25.4) / 72)} mm`,
            page,
            ratio: width / height,
          });
        } else {
          const { width, height } = file;
          const scale = Math.min(1, maxSide / Math.max(width, height));
          canvas.width = Math.ceil(width * scale);
          canvas.height = Math.ceil(height * scale);
          const context = canvas.getContext("2d");
          if (!context) {
            throw new Error("Could not display this image.");
          }
          context.drawImage(file, 0, 0, canvas.width, canvas.height);
          setArtwork({
            dimensions: `${width} × ${height} px`,
            page,
            ratio: width / height,
          });
        }
      } catch (error) {
        if (!signal.aborted) {
          fail(error);
        }
      } finally {
        if (!("getPage" in file)) {
          lifetime.abort();
        }
      }
    })();
    return () => {
      controller.abort();
    };
  }, [page, source, frame]);

  return {
    artwork,
    pageCount: source && "numPages" in source.file ? source.file.numPages : 0,
    setFrame,
  };
};

type AttachmentProofProps = {
  attachment: ProofAttachment;
  onClose: () => void;
};

const ProofViewer = ({ attachment, onClose }: AttachmentProofProps) => {
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const { download, status } = useAttachmentDownload();
  const { setFrame, artwork, pageCount } = useArtwork(
    attachment,
    page,
    onClose
  );
  const ready =
    artwork !== null && artwork !== "failed" && artwork.page === page;
  const metadata = [
    pageCount > 0 ? `${pageCount} ${pageCount === 1 ? "page" : "pages"}` : null,
    attachment.size > 0 ? formatAttachmentSize(attachment.size) : null,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <section
      aria-label="Attachment preview"
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-canvas text-caption"
    >
      <header className="flex min-h-20 shrink-0 items-center gap-2 px-4">
        <Button onClick={onClose} size="sm" variant="ghost">
          <Icon aria-hidden icon={ArrowLeft01Icon} />
          Thread <Kbd size="sm">Esc</Kbd>
        </Button>
        <span aria-hidden className="text-border-strong">
          /
        </span>
        <span className="min-w-0 truncate" title={attachment.fileName}>
          {attachment.fileName}
        </span>
        <span className="hidden shrink-0 text-muted-fg xl:inline">
          {metadata}
        </span>
        <div className="ml-auto flex items-center">
          <IconButtonTooltip label="Zoom out">
            <Button
              aria-label="Zoom out"
              disabled={!ready || zoom <= 25}
              onClick={() => {
                setZoom(zoom - 25);
              }}
              size="icon-sm"
              variant="ghost"
            >
              <Icon aria-hidden icon={MinusSignIcon} />
            </Button>
          </IconButtonTooltip>
          <Button
            aria-label="Fit to window"
            disabled={!ready}
            onClick={() => {
              setZoom(100);
            }}
            size="xs"
            variant="ghost"
          >
            {zoom === 100 ? "Fit" : `${zoom}%`}
          </Button>
          <IconButtonTooltip label="Zoom in">
            <Button
              aria-label="Zoom in"
              disabled={!ready || zoom >= 300}
              onClick={() => {
                setZoom(zoom + 25);
              }}
              size="icon-sm"
              variant="ghost"
            >
              <Icon aria-hidden icon={Add01Icon} />
            </Button>
          </IconButtonTooltip>
        </div>
        <Button
          disabled={
            status === "pending" || isSandboxMailboxId(attachment.mailboxId)
          }
          onClick={() => {
            void download(attachment);
          }}
          size="sm"
          variant="ghost"
        >
          <Icon aria-hidden icon={Download01Icon} />
          {status === "pending" ? "Downloading…" : "Download"}
        </Button>
      </header>
      <div className="@container-size mx-6 flex min-h-0 flex-1 overflow-auto">
        {!ready && (
          <output className="m-auto text-muted-fg">
            {artwork === "failed"
              ? "Could not preview this file. Download it to view it."
              : "Loading attachment…"}
          </output>
        )}
        <figure
          className="m-auto shrink-0 py-5"
          hidden={!ready}
          style={{
            // oxlint-disable-next-line shadcn/no-inline-styles -- Fit the original page ratio inside the scrollable preview, leaving room for its caption.
            width: ready
              ? `min(${zoom}cqw, calc((100cqh - 4.5rem) * ${(artwork.ratio * zoom) / 100}))`
              : undefined,
          }}
        >
          {ready && (
            <figcaption
              className="mb-3 flex flex-wrap justify-between gap-1 text-muted-fg"
              aria-live="polite"
            >
              <span>{pageCount > 0 ? `Page ${page}` : "Image"}</span>
              <span>{artwork.dimensions}</span>
            </figcaption>
          )}
          <iframe
            className="pointer-events-none block w-full rounded-xs border-0 shadow-surface"
            onLoad={(event) => {
              const content = event.currentTarget.contentDocument;
              if (content) {
                content.body.style.cssText = "margin:0;overflow:hidden";
                setFrame(content);
              }
            }}
            sandbox="allow-same-origin"
            srcDoc={attachmentPreviewDocument}
            // oxlint-disable-next-line shadcn/no-inline-styles -- The aspect ratio comes from the current PDF page or image.
            style={{ aspectRatio: ready ? artwork.ratio : undefined }}
            tabIndex={-1}
            title={attachment.fileName}
          />
        </figure>
      </div>
      <div className="flex h-24 shrink-0 items-center justify-center">
        {pageCount > 1 && (
          <Surface variant="floating">
            <Button
              disabled={page === 1}
              onClick={() => {
                setPage(page - 1);
              }}
              size="sm"
              variant="ghost"
            >
              <Icon aria-hidden icon={ArrowLeft01Icon} /> Previous
            </Button>
            <span aria-live="polite" className="mx-2 tabular-nums">
              {page} / {pageCount}
            </span>
            <Button
              disabled={page === pageCount}
              onClick={() => {
                setPage(page + 1);
              }}
              size="sm"
              variant="ghost"
            >
              Next <Icon aria-hidden icon={ArrowRight01Icon} />
            </Button>
          </Surface>
        )}
      </div>
    </section>
  );
};

export const AttachmentProof = ({
  attachment,
  onClose,
}: AttachmentProofProps) => (
  <ProofViewer
    attachment={attachment}
    key={JSON.stringify([
      attachment.mailboxId,
      attachment.messageId,
      attachment.attachmentId,
    ])}
    onClose={onClose}
  />
);
