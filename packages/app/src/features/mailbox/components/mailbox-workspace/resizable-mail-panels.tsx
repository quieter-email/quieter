"use client";

import { useSidebarPreferences } from "@quieter/app/features/navigation/domain/sidebar-preferences";
import { cn } from "@quieter/ui/cn";
import { workspaceGutterClassName } from "@quieter/ui/workspace-section";
import { resizeHandleLineClassName } from "@quieter/ui/workspace-sidebar";
import { useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, ReactNode, RefObject } from "react";

const defaultListWidth = 368;
const minListWidth = 280;
const maxListWidth = 720;
const minReaderWidth = 400;
const maxDefaultListShare = 0.44;

const getListWidths = (panelsWidth: number) => {
  const initial = Math.min(defaultListWidth, panelsWidth * maxDefaultListShare);
  return {
    initial,
    // Narrow panels cannot fit both minimums, so the default width always stays in range.
    max: Math.max(
      initial,
      Math.min(maxListWidth, panelsWidth - minReaderWidth)
    ),
    min: Math.min(minListWidth, initial),
  };
};

// CSS applies the same limits so the saved width also fits before measurement and while the window resizes.
const initialListColumn = `min(${defaultListWidth}px, ${maxDefaultListShare * 100}%)`;
const listColumn = (width: number | undefined) =>
  width === undefined
    ? initialListColumn
    : `clamp(min(${minListWidth}px, ${initialListColumn}), ${width}px, max(${initialListColumn}, min(${maxListWidth}px, 100% - ${minReaderWidth}px)))`;

type ListDrag = {
  pointerId: number;
  startX: number;
  startWidth: number;
  width: number | null;
};

const MailListResizeHandle = ({
  dragging,
  onDragChange,
  panelsRef,
  onResize,
  panelsWidth,
  width,
}: {
  dragging: boolean;
  onDragChange: (dragging: boolean) => void;
  panelsRef: RefObject<HTMLDivElement | null>;
  onResize: (width?: number) => void;
  panelsWidth: number;
  width: number | undefined;
}) => {
  const dragRef = useRef<ListDrag | null>(null);
  const [released, setReleased] = useState(false);
  const { initial, max, min } = getListWidths(panelsWidth);
  const clampWidth = (next: number) => Math.min(max, Math.max(min, next));
  const listWidth = clampWidth(width ?? initial);
  const dragWidth = (current: ListDrag, x: number) => {
    const distance = x - current.startX;
    return current.width === null && Math.abs(distance) < 4
      ? null
      : clampWidth(current.startWidth + distance);
  };
  const stopDrag = (handle: HTMLDivElement) => {
    if (!dragRef.current) {
      return;
    }
    dragRef.current = null;
    panelsRef.current?.style.removeProperty("grid-template-columns");
    handle.ariaValueNow = String(Math.round(listWidth));
    onDragChange(false);
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.releasePointerCapture(drag.pointerId);
        stopDrag(event.currentTarget);
      }
      return;
    }
    const widths: Partial<Record<string, number>> = {
      ArrowLeft: clampWidth(listWidth - 8),
      ArrowRight: clampWidth(listWidth + 8),
      End: max,
      Home: min,
    };
    const next = widths[event.key];
    if (next === undefined && event.key !== "Enter") {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onResize(next);
  };

  return (
    <div
      aria-label="Resize mail list"
      aria-orientation="vertical"
      aria-valuemax={Math.round(max)}
      aria-valuemin={Math.round(min)}
      aria-valuenow={Math.round(listWidth)}
      className={cn(
        "focus-inset absolute inset-y-0 right-0 z-20 col-start-1 col-end-2 hidden w-(--workspace-gutter) cursor-col-resize touch-none justify-center outline-none select-none lg:flex",
        { "group/resize": !released }
      )}
      data-mail-list-resize
      onDoubleClick={() => {
        onResize();
      }}
      onFocus={() => {
        setReleased(false);
      }}
      onKeyDown={handleKeyDown}
      onLostPointerCapture={(event) => {
        event.currentTarget.blur();
        setReleased(event.currentTarget.matches(":hover"));
        stopDrag(event.currentTarget);
      }}
      onMouseDown={(event) => {
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || dragRef.current) {
          return;
        }
        event.currentTarget.setPointerCapture(event.pointerId);
        onDragChange(true);
        dragRef.current = {
          pointerId: event.pointerId,
          startWidth: listWidth,
          startX: event.clientX,
          width: null,
        };
      }}
      onPointerLeave={() => {
        setReleased(false);
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current;
        if (drag?.pointerId !== event.pointerId) {
          return;
        }
        const next = dragWidth(drag, event.clientX);
        if (next !== null && next !== drag.width && panelsRef.current) {
          drag.width = next;
          // Updating an inherited variable would recalculate styles for every message.
          panelsRef.current.style.gridTemplateColumns = `${next}px minmax(0, 1fr)`;
          event.currentTarget.ariaValueNow = String(Math.round(next));
        }
      }}
      onPointerUp={(event) => {
        const drag = dragRef.current;
        if (drag?.pointerId !== event.pointerId) {
          return;
        }
        const next = dragWidth(drag, event.clientX);
        stopDrag(event.currentTarget);
        if (next !== null) {
          onResize(next);
        }
      }}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- An interactive splitter needs a focusable range and pointer capture.
      role="separator"
      tabIndex={0}
    >
      <span
        aria-hidden
        className={cn(resizeHandleLineClassName, {
          "opacity-100": dragging,
        })}
      />
    </div>
  );
};

export const ResizableMailPanels = ({
  children,
  onePanelDesktop,
  userId,
}: {
  children: ReactNode;
  onePanelDesktop: boolean;
  userId: string;
}) => {
  const { preferences, updatePreferences } = useSidebarPreferences(userId);
  const [dragging, setDragging] = useState(false);
  const [panelsWidth, setPanelsWidth] = useState(0);
  const panelsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect((): (() => void) | undefined => {
    const panels = panelsRef.current;
    if (!panels) {
      return undefined;
    }
    const measure = () => {
      setPanelsWidth(panels.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(panels);
    return () => {
      observer.disconnect();
    };
  }, []);
  const style: CSSProperties & Record<"--mail-list-column", string> = {
    "--mail-list-column": listColumn(preferences.mailListWidth),
  };

  return (
    <div
      className={cn(
        workspaceGutterClassName,
        "absolute inset-0 flex min-h-0 min-w-0 flex-col overflow-hidden lg:grid lg:grid-rows-[minmax(0,1fr)]",
        {
          "lg:grid-cols-1": onePanelDesktop,
          "lg:grid-cols-[var(--mail-list-column)_minmax(0,1fr)]":
            !onePanelDesktop,
          // Only the handle animates the split, so a restored width appears directly.
          // oxlint-disable-next-line shadcn/no-arbitrary-values -- The split is a grid track, which has no transition token.
          "transition-[grid-template-columns] duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) not-has-[[data-mail-list-resize]:focus]:transition-none motion-reduce:transition-none":
            !dragging,
        }
      )}
      ref={panelsRef}
      style={style}
    >
      {children}
      {!onePanelDesktop && panelsWidth > 0 && (
        <MailListResizeHandle
          dragging={dragging}
          onDragChange={setDragging}
          panelsRef={panelsRef}
          onResize={(mailListWidth) => {
            updatePreferences((current) => ({ ...current, mailListWidth }));
          }}
          panelsWidth={panelsWidth}
          width={preferences.mailListWidth}
        />
      )}
    </div>
  );
};
