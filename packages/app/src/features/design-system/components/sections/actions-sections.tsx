"use client";

import { DragDropProvider } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";
import {
  Delete02Icon,
  Mail01Icon,
  MailReplyAll02Icon,
  MailSend02Icon,
  MoreVerticalIcon,
  Refresh01Icon,
} from "@hugeicons/core-free-icons";
import { toastError } from "@quieter/app/lib/error-toast";
import {
  moveItem,
  sortableReorderPlugins,
  verticalSortOptions,
} from "@quieter/app/lib/reorder";
import { Button, LinkButton } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Kbd } from "@quieter/ui/kbd";
import { Pill, PillButton } from "@quieter/ui/pill";
import type { PillTone } from "@quieter/ui/pill";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@quieter/ui/popover";
import { ReorderHandle } from "@quieter/ui/reorder-handle";
import { sortableRowClassName } from "@quieter/ui/reorder-motion";
import { SenderAvatar } from "@quieter/ui/sender-avatar";
import { Switch, SwitchThumb } from "@quieter/ui/switch";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { useId, useState } from "react";

import { ShowcaseRow } from "../showcase-layout";

const copySampleKey = async () => {
  try {
    await navigator.clipboard.writeText(
      "example_key_for_documentation_only_not_a_real_credential"
    );
    toast.success("Copied sample key.");
  } catch (error) {
    toastError(error, {
      boundary: "clipboard",
      fallback: "Could not copy sample key.",
    });
  }
};

const optionPresets = ["Tomorrow", "Next week", "Next month"] as const;

const SortableExampleRow = ({
  disabled,
  index,
  name,
}: {
  disabled: boolean;
  index: number;
  name: string;
}) => {
  const { handleRef, ref } = useSortable({
    ...verticalSortOptions,
    data: { name },
    disabled,
    id: name,
    index,
  });
  return (
    <li
      className={cn(sortableRowClassName, "flex items-center gap-2 py-1")}
      ref={ref}
    >
      <ReorderHandle
        disabled={disabled}
        label={`Reorder ${name}`}
        ref={handleRef}
      />
      <Text size="sm">{name}</Text>
    </li>
  );
};

const ReorderExample = () => {
  const [items, setItems] = useState(["Inbox", "Drafts", "Archive"]);
  const lockId = useId();
  const [locked, setLocked] = useState(false);
  return (
    <ShowcaseRow label="Drag handles">
      <DragDropProvider
        plugins={sortableReorderPlugins}
        onDragEnd={({ canceled, operation: { source } }) => {
          if (
            !canceled &&
            isSortable(source) &&
            source.initialIndex !== source.index
          ) {
            setItems(moveItem(items, source.initialIndex, source.index));
          }
        }}
      >
        <ul className="w-44">
          {items.map((name, index) => (
            <SortableExampleRow
              key={name}
              disabled={locked}
              name={name}
              index={index}
            />
          ))}
        </ul>
      </DragDropProvider>
      <label className="flex items-center gap-2" htmlFor={lockId}>
        <Switch
          id={lockId}
          checked={locked}
          onCheckedChange={setLocked}
          size="sm"
        >
          <SwitchThumb />
        </Switch>
        <Text as="span" size="sm">
          Lock order
        </Text>
      </label>
    </ShowcaseRow>
  );
};

export const ButtonsShowcase = ({
  publicCatalog,
}: {
  publicCatalog: boolean;
}) => {
  const [preset, setPreset] = useState<string>("Tomorrow");
  const [pending, setPending] = useState(false);

  return (
    <>
      <ShowcaseRow label="Variants">
        <Button>Primary</Button>
        <Button variant="secondary">Secondary</Button>
        <Button variant="outline">Outline</Button>
        <Button variant="ghost">Ghost</Button>
        <Button variant="destructive">Delete</Button>
      </ShowcaseRow>
      <ShowcaseRow label="Sizes">
        <Button size="xs" variant="secondary">
          Extra small
        </Button>
        <Button size="sm" variant="secondary">
          Small
        </Button>
        <Button variant="secondary">Default</Button>
        <Button size="field" variant="secondary">
          Field
        </Button>
      </ShowcaseRow>
      <ShowcaseRow label="Icon buttons">
        <IconButtonTooltip label="Refresh">
          <Button aria-label="Refresh" size="icon-xs" variant="ghost">
            <Icon aria-hidden icon={Refresh01Icon} />
          </Button>
        </IconButtonTooltip>
        <IconButtonTooltip label="More actions">
          <Button aria-label="More actions" size="icon-sm" variant="ghost">
            <Icon aria-hidden icon={MoreVerticalIcon} />
          </Button>
        </IconButtonTooltip>
        <IconButtonTooltip label="New message">
          <Button aria-label="New message" size="icon" variant="ghost">
            <Icon aria-hidden icon={Mail01Icon} />
          </Button>
        </IconButtonTooltip>
        <IconButtonTooltip label="Delete">
          <Button aria-label="Delete" size="icon-sm" variant="destructive">
            <Icon aria-hidden icon={Delete02Icon} />
          </Button>
        </IconButtonTooltip>
      </ShowcaseRow>
      <ReorderExample />
      <ShowcaseRow label="Graphic button">
        <IconButtonTooltip label="View sender">
          <Button aria-label="View sender" size="graphic" variant="ghost">
            <SenderAvatar fallbackLabel="AM" />
          </Button>
        </IconButtonTooltip>
      </ShowcaseRow>
      <ShowcaseRow label="Header controls">
        <IconButtonTooltip label="Refresh">
          <Button
            aria-label="Refresh"
            chrome="toolbar"
            size="icon"
            variant="secondary"
          >
            <Icon aria-hidden icon={Refresh01Icon} />
          </Button>
        </IconButtonTooltip>
        <Button chrome="toolbar" variant="secondary">
          Refresh
        </Button>
      </ShowcaseRow>
      <ShowcaseRow label="Options">
        <fieldset
          aria-label="Sample reminder time"
          className="flex flex-wrap gap-1"
        >
          {optionPresets.map((label) => (
            <Button
              aria-pressed={preset === label}
              key={label}
              onClick={() => {
                setPreset(label);
              }}
              size="sm"
              variant="option"
            >
              {label}
            </Button>
          ))}
        </fieldset>
      </ShowcaseRow>
      <ShowcaseRow label="Inline actions">
        <Button size="text" variant="subtle-link">
          Ran 2 hours ago
        </Button>
        <Button size="text" variant="link">
          Open conversation
        </Button>
        <Button size="text" variant="subtle-link">
          Open Console
        </Button>
      </ShowcaseRow>
      <ShowcaseRow label="Multiline">
        <div className="flex w-72 max-w-full">
          <Button
            fullWidth
            onClick={() => {
              void copySampleKey();
            }}
            size="auto"
            variant="outline"
          >
            <code className="font-mono text-caption break-all">
              example_key_for_documentation_only_not_a_real_credential
            </code>
          </Button>
        </div>
      </ShowcaseRow>
      <ShowcaseRow label="States">
        <Button disabled>Disabled</Button>
        <Button disabled variant="secondary">
          Disabled
        </Button>
        <Button
          onClick={() => {
            setPending(true);
            setTimeout(() => {
              setPending(false);
            }, 1500);
          }}
          pending={pending}
          variant="secondary"
        >
          Save changes
        </Button>
      </ShowcaseRow>
      <ShowcaseRow label="Full width">
        <div className="flex w-72 max-w-full flex-col gap-2">
          <Button fullWidth>Continue</Button>
          <LinkButton
            fullWidth
            hash={publicCatalog ? "buttons" : undefined}
            to={publicCatalog ? "." : "/design-system"}
            variant="secondary"
          >
            Open link
          </LinkButton>
        </div>
      </ShowcaseRow>
    </>
  );
};

const categoryTones: PillTone[] = [
  "gray",
  "blue",
  "cyan",
  "green",
  "yellow",
  "orange",
  "red",
  "pink",
  "purple",
];

export const PillsShowcase = () => (
  <>
    <ShowcaseRow label="Categories">
      {categoryTones.map((tone) => (
        <Pill key={tone} tone={tone}>
          {tone.charAt(0).toUpperCase() + tone.slice(1)}
        </Pill>
      ))}
    </ShowcaseRow>
    <ShowcaseRow label="Status">
      <Pill tone="neutral">Pending</Pill>
      <Pill chrome="soft-dot" tone="success">
        Delivered
      </Pill>
      <Pill chrome="soft-dot" tone="destructive">
        Bounced
      </Pill>
    </ShowcaseRow>
    <ShowcaseRow label="Sizes">
      <Pill tone="blue">Default</Pill>
      <Pill size="xs" tone="blue">
        Compact
      </Pill>
    </ShowcaseRow>
    <ShowcaseRow label="Row labels">
      <Pill chrome="outline" shape="round" size="xs" tone="purple">
        Projects
      </Pill>
      <Pill shape="round" size="xs" tone="green">
        Team
      </Pill>
      <Pill chrome="none" shape="round" size="xs" tone="neutral">
        +2
      </Pill>
    </ShowcaseRow>
    <ShowcaseRow label="Interactive">
      <Popover>
        <PopoverTrigger
          render={<PillButton chrome="outline" shape="round" tone="purple" />}
        >
          Projects
        </PopoverTrigger>
        <PopoverContent>
          <PopoverTitle>Projects label</PopoverTitle>
        </PopoverContent>
      </Popover>
    </ShowcaseRow>
  </>
);

export const KeyboardShortcutsShowcase = () => (
  <>
    <ShowcaseRow label="Keycaps">
      <div className="flex items-center gap-1">
        <Kbd>Ctrl</Kbd>
        <Kbd>K</Kbd>
      </div>
      <div className="flex items-center gap-1">
        <Kbd>G</Kbd>
        <span className="text-micro text-muted-fg">
          <span aria-hidden>→</span>
          <span className="sr-only">then</span>
        </span>
        <Kbd>I</Kbd>
      </div>
    </ShowcaseRow>
    <ShowcaseRow label="Compact keycaps">
      <div className="flex items-center gap-1">
        <Kbd size="sm">G</Kbd>
        <span className="text-micro text-muted-fg">
          <span aria-hidden>→</span>
          <span className="sr-only">then</span>
        </span>
        <Kbd size="sm">I</Kbd>
      </div>
    </ShowcaseRow>
    <ShowcaseRow label="Hints in controls">
      <Button>
        <Icon aria-hidden icon={MailSend02Icon} />
        Send
        <Kbd aria-hidden className="ml-2" variant="hint">
          Ctrl+Enter
        </Kbd>
      </Button>
      <Button variant="ghost">
        <Icon aria-hidden icon={MailReplyAll02Icon} />
        Reply all
        <Kbd aria-hidden className="ml-2" variant="hint">
          Shift+A
        </Kbd>
      </Button>
    </ShowcaseRow>
  </>
);
