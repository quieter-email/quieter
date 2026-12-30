"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { ArrowLeft01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { cn } from "../../lib/cn";
import { Button, buttonVariants } from "./button";
import { Icon } from "./icon";
import { SettingsPageHeaderSlots } from "./settings-layout";

export const SettingsDialog = DialogPrimitive.Root;

/**
 * A fixed frame. Its size depends only on the window, never on the page inside,
 * so moving between pages and loading them cannot resize it.
 */
export const SettingsDialogContent = ({
  children,
}: {
  children: ReactNode;
}) => {
  const popupRef = useRef<HTMLDivElement>(null);
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs transition-opacity duration-200 ease-(--app-motion-ease-out) data-ending-style:opacity-0 data-ending-style:duration-150 data-starting-style:opacity-0" />
      <DialogPrimitive.Popup
        ref={popupRef}
        // A linked setting may already hold focus. Otherwise start on the
        // dialog itself, so no control looks selected.
        initialFocus={() =>
          popupRef.current?.contains(document.activeElement) === true
            ? false
            : popupRef.current
        }
        className={cn(
          "fixed inset-0 top-[var(--desktop-title-bar-height,0px)] z-50 m-auto flex h-auto w-full flex-col overflow-hidden bg-canvas pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] text-fg shadow-lg outline-none! lg:top-0 lg:h-[min(51.25rem,100dvh-3rem)] lg:w-[min(77.5rem,100vw-3rem)] lg:flex-row lg:rounded-[calc(var(--radius-section)+var(--spacing)*2)] lg:border lg:border-fg/5 lg:bg-clip-padding lg:p-2",
          "transition-[opacity,scale] duration-200 ease-(--app-motion-ease-out) will-change-[opacity,scale] data-ending-style:scale-[0.99] data-ending-style:opacity-0 data-ending-style:duration-150 data-starting-style:scale-[0.99] data-starting-style:opacity-0 motion-reduce:transition-opacity motion-reduce:data-ending-style:scale-100 motion-reduce:data-starting-style:scale-100",
          // Dims this dialog in place while a confirmation is open above it.
          "after:pointer-events-none after:absolute after:inset-0 after:z-50 after:bg-black/50 after:opacity-0 after:transition-opacity after:duration-150 data-nested-dialog-open:after:opacity-100"
        )}
      >
        {children}
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  );
};

const SettingsDialogClose = ({ className }: { className?: string }) => (
  <DialogPrimitive.Close
    aria-label="Close settings"
    className={cn(
      buttonVariants({ size: "icon-sm", variant: "ghost" }),
      className
    )}
  >
    <Icon icon={Cancel01Icon} />
  </DialogPrimitive.Close>
);

/**
 * Narrow screens show the menu or the page. `searching` keeps the search field
 * above the results there.
 */
export const SettingsDialogSidebar = ({
  children,
  menuOpen,
  search,
  searching,
}: {
  children: ReactNode;
  menuOpen: boolean;
  search: ReactNode;
  searching: boolean;
}) => (
  <div
    className={cn(
      "flex min-h-0 flex-col lg:w-58 lg:flex-none lg:pt-5.5 lg:pr-4 lg:pl-2",
      {
        "flex-1": !searching,
        "max-lg:hidden": !menuOpen,
        "shrink-0": searching,
      }
    )}
  >
    <div className="flex h-14 shrink-0 items-center justify-between pr-3 pl-4 lg:h-5 lg:px-2.25">
      <DialogPrimitive.Title className="text-title-sm font-medium lg:text-body">
        Settings
      </DialogPrimitive.Title>
      <SettingsDialogClose className="lg:hidden" />
    </div>
    <div className="shrink-0 px-4 pb-3 lg:px-0 lg:pt-4 lg:pb-4">{search}</div>
    <div
      className={cn(
        "min-h-0 flex-1 overflow-y-auto px-2 pb-4 lg:px-0 lg:pb-2",
        { "max-lg:hidden": searching }
      )}
    >
      {children}
    </div>
  </div>
);

const noSlots = { action: null, title: null };

const SettingsDialogScroller = ({
  children,
  hidden,
}: {
  children: ReactNode;
  hidden?: boolean;
}) => (
  <div
    className={cn("min-h-0 flex-1 overflow-x-hidden overflow-y-auto", {
      hidden,
    })}
  >
    {/* The width comes from the page, not the scroller, so a scrollbar never moves the content. */}
    <div className="ml-4 w-[calc(100cqi-2rem)] space-y-6 pt-2 pb-8 lg:ml-12 lg:w-[calc(100cqi-6rem)] lg:pb-12">
      {children}
    </div>
  </div>
);

export const SettingsDialogPage = ({
  backLabel,
  children,
  menuOpen,
  nested,
  onBack,
  results,
  scrollKey,
  title,
}: {
  backLabel: string;
  children: ReactNode;
  menuOpen: boolean;
  /** The page has a parent other than the menu. */
  nested: boolean;
  onBack: () => void;
  /** Search results. They cover the page, which stays mounted under them. */
  results: ReactNode;
  scrollKey: string;
  /** Shown until the page sets its own title. */
  title: string;
}) => {
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
  const [actionSlot, setActionSlot] = useState<HTMLElement | null>(null);
  const slots = useMemo(
    () => ({ action: actionSlot, title: titleSlot }),
    [actionSlot, titleSlot]
  );
  const searching = results !== null;
  return (
    <section
      className={cn(
        "@container/settings-page flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-panel [background-image:var(--panel-gradient)] lg:rounded-section lg:border lg:border-fg/5",
        {
          "max-lg:hidden": menuOpen && !searching,
        }
      )}
    >
      <header
        className={cn(
          "relative flex h-14 shrink-0 items-center gap-2 pr-3 pl-4 lg:h-16 lg:pr-4 lg:pl-12",
          { "max-lg:hidden": menuOpen }
        )}
      >
        <Button
          aria-label={backLabel}
          className={cn("-ml-1.5 lg:absolute lg:left-3 lg:ml-0", {
            "lg:hidden": !nested || searching,
          })}
          onClick={onBack}
          size="icon-sm"
          variant="ghost"
        >
          <Icon icon={ArrowLeft01Icon} />
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-title-sm font-medium">
            <span className="peer" ref={setTitleSlot} />
            <span className="hidden peer-empty:inline">{title}</span>
          </h1>
        </div>
        <div
          className="flex shrink-0 items-center gap-2 empty:hidden"
          ref={setActionSlot}
        />
        <SettingsDialogClose />
      </header>
      <SettingsPageHeaderSlots value={slots}>
        {searching && (
          <SettingsDialogScroller>{results}</SettingsDialogScroller>
        )}
      </SettingsPageHeaderSlots>
      <SettingsPageHeaderSlots value={searching ? noSlots : slots}>
        <SettingsDialogScroller hidden={searching} key={scrollKey}>
          {children}
        </SettingsDialogScroller>
      </SettingsPageHeaderSlots>
    </section>
  );
};
