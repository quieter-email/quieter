"use client";

import {
  Add01Icon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  Download01Icon,
  File01Icon,
  MinusSignIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { changeReaderLayout } from "@quieter/app/features/motion/app-motion";
import { reportActionError, toastError } from "@quieter/app/lib/error-toast";
import type { MessageAttachment } from "@quieter/app/lib/mail";
import {
  getAttachmentThumbnailKey,
  downloadAttachmentFromServer,
  formatAttachmentSize,
  loadMessageAttachment,
} from "@quieter/app/lib/mail/attachments";
import {
  getMailboxCacheRevocations,
  subscribeQuerySessionInvalidation,
} from "@quieter/app/lib/query-persister";
import { isSandboxMailboxId } from "@quieter/app/lib/sandbox-mailbox";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Kbd } from "@quieter/ui/kbd";
import { Surface } from "@quieter/ui/surface";
import { captureException } from "@sentry/react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QueryFunctionContext } from "@tanstack/react-query";
import type { PDFPageProxy } from "pdfjs-dist";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useState,
} from "react";
import type { ReactElement } from "react";

import { createPdfSurface } from "../../../lib/mail/attachment-pdf";
import {
  attachmentPreviewDocument,
  attachmentPreviewImage,
  isPdfAttachment,
  openAttachmentPdf,
} from "../../../lib/mail/attachment-preview";
import { MailSearchHighlight } from "../../message-list/components/mail-search-highlight";

export type ProofAttachment = MessageAttachment & {
  mailboxId: string;
  messageId: string;
  uniquePdf?: Pick<MessageAttachment, "fileName" | "size">;
};
export const AttachmentProofContext = createContext<
  ((file: ProofAttachment) => void) | null
>(null);

export const AttachmentSearchContext = createContext<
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

const maxPreviewSide = 3072;
const maxPageButtons = 4;
const thumbnailSide = 256;

type ProofDocument = {
  pdf: Awaited<ReturnType<typeof openAttachmentPdf>>;
  signal: AbortSignal;
};
type Artwork = { page: number; ratio: number; dimensions: string };

const renderPdfPage = async (
  { pdf, signal }: ProofDocument,
  page: number,
  frame: Document,
  maxSide: number
) => {
  const pdfPage = await pdf.getPage(page);
  signal.throwIfAborted();
  const { width, height } = pdfPage.getViewport({ scale: 1 });
  const viewport = pdfPage.getViewport({
    scale: maxSide / Math.max(width, height),
  });
  const canvas = frame.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const task = pdfPage.render({ canvas, intent: "print", viewport });
  const cancel = () => {
    task.cancel();
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    await task.promise;
  } finally {
    signal.removeEventListener("abort", cancel);
    pdfPage.cleanup();
  }
  signal.throwIfAborted();
  return { canvas, height, pdfPage, width };
};

const loadPdfThumbnail = async (
  attachment: ProofAttachment,
  { client, signal }: QueryFunctionContext
) => {
  const { mailboxId, messageId } = attachment;
  const controller = new AbortController();
  const request = AbortSignal.any([signal, controller.signal]);
  const unsubscribe = subscribeQuerySessionInvalidation(client, () => {
    controller.abort();
  });
  try {
    const file = await loadMessageAttachment({
      attachment,
      mailboxId,
      messageId,
      queryClient: client,
      signal: request,
    });
    const pdf = await openAttachmentPdf(file, document, request);
    const { canvas } = await renderPdfPage(
      { pdf, signal: request },
      1,
      document,
      thumbnailSide
    );
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Could not display this thumbnail.");
    }
    return context.getImageData(0, 0, canvas.width, canvas.height);
  } catch (error) {
    if (!request.aborted) {
      reportActionError(error, { boundary: "attachment-thumbnail" });
    }
    throw error;
  } finally {
    controller.abort();
    unsubscribe();
  }
};

export const AttachmentThumbnail = ({
  attachment,
  page,
  children,
  loadPdf = false,
}: {
  attachment: ProofAttachment;
  page?: number;
  children?: ReactElement;
  loadPdf?: boolean;
}) => {
  const { data } = useQuery({
    queryFn: loadPdf
      ? async (context) => await loadPdfThumbnail(attachment, context)
      : skipToken,
    queryKey: getAttachmentThumbnailKey(attachment, page),
    retry: false,
    staleTime: Infinity,
  });
  const paint = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      if (canvas && data) {
        canvas.getContext("2d")?.putImageData(data, 0, 0);
      }
    },
    [data]
  );
  if (!data) {
    return children ?? <Icon aria-hidden icon={File01Icon} />;
  }
  return (
    <canvas
      aria-hidden
      className={cn("object-contain", {
        "size-4": page !== undefined,
        "size-full": page === undefined,
      })}
      height={data.height}
      ref={paint}
      width={data.width}
    />
  );
};

const useArtwork = (
  attachment: ProofAttachment,
  page: number,
  onClose: () => void
) => {
  const queryClient = useQueryClient();
  const [frame, setFrame] = useState<Document | null>(null);
  const [source, setSource] = useState<
    (ProofDocument & { surface: ReturnType<typeof createPdfSurface> }) | null
  >(null);
  const [artwork, setArtwork] = useState<Artwork | "failed" | null>(null);
  const { mailboxId, messageId, attachmentId, fileName, mimeType } = attachment;
  const dismiss = useEffectEvent(() => {
    changeReaderLayout(onClose);
  });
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

  const display = useEffectEvent(
    async (
      canvas: HTMLCanvasElement,
      details: Artwork,
      signal: AbortSignal,
      pdfPage?: PDFPageProxy
    ) => {
      const image = await attachmentPreviewImage(canvas, signal);
      image.alt = attachment.fileName;
      const { body } = canvas.ownerDocument;
      if (pdfPage && source) {
        await source.surface.show(pdfPage, image, signal);
        if (!source.surface.element.isConnected) {
          body.replaceChildren(source.surface.element);
        }
      } else {
        image.style.cssText = "width:100%;height:auto;display:block";
        body.replaceChildren(image);
      }
      setArtwork(details);

      const queryKey = getAttachmentThumbnailKey(attachment, details.page);
      if (
        (details.page !== 1 && (source?.pdf.numPages ?? 0) > maxPageButtons) ||
        queryClient.getQueryData(queryKey) !== undefined ||
        getMailboxCacheRevocations(queryClient).has(mailboxId)
      ) {
        return;
      }
      // Copy only rendered pixels at twice the size of the card or page button.
      const thumbnail = document.createElement("canvas");
      const maxSide = details.page === 1 ? thumbnailSide : 32;
      const scale = Math.min(
        1,
        maxSide / Math.max(canvas.width, canvas.height)
      );
      thumbnail.width = Math.ceil(canvas.width * scale);
      thumbnail.height = Math.ceil(canvas.height * scale);
      const context = thumbnail.getContext("2d");
      if (!context) {
        return;
      }
      try {
        context.drawImage(canvas, 0, 0, thumbnail.width, thumbnail.height);
        queryClient.setQueryData(
          queryKey,
          context.getImageData(0, 0, thumbnail.width, thumbnail.height)
        );
      } catch (error) {
        captureException(error, { tags: { boundary: "attachment-thumbnail" } });
      }
    }
  );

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
        if (isPdfAttachment(mimeType, fileName)) {
          frame.addEventListener(
            "keydown",
            (event) => {
              if (event.key === "Escape") {
                dismiss();
              }
            },
            { signal }
          );
          const pdf = await openAttachmentPdf(file, frame, signal);
          if (!signal.aborted) {
            setSource({
              pdf,
              signal,
              surface: createPdfSurface(frame, signal),
            });
          }
          return;
        }
        const image = await createImageBitmap(file);
        try {
          signal.throwIfAborted();
          const { width, height } = image;
          const scale = Math.min(1, maxPreviewSide / Math.max(width, height));
          const canvas = frame.createElement("canvas");
          canvas.width = Math.ceil(width * scale);
          canvas.height = Math.ceil(height * scale);
          const context = canvas.getContext("2d");
          if (!context) {
            throw new Error("Could not display this image.");
          }
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          await display(
            canvas,
            {
              dimensions: `${width} × ${height} px`,
              page: 1,
              ratio: width / height,
            },
            signal
          );
        } finally {
          image.close();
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

  useEffect((): (() => void) | undefined => {
    if (!source || !frame || source.signal.aborted) {
      return undefined;
    }
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, source.signal]);
    void (async () => {
      try {
        const { canvas, width, height, pdfPage } = await renderPdfPage(
          { pdf: source.pdf, signal },
          page,
          frame,
          maxPreviewSide
        );
        await display(
          canvas,
          {
            dimensions: `${Math.round((width * 25.4) / 72)} × ${Math.round((height * 25.4) / 72)} mm`,
            page,
            ratio: width / height,
          },
          signal,
          pdfPage
        );
      } catch (error) {
        if (!signal.aborted) {
          fail(error);
        }
      }
    })();
    return () => {
      controller.abort();
    };
  }, [page, source, frame]);

  return {
    artwork,
    pageCount: source?.pdf.numPages ?? 0,
    setFrame,
  };
};

type AttachmentProofProps = {
  attachment: ProofAttachment;
  onClose: () => void;
};

const ProofViewer = ({ attachment, onClose }: AttachmentProofProps) => {
  const searchByAttachment = useContext(AttachmentSearchContext);
  const searchLabel = attachment.fileName.trim()
    ? "Search by filename"
    : "Search attachments";
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(100);
  const { download, status } = useAttachmentDownload();
  const { setFrame, artwork, pageCount } = useArtwork(
    attachment,
    page,
    onClose
  );
  const ready = artwork !== null && artwork !== "failed";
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
        <Button
          onClick={() => {
            changeReaderLayout(onClose);
          }}
          size="sm"
          variant="ghost"
        >
          <Icon aria-hidden icon={ArrowLeft01Icon} />
          Thread <Kbd size="sm">Esc</Kbd>
        </Button>
        <span aria-hidden className="text-border-strong">
          /
        </span>
        <span className="min-w-0 truncate" title={attachment.fileName}>
          <MailSearchHighlight field="filename" text={attachment.fileName} />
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
        {searchByAttachment && (
          <IconButtonTooltip label={searchLabel}>
            <Button
              aria-label={searchLabel}
              onClick={() => {
                searchByAttachment(attachment);
              }}
              size="icon-sm"
              variant="ghost"
            >
              <Icon aria-hidden icon={Search01Icon} />
            </Button>
          </IconButtonTooltip>
        )}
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
          aria-busy={ready && artwork.page !== page}
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- Zoom changes the measured page width inside the scrollable viewport.
          className="m-auto shrink-0 py-5 transition-[width] duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) motion-reduce:transition-none"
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
              <span>{pageCount > 0 ? `Page ${artwork.page}` : "Image"}</span>
              <span>{artwork.dimensions}</span>
            </figcaption>
          )}
          <iframe
            className={cn("block w-full rounded-xs border-0 shadow-surface", {
              "pointer-events-none": !pageCount,
            })}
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
            title={attachment.fileName}
          />
        </figure>
      </div>
      <div className="flex h-24 shrink-0 items-center justify-center">
        {pageCount > 1 && pageCount <= maxPageButtons && (
          <Surface variant="floating">
            {Array.from({ length: pageCount }, (_, index) => {
              const number = index + 1;
              return (
                <Button
                  aria-pressed={page === number}
                  key={number}
                  onClick={() => {
                    setPage(number);
                  }}
                  size="sm"
                  variant="option"
                >
                  <AttachmentThumbnail attachment={attachment} page={number} />
                  Page {number}
                </Button>
              );
            })}
          </Surface>
        )}
        {pageCount > maxPageButtons && (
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
