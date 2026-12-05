"use client";

import {
  Cancel01Icon,
  Link01Icon,
  Moon02Icon,
  Sun03Icon,
} from "@hugeicons/core-free-icons";
import { MobileHeader } from "@quieter/app/components/mobile-header";
import { SidebarNavItem } from "@quieter/app/features/navigation/components/sidebar-nav-item";
import { toastError } from "@quieter/app/lib/error-toast";
import { Brand } from "@quieter/ui/brand";
import { Button } from "@quieter/ui/button";
import { useColorMode } from "@quieter/ui/color-mode";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { Text } from "@quieter/ui/text";
import { ThemePicker } from "@quieter/ui/theme-picker";
import { toast } from "@quieter/ui/toast";
import { WorkspaceSection } from "@quieter/ui/workspace-section";
import { WorkspaceSidebar } from "@quieter/ui/workspace-sidebar";
import { useEffect, useState } from "react";
import type { MouseEvent, ReactNode } from "react";

import {
  CATALOG_ANCHOR_ALIASES,
  CATALOG_INDEX,
  searchCatalog,
} from "../domain/showcase-catalog";
import type { CatalogSectionId } from "../domain/showcase-catalog";
import { ShowcaseSection } from "./showcase-section";

const catalogOrder = CATALOG_INDEX.flatMap((group) =>
  group.sections.map((section) => section.id)
);
const catalogAnchors = new Set<string>([
  ...CATALOG_INDEX.map((group) => group.id),
  ...catalogOrder,
]);

const copySectionLink = async (id: CatalogSectionId, title: string) => {
  const url = new URL(`#${id}`, window.location.origin);
  try {
    await navigator.clipboard.writeText(url.href);
    toast.success(`Copied link to ${title}.`);
  } catch (error) {
    toastError(error, {
      boundary: "clipboard",
      fallback: "Could not copy the link.",
    });
  }
};

// Scrolls only the catalog's own scroll root. Native fragment navigation and
// scrollIntoView also scroll clipped ancestors when an example overflows
// sideways, which shifts the whole panel.
const scrollToAnchor = (scrollRoot: HTMLElement | null, hash: string) => {
  const id = CATALOG_ANCHOR_ALIASES[hash] ?? hash;
  if (scrollRoot === null || !catalogAnchors.has(id)) {
    return;
  }
  const target = document.querySelector(`#${id}`);
  if (target === null) {
    return;
  }
  scrollRoot.scrollTo({
    top:
      target.getBoundingClientRect().top -
      scrollRoot.getBoundingClientRect().top +
      scrollRoot.scrollTop -
      24,
  });
};

export const PublicCatalog = ({
  sections,
}: {
  sections: Record<CatalogSectionId, ReactNode>;
}) => {
  const { colorMode, setColorMode } = useColorMode();
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeId, setActiveId] = useState<CatalogSectionId>();
  const [scrollRoot, setScrollRoot] = useState<HTMLDivElement | null>(null);
  const results = searchCatalog(query);
  const goToSection = (id: string) => {
    window.history.pushState(null, "", `#${id}`);
    scrollToAnchor(scrollRoot, id);
  };
  const onAnchorClick =
    (id: string, close?: () => void) => (event: MouseEvent<HTMLElement>) => {
      if (
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }
      event.preventDefault();
      goToSection(id);
      close?.();
    };

  // Sections render on the client, after the browser's own fragment scroll,
  // so a shared link scrolls once here. The observer keeps the index in step
  // with the section at the top of the reading area.
  useEffect((): (() => void) | undefined => {
    if (scrollRoot === null) {
      return undefined;
    }
    scrollToAnchor(scrollRoot, window.location.hash.slice(1));
    const onHashChange = () => {
      scrollToAnchor(scrollRoot, window.location.hash.slice(1));
    };
    window.addEventListener("hashchange", onHashChange);
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            visible.add(entry.target.id);
          } else {
            visible.delete(entry.target.id);
          }
        }
        const first = catalogOrder.find((id) => visible.has(id));
        if (first !== undefined) {
          setActiveId(first);
        }
      },
      { root: scrollRoot, rootMargin: "0px 0px -65% 0px" }
    );
    for (const id of catalogOrder) {
      const element = document.querySelector(`#${id}`);
      if (element !== null) {
        observer.observe(element);
      }
    }
    return () => {
      observer.disconnect();
      window.removeEventListener("hashchange", onHashChange);
    };
  }, [scrollRoot]);

  return (
    <div className="pt-safe pr-safe pb-safe pl-safe relative isolate flex h-dvh min-h-0 overflow-hidden text-fg lg:p-0">
      <WorkspaceSidebar
        isMobileOpen={isMobileOpen}
        label="Component index"
        onMobileOpenChange={setIsMobileOpen}
      >
        {(close) => (
          <div className="relative z-10 flex min-h-0 flex-1 flex-col">
            <div className="flex items-center gap-2 px-5 pt-6 pb-4">
              <Brand className="size-5" />
              <Text as="span" className="flex-1" weight="medium">
                Quieter UI
              </Text>
              {close === undefined ? null : (
                <IconButtonTooltip label="Close index">
                  <Button
                    aria-label="Close index"
                    onClick={close}
                    size="icon-sm"
                    variant="ghost"
                  >
                    <Icon icon={Cancel01Icon} />
                  </Button>
                </IconButtonTooltip>
              )}
            </div>
            <div className="px-5 pb-3">
              <Input
                aria-label="Search components"
                autoComplete="off"
                onChange={(event) => {
                  setQuery(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && query !== "") {
                    event.preventDefault();
                    setQuery("");
                  }
                  const first = results[0]?.matches[0];
                  if (event.key === "Enter" && first !== undefined) {
                    event.preventDefault();
                    goToSection(first.section.id);
                    close?.();
                  }
                }}
                placeholder="Search components"
                size="sm"
                type="search"
                value={query}
              />
            </div>
            <nav
              aria-label="Components"
              className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-6"
            >
              {results.length === 0 ? (
                <p className="px-3 py-2 text-body-sm text-muted-fg">
                  No components match “{query.trim()}”.
                </p>
              ) : null}
              {results.map((group) => (
                <div key={group.id}>
                  <p className="mb-1 px-3 text-caption font-medium text-muted-fg">
                    {group.title}
                  </p>
                  {group.matches.map(({ matchedKeyword, section }) => (
                    <SidebarNavItem
                      active={section.id === activeId}
                      aria-current={
                        section.id === activeId ? "page" : undefined
                      }
                      key={section.id}
                      nativeButton={false}
                      onClick={onAnchorClick(section.id, close)}
                      // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- The shared Button gives the anchor its visible text.
                      render={<a href={`#${section.id}`} />}
                      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The shared Button renders an anchor through its render slot.
                      role="link"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {section.title}
                      </span>
                      {matchedKeyword === undefined ? null : (
                        <span className="shrink-0 text-caption text-muted-fg">
                          {matchedKeyword}
                        </span>
                      )}
                    </SidebarNavItem>
                  ))}
                </div>
              ))}
            </nav>
            <div className="flex items-center gap-2 px-5 pt-3 pb-5">
              <IconButtonTooltip
                label={
                  colorMode === "dark"
                    ? "Switch to light mode"
                    : "Switch to dark mode"
                }
              >
                <Button
                  aria-label={
                    colorMode === "dark"
                      ? "Switch to light mode"
                      : "Switch to dark mode"
                  }
                  onClick={() => {
                    setColorMode(colorMode === "dark" ? "light" : "dark");
                  }}
                  size="icon-sm"
                  variant="ghost"
                >
                  <Icon icon={colorMode === "dark" ? Sun03Icon : Moon02Icon} />
                </Button>
              </IconButtonTooltip>
              <ThemePicker />
            </div>
          </div>
        )}
      </WorkspaceSidebar>
      <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
        <WorkspaceSection className="overflow-clip">
          <MobileHeader
            leading="sidebar"
            onLeadingClick={() => {
              setIsMobileOpen(true);
            }}
            title="Quieter UI"
          />
          <div
            className="@container min-h-0 flex-1 overflow-y-auto"
            ref={setScrollRoot}
          >
            <div className="mx-auto w-full max-w-4xl px-5 py-8 md:px-8 md:py-14">
              <header>
                <Text as="h1" size="title" weight="medium">
                  Quieter UI
                </Text>
                <p className="mt-2 max-w-prose text-body-sm text-muted-fg">
                  Try the components behind Quieter’s mail, calendar and chat.
                  Every example runs on sample data and works across themes.
                </p>
                <div className="mt-6 grid gap-3 @md:grid-cols-2 @3xl:grid-cols-3">
                  {CATALOG_INDEX.map((group) => (
                    <Button
                      key={group.id}
                      nativeButton={false}
                      onClick={onAnchorClick(group.id)}
                      // oxlint-disable-next-line jsx-a11y/control-has-associated-label -- The shared Button gives the anchor its visible text.
                      render={<a href={`#${group.id}`} />}
                      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The shared Button renders an anchor through its render slot.
                      role="link"
                      variant="card"
                    >
                      <span className="text-body font-medium">
                        {group.title}
                      </span>
                      <span className="text-body-sm text-muted-fg">
                        {group.sections
                          .map((section) => section.title)
                          .join(", ")}
                      </span>
                    </Button>
                  ))}
                </div>
              </header>
              {CATALOG_INDEX.map((group) => (
                <section
                  aria-labelledby={`${group.id}-title`}
                  className="mt-14 scroll-mt-6"
                  id={group.id}
                  key={group.id}
                >
                  <Text
                    as="h2"
                    className="mb-4"
                    id={`${group.id}-title`}
                    size="caption"
                    tone="muted"
                    weight="medium"
                  >
                    {group.title}
                  </Text>
                  <div className="space-y-8">
                    {group.sections.map((section) => (
                      <ShowcaseSection
                        action={
                          <IconButtonTooltip label="Copy link to section">
                            <Button
                              aria-label={`Copy link to ${section.title}`}
                              onClick={() => {
                                void copySectionLink(section.id, section.title);
                              }}
                              size="icon-sm"
                              variant="ghost"
                            >
                              <Icon icon={Link01Icon} />
                            </Button>
                          </IconButtonTooltip>
                        }
                        heading="h3"
                        key={section.id}
                        section={section}
                      >
                        {sections[section.id]}
                      </ShowcaseSection>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </div>
        </WorkspaceSection>
      </main>
    </div>
  );
};
