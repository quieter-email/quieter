"use client";

import {
  Mail01Icon,
  Refresh01Icon,
  Search01Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { ChatMessage } from "@quieter/app/features/chat/components/chat-message";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { Input } from "@quieter/ui/input";
import { InputGroup } from "@quieter/ui/input-group";
import { Surface } from "@quieter/ui/surface";
import { Text } from "@quieter/ui/text";
import {
  WorkspaceHeader,
  WorkspaceSection,
} from "@quieter/ui/workspace-section";
import { useState } from "react";
import type { ReactNode } from "react";

import {
  ShowcaseExample,
  ShowcaseExampleGrid,
  ShowcaseRow,
} from "../showcase-layout";

// Literal classes: Tailwind cannot extract an interpolated `bg-${name}`.
const surfaceLadder = [
  { cls: "bg-canvas", name: "Canvas", note: "App background and sidebar" },
  { cls: "bg-panel", name: "Panel", note: "Workspace" },
  { cls: "bg-section", name: "Section", note: "Related settings and controls" },
  { cls: "bg-detail", name: "Detail", note: "Controls and nested content" },
  { cls: "bg-selection", name: "Selection", note: "Selected rows and tabs" },
];

const interactionFills = [
  { cls: "bg-control", name: "Control", note: "Fields and quiet buttons" },
  { cls: "bg-control-hover", name: "Control hover", note: "Hover" },
  { cls: "bg-control-active", name: "Control active", note: "Pressed" },
  { cls: "bg-muted", name: "Muted", note: "Quiet hover" },
];

const roleFills = [
  { cls: "bg-primary text-primary-fg", name: "Primary" },
  { cls: "bg-secondary text-secondary-fg", name: "Secondary" },
  { cls: "bg-destructive text-destructive-fg", name: "Destructive" },
  { cls: "bg-success text-success-fg", name: "Success" },
  { cls: "bg-warning text-warning-fg", name: "Warning" },
];

const Swatch = ({
  cls,
  name,
  note,
}: {
  cls: string;
  name: string;
  note: string;
}) => (
  <div className={cn("rounded-md border border-border p-3", cls)}>
    <p className="text-body-sm font-medium text-fg">{name}</p>
    <p className="text-caption text-muted-fg">{note}</p>
  </div>
);

export const SurfacesShowcase = () => (
  <>
    <ShowcaseRow label="Surface ladder">
      <div className="grid w-full grid-cols-2 gap-3 @xl:grid-cols-3">
        {surfaceLadder.map((token) => (
          <Swatch key={token.name} {...token} />
        ))}
      </div>
    </ShowcaseRow>
    <ShowcaseRow label="Interaction fills">
      <div className="grid w-full grid-cols-2 gap-3 @xl:grid-cols-4">
        {interactionFills.map((token) => (
          <Swatch key={token.name} {...token} />
        ))}
      </div>
    </ShowcaseRow>
    <ShowcaseRow label="Action and state">
      {roleFills.map((token) => (
        <div
          className={cn("rounded-md px-3 py-1.5 text-body-sm", token.cls)}
          key={token.name}
        >
          {token.name}
        </div>
      ))}
    </ShowcaseRow>
    <ShowcaseRow label="Borders">
      <div className="rounded-md border border-border px-3 py-1.5 text-body-sm">
        Border
      </div>
      <div className="rounded-md border border-border-strong px-3 py-1.5 text-body-sm">
        Strong border
      </div>
    </ShowcaseRow>
  </>
);

const PanelBackdrop = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => (
  <WorkspaceSection className="flex-1" layout="inset">
    <div className={cn("flex flex-1 flex-col justify-center p-4", className)}>
      {children}
    </div>
  </WorkspaceSection>
);

const WorkspaceExample = () => {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("Weekly planning");
  const matches = ["Weekly planning", "Design review", "Release notes"].filter(
    (subject) => subject.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <WorkspaceSection layout="inset">
      <WorkspaceHeader>
        <div className="-ms-px flex items-center gap-2 lg:ms-1.25">
          <Text size="body" weight="medium">
            Inbox
          </Text>
          <Text as="span" size="caption" tone="muted">
            {matches.length}
          </Text>
          <InputGroup chrome="toolbar" className="ms-auto max-w-48 min-w-0">
            <Input
              aria-label="Search sample messages"
              chrome="attached"
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              placeholder="Search"
              value={query}
            />
          </InputGroup>
        </div>
      </WorkspaceHeader>
      <div className="flex flex-col gap-0.5 px-2 pb-2">
        {matches.map((subject) => (
          <Button
            aria-current={selected === subject}
            fullWidth
            key={subject}
            onClick={() => {
              setSelected(subject);
            }}
            size="auto"
            variant="ghost"
          >
            {subject}
          </Button>
        ))}
        {matches.length === 0 && (
          <Text className="m-2" size="sm" tone="muted">
            No matching messages
          </Text>
        )}
      </div>
    </WorkspaceSection>
  );
};

export const SurfaceCompositionShowcase = () => (
  <ShowcaseExampleGrid>
    <div className="@2xl:col-span-2">
      <ShowcaseExample label="Workspace header and row selection">
        <WorkspaceExample />
      </ShowcaseExample>
    </div>
    <ShowcaseExample label="Section with detail">
      <PanelBackdrop>
        <Surface>
          <div className="space-y-3">
            <Text size="sm" weight="medium">
              Delivery
            </Text>
            <Surface variant="detail">
              <div className="flex items-center justify-between gap-2 tray-controls">
                <Text size="sm">Accepted by the receiving server.</Text>
                <Button chrome="inset" size="sm" variant="secondary">
                  Pause
                </Button>
              </div>
            </Surface>
          </div>
        </Surface>
      </PanelBackdrop>
    </ShowcaseExample>
    <ShowcaseExample label="Snug section">
      <PanelBackdrop>
        <Surface padding="snug">
          <Text size="sm" weight="medium">
            Planning the autumn release
          </Text>
          <Text size="caption" tone="muted">
            Alex Morgan, yesterday
          </Text>
        </Surface>
      </PanelBackdrop>
    </ShowcaseExample>
    <ShowcaseExample label="Floating tray">
      <PanelBackdrop className="items-center">
        <Surface variant="floating">
          <Text className="ms-2 me-1.5" size="sm" weight="medium">
            3 selected
          </Text>
          <Button chrome="toolbar" size="sm" variant="outline">
            Actions
          </Button>
        </Surface>
      </PanelBackdrop>
    </ShowcaseExample>
    <ShowcaseExample label="Message bubbles">
      <PanelBackdrop className="items-end gap-1">
        {(
          [
            ["first", "Can you find the latest reply?"],
            ["middle", "The one about the launch."],
            ["last", "A short summary is enough."],
          ] as const
        ).map(([bubbleStack, text]) => (
          <Surface
            bubbleStack={bubbleStack}
            chrome="bubble"
            key={bubbleStack}
            padding="snug"
          >
            <Text size="sm">{text}</Text>
          </Surface>
        ))}
      </PanelBackdrop>
    </ShowcaseExample>
  </ShowcaseExampleGrid>
);

// Literal classes: Tailwind cannot extract an interpolated `text-${name}`.
const typeScale = [
  { cls: "text-display-lg", name: "display-lg", size: "56px" },
  { cls: "text-display-md", name: "display-md", size: "44px" },
  { cls: "text-title-lg", name: "title-lg", size: "32px" },
  { cls: "text-metric", name: "metric", size: "28px" },
  { cls: "text-title-md", name: "title-md", size: "24px" },
  { cls: "text-title-sm", name: "title-sm", size: "20px" },
  { cls: "text-body-lg", name: "body-lg", size: "16px" },
  { cls: "text-body", name: "body", size: "14px" },
  { cls: "text-body-sm", name: "body-sm", size: "13px" },
  { cls: "text-caption", name: "caption", size: "12px" },
  { cls: "text-micro", name: "micro", size: "11px" },
];

export const TypographyShowcase = () => (
  <>
    <div className="py-3">
      {typeScale.map((token) => (
        <div
          className="flex flex-col gap-1 py-1.5 @2xl:flex-row @2xl:items-baseline @2xl:gap-6"
          key={token.name}
        >
          <p className="flex shrink-0 gap-2 text-body-sm text-muted-fg @2xl:w-44">
            <span className="text-fg">{token.name}</span>
            {token.size}
          </p>
          <p className={cn("min-w-0 flex-1 truncate text-fg", token.cls)}>
            Quiet type
          </p>
        </div>
      ))}
    </div>
    <ShowcaseRow label="Headings">
      <Text size="title" weight="medium">
        Preferences
      </Text>
      <Text size="body" weight="medium">
        Date and time
      </Text>
    </ShowcaseRow>
    <ShowcaseRow label="Dense text">
      <Text size="sm">Item title</Text>
      <Text size="caption" tone="muted">
        Supporting text
      </Text>
      <Text size="micro" tone="muted">
        Sidebar count
      </Text>
    </ShowcaseRow>
    <ShowcaseRow label="Truncation">
      <div className="w-56 max-w-full">
        <Text as="h3" size="sm" truncate weight="medium">
          A long heading keeps its place without wrapping onto another line
        </Text>
      </div>
    </ShowcaseRow>
    <ShowcaseRow label="Conversation">
      <div className="flex w-full min-w-0 flex-col gap-4">
        <ChatMessage
          approvals={[]}
          isStreaming={false}
          message={{
            id: "design-system-user",
            parts: [
              {
                text: "Can you find the latest reply?\n\nPlease include a short summary.",
                type: "text",
              },
            ],
            role: "user",
          }}
        />
        <ChatMessage
          approvals={[]}
          isStreaming={false}
          message={{
            id: "design-system-assistant",
            parts: [
              {
                input: { query: "design review" },
                output: {
                  category: "inbox",
                  fetchedAt: "2026-11-06T12:00:00Z",
                  messages: [
                    {
                      from: "Alex <alex@example.invalid>",
                      id: "design-system-mail",
                      subject: "Design review",
                      threadId: "design-system-thread",
                    },
                  ],
                  query: "design review",
                  status: "success",
                },
                state: "output-available",
                toolCallId: "design-system-search",
                type: "tool-search_gmail",
              },
              {
                text: "Here is the latest reply and a **short summary**.",
                type: "text",
              },
            ],
            role: "assistant",
          }}
        />
      </div>
    </ShowcaseRow>
  </>
);

const iconSet = [
  ["mail", Mail01Icon],
  ["search", Search01Icon],
  ["refresh", Refresh01Icon],
  ["tick", Tick02Icon],
] as const;

export const IconsShowcase = () => (
  <>
    <ShowcaseRow label="Sizes">
      {[12, 14, 16].map((size) => (
        <div className="flex items-center gap-3 pe-5" key={size}>
          {iconSet.map(([name, icon]) => (
            <Icon aria-hidden icon={icon} key={name} size={size} />
          ))}
          <Text as="span" size="caption" tone="muted">
            {size}px
          </Text>
        </div>
      ))}
    </ShowcaseRow>
    <ShowcaseRow label="Tones">
      {(["default", "muted", "success", "destructive"] as const).map((tone) => (
        <div className="flex items-center gap-2 pe-5" key={tone}>
          <Icon aria-hidden icon={Tick02Icon} tone={tone} />
          <Text as="span" size="caption" tone="muted">
            {tone.charAt(0).toUpperCase() + tone.slice(1)}
          </Text>
        </div>
      ))}
    </ShowcaseRow>
  </>
);
