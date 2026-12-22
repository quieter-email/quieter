"use client";

import {
  AlarmClockIcon,
  CheckmarkCircle02Icon,
  Delete02Icon,
  Forward02Icon,
  LeftToRightListBulletIcon,
  Link01Icon,
  MailOpen01Icon,
  MailReply01Icon,
  MailReplyAll01Icon,
  NotificationOff01Icon,
  TextBoldIcon,
  TextItalicIcon,
  TextUnderlineIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { ActionFooter } from "@quieter/ui/action-footer";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import { Icon } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import { Kbd } from "@quieter/ui/kbd";
import {
  PopupMenuButton,
  PopupMenuGroupLabel,
  PopupMenuSurface,
} from "@quieter/ui/popup-menu";
import { popupSurfaceClassName } from "@quieter/ui/popup-surface";
import { Separator } from "@quieter/ui/separator";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { Toggle, ToggleGroup } from "@quieter/ui/toggle";
import { Toolbar, ToolbarButton, ToolbarSeparator } from "@quieter/ui/toolbar";
import { useEffect, useState } from "react";

const toggled = (values: readonly string[], value: string) =>
  values.includes(value)
    ? values.filter((current) => current !== value)
    : [...values, value];

export const ButtonsTile = () => {
  const [sending, setSending] = useState(false);

  return (
    <div className="flex flex-col items-center gap-2.5">
      <div className="flex gap-2">
        <Button
          onClick={() => {
            setSending(true);
            setTimeout(() => {
              setSending(false);
              toast.success("Message sent");
            }, 1200);
          }}
          pending={sending}
        >
          Send
        </Button>
        <Button variant="secondary">Schedule</Button>
      </div>
      <div className="flex gap-2">
        <Button variant="outline">
          <Icon aria-hidden icon={MailReply01Icon} />
          Reply
        </Button>
        <Button variant="ghost">Discard</Button>
      </div>
      <div className="flex gap-2">
        <IconButtonTooltip label="Done">
          <Button aria-label="Done" size="icon" variant="secondary">
            <Icon aria-hidden icon={CheckmarkCircle02Icon} />
          </Button>
        </IconButtonTooltip>
        <IconButtonTooltip label="Remind me">
          <Button aria-label="Remind me" size="icon" variant="outline">
            <Icon aria-hidden icon={AlarmClockIcon} />
          </Button>
        </IconButtonTooltip>
        <Button variant="destructive">
          <Icon aria-hidden icon={Delete02Icon} />
          Delete
        </Button>
      </div>
    </div>
  );
};

const menuActions = [
  { icon: MailReply01Icon, label: "Reply", shortcut: "R" },
  { icon: MailReplyAll01Icon, label: "Reply all", shortcut: "A" },
  { icon: Forward02Icon, label: "Forward", shortcut: "F" },
  { icon: AlarmClockIcon, label: "Remind me", shortcut: "H" },
];

const menuToggles = [
  { icon: MailOpen01Icon, label: "Mark as unread" },
  { icon: NotificationOff01Icon, label: "Mute conversation" },
];

const menuLabels = [
  { color: "bg-q-blue", label: "Work" },
  { color: "bg-q-purple", label: "Projects" },
  { color: "bg-q-orange", label: "Travel" },
];

export const MenuTile = () => {
  const [checked, setChecked] = useState<readonly string[]>([
    "Mute conversation",
    "Work",
  ]);
  const check = (label: string) =>
    checked.includes(label) ? (
      <Icon aria-hidden className="ms-auto" icon={Tick02Icon} />
    ) : null;
  const toggle = (label: string) => ({
    "aria-pressed": checked.includes(label),
    onClick: () => {
      setChecked((current) => toggled(current, label));
    },
  });

  return (
    <PopupMenuSurface className="w-60 max-w-full">
      {menuActions.map(({ icon, label, shortcut }) => (
        <PopupMenuButton
          key={label}
          onClick={() => {
            toast(label);
          }}
        >
          <Icon aria-hidden icon={icon} tone="muted" />
          {label}
          <Kbd aria-hidden className="ms-auto" size="sm">
            {shortcut}
          </Kbd>
        </PopupMenuButton>
      ))}
      <Separator className="my-1.5" />
      {menuToggles.map(({ icon, label }) => (
        <PopupMenuButton key={label} {...toggle(label)}>
          <Icon aria-hidden icon={icon} tone="muted" />
          {label}
          {check(label)}
        </PopupMenuButton>
      ))}
      <Separator className="my-1.5" />
      <PopupMenuGroupLabel>Labels</PopupMenuGroupLabel>
      {menuLabels.map(({ color, label }) => (
        <PopupMenuButton key={label} {...toggle(label)}>
          <span aria-hidden className="flex size-4 items-center justify-center">
            <span className={cn("size-2 rounded-full", color)} />
          </span>
          {label}
          {check(label)}
        </PopupMenuButton>
      ))}
      <Separator className="my-1.5" />
      <PopupMenuButton
        tone="destructive"
        onClick={() => {
          toast("Moved to Trash");
        }}
      >
        <Icon aria-hidden icon={Delete02Icon} />
        Move to Trash
      </PopupMenuButton>
    </PopupMenuSurface>
  );
};

const formats = [
  { icon: TextBoldIcon, label: "Bold" },
  { icon: TextItalicIcon, label: "Italic" },
  { icon: TextUnderlineIcon, label: "Underline" },
];

const inserts = [
  { icon: LeftToRightListBulletIcon, label: "Bulleted list" },
  { icon: Link01Icon, label: "Link" },
];

export const ToolbarTile = () => {
  const [active, setActive] = useState<readonly string[]>(["Bold"]);
  const [view, setView] = useState("write");
  const renderButton = ({ icon, label }: (typeof formats)[number]) => (
    <IconButtonTooltip key={label} label={label}>
      <ToolbarButton
        aria-label={label}
        aria-pressed={active.includes(label)}
        onClick={() => {
          setActive((current) => toggled(current, label));
        }}
        size="icon"
        variant={active.includes(label) ? "selected" : "default"}
      >
        <Icon aria-hidden icon={icon} />
      </ToolbarButton>
    </IconButtonTooltip>
  );

  return (
    <div className="flex flex-col items-center gap-5">
      <Toolbar aria-label="Formatting">
        {formats.map(renderButton)}
        <ToolbarSeparator />
        {inserts.map(renderButton)}
      </Toolbar>
      <ToggleGroup
        aria-label="Draft view"
        onValueChange={([value]) => {
          if (typeof value === "string") {
            setView(value);
          }
        }}
        value={[view]}
      >
        <Toggle value="write">Write</Toggle>
        <Toggle value="preview">Preview</Toggle>
        <Toggle value="source">Source</Toggle>
      </ToggleGroup>
    </div>
  );
};

export const DialogTile = () => (
  <div
    className={cn(
      popupSurfaceClassName,
      "flex w-full max-w-72 flex-col gap-4 rounded-section p-4"
    )}
  >
    <div className="space-y-1">
      <Text as="h2" size="body" weight="medium">
        Delete this label?
      </Text>
      <Text size="sm" tone="muted">
        Conversations stay in place.
      </Text>
    </div>
    <ActionFooter>
      <Button variant="secondary">Cancel</Button>
      <Button
        onClick={() => {
          toast.success("Label deleted");
        }}
        variant="destructive"
      >
        Delete
      </Button>
    </ActionFooter>
  </div>
);

const notifications = [
  {
    action: "Undo",
    detail: "Studio booking",
    title: "Marked as Done",
  },
  { action: "Change", detail: "Tomorrow at 9:00", title: "Reminder set" },
];

export const NotificationsTile = () => (
  <div className="flex w-full max-w-72 flex-col gap-2.5">
    {notifications.map(({ action, detail, title }) => (
      <div
        className={cn(
          popupSurfaceClassName,
          "flex items-start gap-2.5 rounded-xl p-3.5"
        )}
        key={title}
      >
        <span className="flex h-5 items-center">
          <Icon aria-hidden icon={CheckmarkCircle02Icon} tone="success" />
        </span>
        <div className="min-w-0 flex-1">
          <Text size="sm" weight="medium">
            {title}
          </Text>
          <Text size="caption" tone="muted" truncate>
            {detail}
          </Text>
        </div>
        <Button
          onClick={() => {
            toast.success(title, { description: detail });
          }}
          size="sm"
          variant="secondary"
        >
          {action}
        </Button>
      </div>
    ))}
  </div>
);

const keycaps = [
  { code: "Meta", label: "⌘" },
  { code: "k", label: "K" },
];

/** The keycaps go down with the real keys. */
export const ShortcutsTile = () => {
  const [pressed, setPressed] = useState<readonly string[]>([]);

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const held = event.metaKey || event.ctrlKey ? ["Meta"] : [];
      setPressed(
        event.type === "keydown" ? [...held, event.key.toLowerCase()] : held
      );
    };
    const release = () => {
      setPressed([]);
    };
    window.addEventListener("keydown", press);
    window.addEventListener("keyup", press);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", press);
      window.removeEventListener("keyup", press);
      window.removeEventListener("blur", release);
    };
  }, []);

  return (
    <div className="flex flex-col items-center gap-5">
      <div className="flex gap-2">
        {keycaps.map(({ code, label }) => (
          <Kbd
            data-pressed={pressed.includes(code) ? "" : undefined}
            key={code}
            size="lg"
          >
            {label}
          </Kbd>
        ))}
      </div>
      <div className="flex gap-1.5">
        {["G", "I", "E", "R", "/"].map((key) => (
          <Kbd
            data-pressed={pressed.includes(key.toLowerCase()) ? "" : undefined}
            key={key}
          >
            {key}
          </Kbd>
        ))}
      </div>
    </div>
  );
};
