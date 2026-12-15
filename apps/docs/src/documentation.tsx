import {
  ArrowDown01Icon,
  ArrowUpRight01Icon,
  Cancel01Icon,
  Copy01Icon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { MobileHeader } from "@quieter/app/components/mobile-header";
import { SidebarNavItem } from "@quieter/app/features/navigation/components/sidebar-nav-item";
import { toastError } from "@quieter/app/lib/error-toast";
import { Brand } from "@quieter/ui/brand";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { ColorModeProvider } from "@quieter/ui/color-mode";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@quieter/ui/dropdown-menu";
import { FocusIndicators } from "@quieter/ui/focus-indicators";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Input } from "@quieter/ui/input";
import { InputAddon, InputGroup } from "@quieter/ui/input-group";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import { ThemePicker } from "@quieter/ui/theme-picker";
import { toast } from "@quieter/ui/toast";
import { Toaster } from "@quieter/ui/toaster";
import { WorkspaceSection } from "@quieter/ui/workspace-section";
import { WorkspaceSidebar } from "@quieter/ui/workspace-sidebar";
import { toString as plainText } from "mdast-util-to-string";
import { MotionConfig } from "motion/react";
import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import type { Components } from "react-markdown";

import { pages, sectionId } from "./pages";
import type { Page } from "./pages";

const DocsSidebar = ({
  page,
  open,
  onOpenChange,
}: {
  page: Page;
  open: "browse" | "search" | null;
  onOpenChange: (value: boolean) => void;
}) => {
  const [query, setQuery] = useState("");
  const mobileInput = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const search = query.trim().toLowerCase();
  const matches = pages
    .filter((item) => item.searchable.includes(search))
    .toSorted(
      (a, b) =>
        Number(b.title.toLowerCase().includes(search)) -
        Number(a.title.toLowerCase().includes(search))
    );
  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (
        event.key === "/" &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.isComposing &&
        !(
          event.target instanceof HTMLElement &&
          (event.target.isContentEditable ||
            event.target.matches("input,textarea"))
        ) &&
        input.current?.checkVisibility() === true
      ) {
        event.preventDefault();
        input.current.focus();
      }
    };
    document.addEventListener("keydown", focusSearch);
    return () => {
      document.removeEventListener("keydown", focusSearch);
    };
  }, []);
  return (
    <WorkspaceSidebar
      isMobileOpen={open !== null}
      onMobileOpenChangeComplete={(visible) => {
        if (visible && open === "search") {
          mobileInput.current?.focus();
        }
      }}
      label="Documentation"
      onMobileOpenChange={onOpenChange}
    >
      {(close) => (
        <div className="relative z-10 flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-2 px-5 pt-6 pb-4">
            <a href="/" className="flex flex-1 items-center gap-2">
              <Brand className="size-5" />
              <Text as="span" weight="medium">
                quieter docs
              </Text>
            </a>
            {close && (
              <IconButtonTooltip label="Close sidebar">
                <Button
                  aria-label="Close sidebar"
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
            <InputGroup>
              <InputAddon className="ml-2">
                <Icon icon={Search01Icon} />
              </InputAddon>
              <Input
                ref={close ? mobileInput : input}
                chrome="attached"
                aria-label="Search docs"
                autoComplete="off"
                type="search"
                placeholder="Search docs"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && search && matches.length > 0) {
                    window.location.assign(matches[0].path);
                  }
                }}
              />
              {!query && (
                <InputAddon className="mr-3 hidden lg:block">/</InputAddon>
              )}
            </InputGroup>
          </div>
          <nav
            aria-label="Documentation pages"
            className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pb-6"
          >
            <output className="sr-only">
              {search && `${matches.length} pages found`}
            </output>
            {matches.length === 0 && (
              <Text className="mx-3 my-2" size="sm" tone="muted">
                No pages match “{query.trim()}”.
              </Text>
            )}
            {Object.entries(Object.groupBy(matches, (item) => item.group)).map(
              ([group, items]) => (
                <div key={group}>
                  <Text
                    className="mx-3 mb-1"
                    size="caption"
                    tone="muted"
                    weight="medium"
                  >
                    {group}
                  </Text>
                  {items?.map((item) => (
                    <SidebarNavItem
                      active={item === page}
                      aria-current={item === page ? "page" : undefined}
                      key={item.path}
                      nativeButton={false}
                      render={
                        <a
                          aria-label={[item.title, item.method]
                            .filter(Boolean)
                            .join(" ")}
                          href={item.path}
                        />
                      }
                      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The render slot supplies the anchor.
                      role="link"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {item.title}
                      </span>
                      {item.method && (
                        <Text as="span" family="mono" size="micro" tone="muted">
                          {item.method}
                        </Text>
                      )}
                    </SidebarNavItem>
                  ))}
                </div>
              )
            )}
          </nav>
          <div className="flex flex-col items-start gap-3 px-5 pb-5">
            <a
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1 text-body-sm text-muted-fg hover:text-fg"
              href="https://quieter.email/console"
            >
              Open Console <Icon icon={ArrowUpRight01Icon} />
            </a>
            <ThemePicker />
          </div>
        </div>
      )}
    </WorkspaceSidebar>
  );
};

const copyText = async (value: string, label: string) => {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`${label} copied.`);
  } catch (error) {
    toastError(error, {
      boundary: "clipboard",
      fallback: "Could not copy to the clipboard.",
    });
  }
};

const codeBlock: Components["pre"] = ({ node, children }) => {
  const code = node?.children[0];
  const text = code?.type === "element" ? code.children[0] : undefined;
  if (text?.type !== "text") {
    return <pre>{children}</pre>;
  }
  const value = text.value.trimEnd();
  const language = String(
    code?.type === "element" ? (code.properties.className ?? "Code") : "Code"
  ).replace("language-", "");
  const prompt = language === "prompt";
  const label = prompt ? "Copy prompt" : "Copy code";
  return (
    <Surface data-not-typeset="" className="mt-4" padding="snug">
      <div className="mb-2 flex items-center justify-between">
        <Text size="caption" tone="muted">
          {prompt ? "AI prompt" : language}
        </Text>
        <IconButtonTooltip label={label}>
          <Button
            aria-label={label}
            variant="ghost"
            size="icon-sm"
            onClick={() => void copyText(value, prompt ? "Prompt" : "Code")}
          >
            <Icon icon={Copy01Icon} />
          </Button>
        </IconButtonTooltip>
      </div>
      {prompt ? (
        <p className="text-body">{value}</p>
      ) : (
        <pre className="overflow-x-auto font-mono text-body-sm leading-relaxed wrap-anywhere whitespace-pre-wrap md:whitespace-pre">
          {children}
        </pre>
      )}
    </Surface>
  );
};

const components: Components = {
  h1: ({ children }) => <h1 className="mt-0">{children}</h1>,
  h2: ({ node, children }) => {
    const id = sectionId(plainText(node));
    return (
      <h2 id={id}>
        <a href={`#${id}`} className="no-underline hover:underline">
          {children}
        </a>
      </h2>
    );
  },
  pre: codeBlock,
};

const Contents = ({ page, root }: { page: Page; root: HTMLElement | null }) => {
  const [current, setCurrent] = useState(page.headings[0]?.id);
  useEffect((): (() => void) | undefined => {
    if (!root) {
      return undefined;
    }
    const headings = [...root.querySelectorAll("article h2")];
    if (root.scrollTop === 0) {
      root.querySelector("article h2:target")?.scrollIntoView();
    }
    const update = () => {
      const { top } = root.getBoundingClientRect();
      const atEnd = root.scrollTop + root.clientHeight >= root.scrollHeight - 1;
      if (atEnd) {
        const target = headings.find((heading) => heading.matches(":target"));
        if (target && target.getBoundingClientRect().top >= top) {
          setCurrent(target.id);
          return;
        }
      }
      const active =
        atEnd && root.scrollTop > 0
          ? headings.at(-1)
          : headings.findLast(
              (heading) => heading.getBoundingClientRect().top <= top + 80
            );
      setCurrent((active ?? headings[0])?.id);
    };
    update();
    root.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    window.addEventListener("hashchange", update);
    return () => {
      root.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("hashchange", update);
    };
  }, [root]);
  return (
    <>
      <div className="sticky top-0 z-10 -mx-2 mb-4 flex min-w-0 items-center border-b border-border bg-panel py-2 xl:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button size="sm" variant="ghost" />}>
            <span className="shrink-0">On this page</span>
            <span className="truncate text-muted-fg">
              {page.headings.find((item) => item.id === current)?.text}
            </span>
            <Icon icon={ArrowDown01Icon} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {page.headings.map(({ id, text }) => (
              <DropdownMenuItem
                key={id}
                render={<a aria-label={text} href={`#${id}`} />}
              >
                {text}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              render={
                <a
                  aria-label="View as Markdown"
                  href={page.markdownPath}
                  target="_blank"
                  rel="noreferrer"
                />
              }
            >
              View as Markdown
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => void copyText(page.markdown, "Page")}
            >
              Copy page
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <nav
        aria-label="On this page"
        className="sticky top-14 order-last hidden w-52 shrink-0 self-start xl:block"
      >
        <Text size="caption" tone="muted" weight="medium">
          On this page
        </Text>
        <div className="mt-3 border-l border-border">
          {page.headings.map(({ id, text }) => (
            <a
              aria-current={id === current ? "location" : undefined}
              key={id}
              href={`#${id}`}
              className={cn(
                "-ml-px block border-l-2 py-1 pl-3 text-body-sm hover:text-fg",
                {
                  "border-primary font-medium text-fg": id === current,
                  "border-transparent text-muted-fg": id !== current,
                }
              )}
            >
              {text}
            </a>
          ))}
        </div>
        <div className="mt-5 flex flex-col items-start gap-1 border-t border-border pt-3">
          <Button
            size="sm"
            variant="ghost"
            nativeButton={false}
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- The render slot supplies the anchor.
            role="link"
            render={
              <a
                aria-label="View as Markdown"
                href={page.markdownPath}
                target="_blank"
                rel="noreferrer"
              />
            }
          >
            <Icon icon={ArrowUpRight01Icon} /> View as Markdown
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void copyText(page.markdown, "Page")}
          >
            <Icon icon={Copy01Icon} /> Copy page
          </Button>
        </div>
      </nav>
    </>
  );
};

export const Documentation = ({ page }: { page: Page }) => {
  const [open, setOpen] = useState<"browse" | "search" | null>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  return (
    <ColorModeProvider>
      <FocusIndicators />
      <MotionConfig reducedMotion="user">
        {/* oxlint-disable-next-line shadcn/no-unknown-classes -- The app stylesheet provides the safe-area utilities. */}
        <div className="pt-safe pr-safe pb-safe pl-safe relative isolate flex h-dvh min-h-0 overflow-hidden text-fg lg:p-0">
          <a
            className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:bg-panel focus:p-2"
            href="#article"
          >
            Skip to article
          </a>
          <DocsSidebar
            page={page}
            open={open}
            onOpenChange={(visible) => {
              setOpen(visible ? "browse" : null);
            }}
          />
          <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
            <WorkspaceSection>
              <MobileHeader
                leading="sidebar"
                onLeadingClick={() => {
                  setOpen("browse");
                }}
                title="quieter docs"
              >
                <IconButtonTooltip label="Search docs">
                  <Button
                    aria-label="Search docs"
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => {
                      setOpen("search");
                    }}
                  >
                    <Icon icon={Search01Icon} />
                  </Button>
                </IconButtonTooltip>
              </MobileHeader>
              <div
                className="min-h-0 flex-1 scroll-pt-12 overflow-y-auto xl:scroll-pt-0"
                ref={setRoot}
              >
                <div className="mx-auto flex max-w-3xl flex-col px-5 pb-12 md:px-8 xl:max-w-5xl xl:flex-row xl:justify-center xl:gap-14 xl:pt-14">
                  <Contents root={root} page={page} />
                  <div className="w-full max-w-2xl min-w-0">
                    <header className="mb-2">
                      <Text size="caption" tone="muted" weight="medium">
                        {page.group}
                      </Text>
                    </header>
                    <article
                      id="article"
                      tabIndex={-1}
                      // oxlint-disable-next-line shadcn/no-unknown-classes -- The shared typeset stylesheet styles Markdown elements.
                      className="typeset typeset-docs"
                    >
                      <Markdown skipHtml components={components}>
                        {page.source}
                      </Markdown>
                    </article>
                  </div>
                </div>
              </div>
            </WorkspaceSection>
          </main>
        </div>
        <Toaster />
      </MotionConfig>
    </ColorModeProvider>
  );
};
