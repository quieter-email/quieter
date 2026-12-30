"use client";

import {
  AlarmClockIcon,
  CheckmarkCircle02Icon,
  Delete02Icon,
  Mail01Icon,
  Search01Icon,
  Refresh01Icon,
} from "@hugeicons/core-free-icons";
import {
  SidebarMode,
  SidebarNavItem,
} from "@quieter/app/features/navigation/components/sidebar-nav-item";
import { ReminderEditor } from "@quieter/app/features/reminders/reminder-editor";
import {
  Accordion,
  AccordionHeader,
  AccordionItem,
  AccordionPanel,
  AccordionTrigger,
} from "@quieter/ui/accordion";
import { ActionFooter } from "@quieter/ui/action-footer";
import {
  AlertDialog,
  AlertDialogCloseButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@quieter/ui/alert-dialog";
import { Button } from "@quieter/ui/button";
import { cn } from "@quieter/ui/cn";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@quieter/ui/collapsible";
import {
  Dialog,
  DialogCloseButton,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@quieter/ui/dialog";
import {
  Drawer,
  DrawerBody,
  DrawerCloseButton,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@quieter/ui/drawer";
import { Field, FieldLabel } from "@quieter/ui/field";
import {
  FullPageDialog,
  FullPageDialogContent,
  FullPageDialogTitle,
  FullPageDialogHeader,
} from "@quieter/ui/full-page-dialog";
import { Icon } from "@quieter/ui/icon";
import { Input } from "@quieter/ui/input";
import { entranceMotionVariants } from "@quieter/ui/motion";
import { Pill } from "@quieter/ui/pill";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@quieter/ui/popover";
import { FlowProgress } from "@quieter/ui/progress";
import {
  SettingsDialog,
  SettingsDialogContent,
  SettingsDialogPage,
  SettingsDialogSidebar,
} from "@quieter/ui/settings-dialog";
import { SettingsRowsLoading } from "@quieter/ui/settings-layout";
import { Skeleton } from "@quieter/ui/skeleton";
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
  SliderValue,
} from "@quieter/ui/slider";
import { SpinnerIcon } from "@quieter/ui/spinner-icon";
import { Text } from "@quieter/ui/text";
import { toast } from "@quieter/ui/toast";
import { useRef, useState } from "react";
import type { CSSProperties } from "react";

import { ShowcaseRow } from "../showcase-layout";

const SETTINGS_PAGES = ["Account", "Billing"] as const;

const SettingsDialogShowcase = () => {
  const [open, setOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(true);
  const [page, setPage] = useState<(typeof SETTINGS_PAGES)[number]>("Account");
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setOpen(true);
        }}
      >
        Open settings
      </Button>
      <SettingsDialog open={open} onOpenChange={setOpen}>
        <SettingsDialogContent>
          <SettingsDialogSidebar
            menuOpen={menuOpen}
            search={
              <Input
                aria-label="Search settings"
                placeholder="Search settings"
              />
            }
            searching={false}
          >
            <SidebarMode value="expanded">
              {SETTINGS_PAGES.map((title) => (
                <SidebarNavItem
                  active={title === page}
                  key={title}
                  onClick={() => {
                    setPage(title);
                    setMenuOpen(false);
                  }}
                >
                  {title}
                </SidebarNavItem>
              ))}
            </SidebarMode>
          </SettingsDialogSidebar>
          <SettingsDialogPage
            backLabel="Back to settings"
            menuOpen={menuOpen}
            nested={false}
            onBack={() => {
              setMenuOpen(true);
            }}
            results={null}
            scrollKey={page}
            title={page}
          >
            <SettingsRowsLoading label={`Loading ${page}`} />
          </SettingsDialogPage>
        </SettingsDialogContent>
      </SettingsDialog>
    </>
  );
};

export const DialogsShowcase = () => {
  const workspace = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  return (
    <>
      <ShowcaseRow label="Dialog">
        <Dialog>
          <DialogTrigger render={<Button variant="secondary" />}>
            Open dialog
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Changes saved</DialogTitle>
              <DialogDescription>
                Your preferences are up to date.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogCloseButton variant="default">Done</DialogCloseButton>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </ShowcaseRow>
      <ShowcaseRow label="Workspace dialog">
        <div ref={workspace} className="relative min-h-20 w-full">
          <Button
            variant="secondary"
            onClick={() => {
              setEditing(true);
            }}
          >
            Open editor
          </Button>
          <FullPageDialog open={editing} onOpenChange={setEditing}>
            <FullPageDialogContent container={workspace}>
              <FullPageDialogHeader>
                <FullPageDialogTitle>Edit workspace</FullPageDialogTitle>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setEditing(false);
                  }}
                >
                  Close
                </Button>
              </FullPageDialogHeader>
            </FullPageDialogContent>
          </FullPageDialog>
        </div>
      </ShowcaseRow>
      <ShowcaseRow label="Settings dialog">
        <SettingsDialogShowcase />
      </ShowcaseRow>
      <ShowcaseRow label="Drawer">
        <Drawer>
          <DrawerTrigger asChild>
            <Button variant="secondary">Open drawer</Button>
          </DrawerTrigger>
          <DrawerContent>
            <DrawerHeader>
              <DrawerTitle>Bulk activity</DrawerTitle>
              <DrawerDescription>Today</DrawerDescription>
            </DrawerHeader>
            <DrawerBody spacing="3">
              <Text size="sm" tone="muted">
                Archived 28 conversations from Newsletters.
              </Text>
            </DrawerBody>
            <DrawerFooter>
              <DrawerCloseButton variant="default">Close</DrawerCloseButton>
            </DrawerFooter>
          </DrawerContent>
        </Drawer>
      </ShowcaseRow>
      <ShowcaseRow label="Confirmation">
        <AlertDialog onOpenChange={setConfirmOpen} open={confirmOpen}>
          <AlertDialogTrigger render={<Button variant="destructive" />}>
            <Icon aria-hidden icon={Delete02Icon} />
            Delete label
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete the Projects label?</AlertDialogTitle>
              <AlertDialogDescription>
                Conversations keep their mail. Only the label is removed.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCloseButton disabled={deleting} variant="secondary">
                Cancel
              </AlertDialogCloseButton>
              <Button
                onClick={() => {
                  setDeleting(true);
                  setTimeout(() => {
                    setDeleting(false);
                    setConfirmOpen(false);
                    toast.success("Label deleted.");
                  }, 900);
                }}
                pending={deleting}
                pendingLabel="Deleting…"
                variant="destructive"
              >
                Delete
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </ShowcaseRow>
      <ShowcaseRow label="Footer actions">
        <div className="flex w-80 max-w-full flex-col gap-3">
          <ActionFooter>
            <Button variant="secondary">Cancel</Button>
            <Button>Apply</Button>
          </ActionFooter>
          <ActionFooter>
            <Button variant="secondary">Cancel</Button>
            <Button variant="destructive">Delete</Button>
            <Button>Save</Button>
          </ActionFooter>
        </div>
      </ShowcaseRow>
    </>
  );
};

export const PopoversShowcase = () => {
  const [editorOpen, setEditorOpen] = useState(false);
  const [dueAt, setDueAt] = useState(() =>
    new Date(Date.now() + 86_400_000).toISOString()
  );

  return (
    <>
      <ShowcaseRow label="Popover">
        <Popover>
          <PopoverTrigger render={<Button variant="secondary" />}>
            Show details
          </PopoverTrigger>
          <PopoverContent align="start" size="sm">
            <div className="space-y-1">
              <PopoverTitle>Weekly planning</PopoverTitle>
              <Text size="sm" tone="muted">
                Fridays at 9:30, in the studio.
              </Text>
            </div>
          </PopoverContent>
        </Popover>
      </ShowcaseRow>
      <ShowcaseRow label="Anchored editor">
        <Popover onOpenChange={setEditorOpen} open={editorOpen}>
          <PopoverTrigger render={<Button variant="secondary" />}>
            Edit follow-up
          </PopoverTrigger>
          <PopoverContent scrollable size="sm">
            <div className="space-y-4">
              <PopoverTitle>Follow-up reminder</PopoverTitle>
              <ReminderEditor
                followUp
                initial={{
                  dueAt,
                  target: { kind: "standalone" },
                  timeZone: "Europe/Berlin",
                  title: "Follow up on the proposal",
                }}
                initialCondition="The recipient gives a substantive reply"
                onCancel={() => {
                  setEditorOpen(false);
                }}
                onSave={(values) => {
                  setDueAt(values.dueAt);
                  setEditorOpen(false);
                  toast("Follow-up updated");
                }}
                submitLabel="Save"
              />
            </div>
          </PopoverContent>
        </Popover>
      </ShowcaseRow>
      <ShowcaseRow label="Hover actions">
        <Popover>
          <PopoverTrigger
            aria-label="Mark conversation Done"
            delay={500}
            openOnHover
            render={<Button chrome="toolbar" size="icon-sm" variant="ghost" />}
          >
            <Icon aria-hidden icon={CheckmarkCircle02Icon} />
          </PopoverTrigger>
          <PopoverContent align="start" size="compact">
            <div className="flex items-center gap-2">
              <span className="ps-2 text-caption text-muted-fg">
                Mark conversation Done
              </span>
              <Button size="xs" variant="secondary">
                <Icon aria-hidden icon={AlarmClockIcon} />
                Snooze
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </ShowcaseRow>
      <ShowcaseRow label="Link list">
        <Popover>
          <PopoverTrigger render={<Button size="sm" variant="ghost" />}>
            More
          </PopoverTrigger>
          <PopoverContent
            align="start"
            aria-label="More in Mail"
            scrollable
            size="compact"
          >
            <SidebarNavItem>Spam</SidebarNavItem>
            <SidebarNavItem>Trash</SidebarNavItem>
          </PopoverContent>
        </Popover>
      </ShowcaseRow>
    </>
  );
};

export const ToastsShowcase = () => (
  <>
    <ShowcaseRow label="Toast">
      <Button
        onClick={() => {
          toast.success("Message sent.", {
            action: {
              label: "Undo",
              onClick: () => {
                toast.success("Send undone.");
              },
            },
          });
        }}
        variant="secondary"
      >
        Send with undo
      </Button>
      <Button
        onClick={() => {
          toast.error("Could not save. Try again.");
        }}
        variant="secondary"
      >
        Show an error
      </Button>
    </ShowcaseRow>
    <ShowcaseRow label="Spinner">
      <SpinnerIcon />
      <SpinnerIcon size="sm" />
      <SpinnerIcon paused size="sm" />
    </ShowcaseRow>
    <ShowcaseRow label="Steps">
      <span className="text-caption text-muted-fg tabular-nums">
        Step 2 of 3
      </span>
      <FlowProgress label="Sample setup progress" max={3} value={2} />
    </ShowcaseRow>
    <ShowcaseRow label="Skeleton">
      <div aria-hidden className="w-full max-w-sm space-y-2">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-3 w-64 max-w-full" />
        <Skeleton className="h-3 w-52" />
      </div>
    </ShowcaseRow>
  </>
);

const deliveryRecipients = [
  {
    event: "Accepted by the receiving server.",
    recipient: "nora@example.test",
    status: "Delivered",
    time: "10:42",
    tone: "success",
  },
  {
    event: "The mailbox does not exist.",
    recipient: "team@example.test",
    status: "Bounced",
    time: "10:43",
    tone: "destructive",
  },
] as const;

export const DisclosuresShowcase = () => (
  <>
    <ShowcaseRow label="Delivery list">
      <Accordion
        // oxlint-disable-next-line shadcn/no-restyle -- Delivery list keeps its recipient stack.
        className="w-full max-w-md space-y-2"
      >
        {deliveryRecipients.map((item) => (
          <AccordionItem key={item.recipient} value={item.recipient}>
            <AccordionHeader>
              <AccordionTrigger>
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="min-w-0 truncate font-normal text-fg">
                    {item.recipient}
                  </span>
                  <Pill tone={item.tone}>{item.status}</Pill>
                  <span className="text-caption font-normal text-muted-fg">
                    {item.time}
                  </span>
                </span>
              </AccordionTrigger>
            </AccordionHeader>
            <AccordionPanel>
              <p className="text-caption text-fg">{item.event}</p>
            </AccordionPanel>
          </AccordionItem>
        ))}
      </Accordion>
    </ShowcaseRow>
    <ShowcaseRow label="Single item">
      <Accordion className="w-full max-w-md">
        <AccordionItem value="technical-details">
          <AccordionHeader>
            <AccordionTrigger>Technical details</AccordionTrigger>
          </AccordionHeader>
          <AccordionPanel>
            <dl className="grid grid-cols-[5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-body-sm">
              <dt className="text-muted-fg">Subject</dt>
              <dd className="min-w-0 text-fg">Design review</dd>
              <dt className="text-muted-fg">Size</dt>
              <dd className="min-w-0 text-fg">24 KB</dd>
            </dl>
          </AccordionPanel>
        </AccordionItem>
      </Accordion>
    </ShowcaseRow>
    <ShowcaseRow label="Text disclosure">
      <Collapsible className="mt-1 self-start">
        <CollapsibleTrigger variant="text">Show quoted text</CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="min-h-0 overflow-hidden">
            <Text as="p" className="mt-2" size="sm" tone="muted">
              On Monday, Alex wrote: the files are ready for review.
            </Text>
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </ShowcaseRow>
    <ShowcaseRow label="Activity transcript">
      <Collapsible className="mt-1 w-80 max-w-full self-start">
        <CollapsibleTrigger className="max-w-full" variant="text">
          <Icon aria-hidden icon={Search01Icon} />
          <span className="truncate">Searched mail, read an email</span>
        </CollapsibleTrigger>
        <CollapsiblePanel variant="transcript">
          <ol className="space-y-3">
            <li className="flex min-w-0 items-center gap-2">
              <Icon aria-hidden icon={Search01Icon} size={14} tone="muted" />
              <Text as="span" size="caption" tone="muted" truncate>
                Searched mail for the project update
              </Text>
            </li>
            <li className="flex min-w-0 items-center gap-2">
              <Icon aria-hidden icon={Mail01Icon} size={14} tone="muted" />
              <Text as="span" size="caption" tone="muted" truncate>
                Read the project update
              </Text>
            </li>
          </ol>
        </CollapsiblePanel>
      </Collapsible>
    </ShowcaseRow>
  </>
);

export const MotionShowcase = () => {
  const [replay, setReplay] = useState(0);
  const [duration, setDuration] = useState(1200);
  const [reveal, setReveal] = useState(false);
  const [location, setLocation] = useState("");

  return (
    <>
      <ShowcaseRow label="Entrances">
        <div className="flex w-full max-w-md flex-col gap-3">
          <div
            className="flex min-h-24 items-center justify-evenly rounded-panel bg-canvas"
            key={replay}
          >
            {(["fade", "pop", "slide"] as const).map((effect, index) => (
              <div
                className={cn(
                  entranceMotionVariants({ effect }),
                  "delay-(--preview-delay) motion-reduce:transition-none"
                )}
                data-instant
                key={effect}
                style={
                  {
                    "--app-motion-duration-enter": `${duration}ms`,
                    "--preview-delay": `${(index * duration) / 4}ms`,
                  } as CSSProperties & Record<`--${string}`, string>
                }
              >
                <Pill>{effect.charAt(0).toUpperCase() + effect.slice(1)}</Pill>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-5">
            <Button
              onClick={() => {
                setReplay((current) => current + 1);
              }}
              size="sm"
            >
              <Icon icon={Refresh01Icon} />
              Replay
            </Button>
            <Slider
              min={150}
              max={2400}
              step={150}
              value={duration}
              onValueChange={(value) => {
                if (typeof value === "number") {
                  setDuration(value);
                }
              }}
              onValueCommitted={() => {
                setReplay((current) => current + 1);
              }}
            >
              <SliderControl>
                <SliderTrack>
                  <SliderIndicator />
                </SliderTrack>
                <SliderThumb aria-label="Animation duration in milliseconds" />
              </SliderControl>
              <SliderValue className="w-16 shrink-0">
                {() => (
                  <span className="block text-end whitespace-nowrap tabular-nums">
                    {duration} ms
                  </span>
                )}
              </SliderValue>
            </Slider>
          </div>
        </div>
      </ShowcaseRow>
      <ShowcaseRow label="Revealed field">
        <Collapsible
          className="mt-1 w-full max-w-xs self-start"
          open={reveal}
          onOpenChange={setReveal}
        >
          <CollapsibleTrigger variant="text">
            {reveal ? "Hide location" : "Add location"}
          </CollapsibleTrigger>
          <CollapsiblePanel keepMounted={false}>
            <div className="px-1 pt-3 pb-1">
              <Field reveal>
                <FieldLabel htmlFor="showcase-revealed-field">
                  Location
                </FieldLabel>
                <Input
                  id="showcase-revealed-field"
                  value={location}
                  onChange={(event) => {
                    setLocation(event.target.value);
                  }}
                  placeholder="Add a location"
                />
              </Field>
            </div>
          </CollapsiblePanel>
        </Collapsible>
      </ShowcaseRow>
    </>
  );
};
