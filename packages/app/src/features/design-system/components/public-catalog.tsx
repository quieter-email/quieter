"use client";

import { Link01Icon } from "@hugeicons/core-free-icons";
import { SidebarNavItem } from "@quieter/app/features/navigation/components/sidebar-nav-item";
import { toastError } from "@quieter/app/lib/error-toast";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { WorkspaceSection } from "@quieter/ui/workspace-section";
import { useEffect, useState } from "react";
import type { MouseEvent } from "react";

import {
  CATALOG_INDEX,
  resolveCatalogAnchor,
  searchCatalog,
} from "../domain/showcase-catalog";
import type { CatalogSectionId } from "../domain/showcase-catalog";
import { createCatalogSections } from "./catalog-sections";
import { CatalogShell } from "./catalog-shell";
import { ShowcaseSection } from "./showcase-section";

const catalogOrder = CATALOG_INDEX.flatMap((group) =>
  group.sections.map((section) => section.id)
);
const sections = createCatalogSections(true);

const copySectionLink = async (id: CatalogSectionId, title: string) => {
  const url = new URL(`#${id}`, window.location.href);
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
  const id = resolveCatalogAnchor(hash);
  if (scrollRoot === null || id === undefined) {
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

export const PublicCatalog = () => {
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
    <CatalogShell
      renderNavigation={(close) => (
        <>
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
              <div className="flex flex-col gap-0.5" key={group.id}>
                <p className="mb-1 px-3 text-caption font-medium text-muted-fg">
                  {group.title}
                </p>
                {group.matches.map(({ matchedKeyword, section }) => (
                  <SidebarNavItem
                    active={section.id === activeId}
                    aria-current={section.id === activeId ? "page" : undefined}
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
        </>
      )}
      page="components"
    >
      <WorkspaceSection className="overflow-clip">
        <div
          className="@container min-h-0 flex-1 overflow-y-auto"
          ref={setScrollRoot}
        >
          <div className="mx-auto w-full max-w-4xl px-5 py-8 md:px-8 md:py-14">
            <Text as="h1" size="title" weight="medium">
              Components
            </Text>
            {CATALOG_INDEX.map((group) => (
              <section
                aria-labelledby={`${group.id}-title`}
                className="mt-10 scroll-mt-6"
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
    </CatalogShell>
  );
};
