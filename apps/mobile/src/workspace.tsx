import { useColors } from "@quieter/ui-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  BackHandler,
  Keyboard,
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import DrawerLayout, {
  DrawerKeyboardDismissMode,
  DrawerLockMode,
} from "react-native-gesture-handler/ReanimatedDrawerLayout";
import type { DrawerLayoutMethods } from "react-native-gesture-handler/ReanimatedDrawerLayout";
import Animated, { FadeInRight, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Agenda } from "./agenda";
import { AllInboxes } from "./all-inboxes";
import { Assistant } from "./assistant";
import { Calendar } from "./calendar";
import { Composer } from "./compose";
import type { ReplyAnchor } from "./compose";
import type { ComposeDelivery, ComposeTarget } from "./compose-model";
import type { MobileClient } from "./data";
import { Files } from "./files";
import { Mail } from "./mail";
import { mailFolders } from "./mail-data";
import { MailLabelProvider } from "./mail-label";
import { emptySearch } from "./mail-search";
import type { SearchState } from "./mail-search";
import { MailTools } from "./mail-tools";
import { ConversationReader } from "./reader";
import { Reminders } from "./reminders";
import { SendNotice } from "./send-notice";
import { Settings } from "./settings";
import { destinations, Sidebar } from "./sidebar";
import type { Location, Mailbox } from "./sidebar";
import { AppTabs } from "./tabs";
import type { Tab } from "./tabs";

type Reading = {
  mailboxId: string;
  threadId: string;
  queue: { mailboxId: string; threadId: string }[];
  replies?: ReadonlyMap<string, string>;
  folder: "active" | "spam" | "trash";
};

type Lookup = { mailboxId: string } & (
  | { kind: "search"; query: SearchState }
  | { kind: "files"; filename: string; threadId?: string }
);
type LookupLayer = Lookup & { reading?: Reading };

type Delivery = {
  delivery: ComposeDelivery;
  reply?: ReplyAnchor;
  reading?: Reading;
};

const enter = FadeInRight.duration(180).reduceMotion(ReduceMotion.System);

const finishReply = (
  current: Reading | undefined,
  source: Reading | undefined,
  messageId: string | undefined
) => {
  if (
    !messageId ||
    !current?.replies ||
    current.mailboxId !== source?.mailboxId ||
    current.replies !== source.replies ||
    source.replies.get(source.threadId) !== messageId
  ) {
    return current;
  }
  const position = current.queue.findIndex(
    (entry) =>
      entry.mailboxId === source.mailboxId && entry.threadId === source.threadId
  );
  if (position === -1) {
    return current;
  }
  const queue = current.queue.filter((_, index) => index !== position);
  const threadId =
    source.threadId === current.threadId
      ? (queue[position] ?? queue[0])?.threadId
      : current.threadId;
  return threadId ? { ...current, queue, threadId } : undefined;
};

export const Workspace = ({
  client,
  mailbox,
  mailboxes,
  selectMailbox,
  signOut,
}: {
  client: MobileClient;
  mailbox: Mailbox;
  mailboxes: Mailbox[];
  selectMailbox: (id: string) => void;
  signOut: () => Promise<void>;
}) => {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const drawer = useRef<DrawerLayoutMethods>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("Mail");
  const [visited, setVisited] = useState<ReadonlySet<Tab>>(
    () => new Set(["Mail"])
  );
  const [location, setLocation] = useState<Location>({
    folder: mailbox.capabilities.categories.includes("inbox")
      ? "inbox"
      : (mailbox.capabilities.categories[0] ?? "all"),
    view: "mail",
  });
  const [page, setPage] = useState<
    "settings" | "billing" | "reminders" | "tools"
  >();
  const [focusDay, setFocusDay] = useState<{ date: Date }>();
  const [visibility, setVisibility] = useState<ReadonlyMap<string, boolean>>(
    () => new Map()
  );
  const [searching, setSearching] = useState(false);
  const [lookups, setLookups] = useState<LookupLayer[]>([]);
  const [baseReading, setBaseReading] = useState<Reading>();
  const lookup = lookups.at(-1);
  const reading = lookup ? lookup.reading : baseReading;
  const setReading = (next: Reading | undefined) => {
    if (lookup) {
      setLookups((stack) => {
        const top = stack.at(-1);
        return top === lookup
          ? [...stack.slice(0, -1), { ...top, reading: next }]
          : stack;
      });
    } else {
      setBaseReading(next);
    }
  };
  const [compose, setCompose] = useState<{
    mailboxId: string;
    target: ComposeTarget;
    origin?: Reading;
  }>();
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [keyboard, setKeyboard] = useState(false);
  const mailboxId = mailbox.id;
  const mailboxName = mailbox.displayName || mailbox.emailAddress;
  const owner = (id?: string) =>
    mailboxes.find(
      (item) => item.id === id && item.connectionStatus === "connected"
    );
  const readerMailbox = owner(reading?.mailboxId);
  const composeMailbox = owner(compose?.mailboxId);
  const lookupMailbox = owner(lookup?.mailboxId);
  const composeSource =
    compose?.origin && compose.origin.mailboxId === compose.mailboxId
      ? compose.origin
      : undefined;
  if (reading && !readerMailbox) {
    setReading(undefined);
  }
  if (compose && !composeMailbox) {
    setCompose(undefined);
  }
  if (lookup && !lookupMailbox) {
    setLookups([]);
  }
  const blocked = !!page || !!reading || !!compose || !!lookup || searching;
  const bottomInset =
    keyboard || searching
      ? 0
      : Math.max(insets.bottom, 12) + (Platform.OS === "ios" ? 76 : 72);
  const openDrawer = () => {
    Keyboard.dismiss();
    drawer.current?.openDrawer();
  };
  const closeDrawer = () => drawer.current?.closeDrawer();
  const select = (next: Tab) => {
    if (next !== tab) {
      Keyboard.dismiss();
      if (next !== "Calendar") {
        setFocusDay(undefined);
      }
    }
    setTab(next);
    if (!visited.has(next)) {
      setVisited((previous) => new Set(previous).add(next));
    }
  };
  const shared = { bottomInset, client, mailboxId, openDrawer };
  const openThread = (
    threadId: string,
    queue: string[],
    folder: Reading["folder"] = "active",
    source = mailboxId
  ) => {
    setReading({
      folder,
      mailboxId: source,
      queue: queue.map((id) => ({ mailboxId: source, threadId: id })),
      threadId,
    });
  };
  const openMessage = (threadId: string) => {
    openThread(threadId, [threadId]);
  };
  const closePage = () => {
    setPage(undefined);
  };
  const closeReader = () => {
    setReading(undefined);
  };
  const navigate = (next: Location) => {
    closePage();
    setSearching(false);
    setLocation(next);
    select("Mail");
    closeDrawer();
  };
  const closeLookup = () => {
    setLookups((stack) => stack.slice(0, -1));
  };
  const openLookup = (next: Lookup) => {
    Keyboard.dismiss();
    setLookups((stack) => [...stack, next]);
  };
  const openReminders = () => {
    closeDrawer();
    setPage("reminders");
  };
  const goBack = useEffectEvent(() => {
    if (drawerOpen) {
      closeDrawer();
    } else if (reading) {
      closeReader();
    } else if (lookup) {
      closeLookup();
    } else if (page) {
      closePage();
    } else if (searching) {
      setSearching(false);
    } else if (tab !== "Mail") {
      select("Mail");
    } else if (
      location.view !== "mail" &&
      mailbox.capabilities.categories.includes("inbox")
    ) {
      setLocation({ folder: "inbox", view: "mail" });
    } else {
      return false;
    }
    return true;
  });
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => {
      setKeyboard(true);
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => {
      setKeyboard(false);
    });
    const sub = BackHandler.addEventListener("hardwareBackPress", () =>
      goBack()
    );
    return () => {
      show.remove();
      hide.remove();
      sub.remove();
    };
  }, []);

  let backLabel =
    location.view === "mail"
      ? (location.label?.name ?? mailFolders[location.folder])
      : destinations[location.view].title;
  if (lookup) {
    backLabel = lookup.kind === "files" ? "Files" : "Search";
  } else if (page === "tools") {
    backLabel = "Mail tools";
  } else if (page === "reminders") {
    backLabel = "Reminders";
  } else if (tab === "Assistant") {
    backLabel = "Assistant";
  } else if (searching) {
    backLabel = "Search";
  }
  const available =
    reading?.queue.filter((entry) => owner(entry.mailboxId)) ?? [];
  const index = available.findIndex(
    (entry) =>
      entry.threadId === reading?.threadId &&
      entry.mailboxId === reading.mailboxId
  );
  const step = (delta: number) => {
    const entry = index + delta < 0 ? undefined : available.at(index + delta);
    return reading && entry
      ? () => {
          setReading({ ...reading, ...entry });
        }
      : undefined;
  };
  const overlayStyle = [
    StyleSheet.absoluteFill,
    { backgroundColor: colors.background },
  ];
  const renderList = (
    source: Mailbox,
    list: Extract<Location, { view: "mail" }>,
    query?: SearchState
  ) => (
    <Mail
      key={JSON.stringify([source.id, list.folder, list.label?.id, query])}
      client={client}
      openDrawer={openDrawer}
      bottomInset={query ? 0 : bottomInset}
      mailboxId={source.id}
      provider={source.provider}
      mailboxName={source.displayName || source.emailAddress}
      capabilities={source.capabilities}
      folder={list.folder}
      labelId={list.label?.id}
      labelName={list.label?.name}
      initialSearch={query}
      searching={!!query || searching}
      onSearchingChange={query ? closeLookup : setSearching}
      onOpenThread={(id, queue, folder) => {
        openThread(id, queue, folder, source.id);
      }}
      onCompose={(draftId) => {
        setCompose({
          mailboxId: source.id,
          target: draftId ? { draftId, kind: "draft" } : { kind: "new" },
        });
      }}
    />
  );
  const renderMail = () => {
    switch (location.view) {
      case "mail": {
        return renderList(mailbox, location);
      }
      case "files": {
        return (
          <Files
            {...shared}
            mailbox={mailbox}
            filename=""
            openThread={openThread}
          />
        );
      }
      case "unified": {
        return (
          <AllInboxes
            {...shared}
            mailboxes={mailboxes}
            openThread={(source, id, queue) => {
              setReading({
                folder: "active",
                mailboxId: source,
                queue,
                threadId: id,
              });
            }}
          />
        );
      }
      case "replies":
      case "today": {
        return (
          <Agenda
            key={location.view}
            {...shared}
            mailbox={mailbox}
            visibility={visibility}
            repliesOnly={location.view === "replies"}
            openCalendar={(date) => {
              setFocusDay({ date });
              select("Calendar");
            }}
            openInbox={() => {
              navigate({ folder: "inbox", view: "mail" });
            }}
            openReminders={openReminders}
            openSearch={(text) => {
              openLookup({
                kind: "search",
                mailboxId,
                query: { ...emptySearch, text },
              });
            }}
            openThread={openThread}
            openReplies={(entries) => {
              const first = entries.at(0);
              if (!first) {
                return;
              }
              setReading({
                folder: "active",
                mailboxId,
                queue: entries.map(({ threadId }) => ({ mailboxId, threadId })),
                replies: new Map(
                  entries.map((entry) => [entry.threadId, entry.messageId])
                ),
                threadId: first.threadId,
              });
            }}
          />
        );
      }
      default: {
        return null;
      }
    }
  };
  const replyId = reading?.replies?.get(reading.threadId);
  const hidden = !!page || !!reading || !!lookup || drawerOpen;
  return (
    <MailLabelProvider>
      <DrawerLayout
        ref={drawer}
        drawerWidth={Math.min(354, width * 0.81)}
        drawerBackgroundColor={colors.canvas}
        overlayColor="rgba(0,0,0,0.54)"
        drawerLockMode={
          blocked ? DrawerLockMode.LOCKED_CLOSED : DrawerLockMode.UNLOCKED
        }
        edgeWidth={Platform.OS === "android" ? 54 : 32}
        keyboardDismissMode={DrawerKeyboardDismissMode.ON_DRAG}
        onDrawerOpen={() => {
          setDrawerOpen(true);
        }}
        onDrawerClose={() => {
          setDrawerOpen(false);
        }}
        renderNavigationView={() => (
          <Sidebar
            client={client}
            mailbox={mailbox}
            mailboxes={mailboxes}
            location={location}
            visible={drawerOpen}
            navigate={navigate}
            selectMailbox={(id) => {
              closeDrawer();
              selectMailbox(id);
            }}
            compose={() => {
              closeDrawer();
              setCompose({ mailboxId, target: { kind: "new" } });
            }}
            openSettings={() => {
              closeDrawer();
              setPage("settings");
            }}
            openTools={() => {
              closeDrawer();
              setPage("tools");
            }}
            openReminders={openReminders}
          />
        )}
      >
        <View
          className="flex-1"
          accessibilityElementsHidden={hidden}
          importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
        >
          <AppTabs tab={tab} select={select} hidden={blocked || keyboard}>
            {{
              Assistant: visited.has("Assistant") ? (
                <Assistant
                  {...shared}
                  organizationId={mailbox.organizationId}
                  mailboxLabel={mailboxName}
                  openMessage={openMessage}
                  openPlans={() => {
                    setPage("billing");
                  }}
                />
              ) : null,
              Calendar: visited.has("Calendar") ? (
                <Calendar
                  {...shared}
                  focusDay={focusDay}
                  visibility={visibility}
                  setVisibility={setVisibility}
                />
              ) : null,
              Mail: renderMail(),
            }}
          </AppTabs>
        </View>
        {page && (
          <Animated.View
            entering={enter}
            style={overlayStyle}
            accessibilityViewIsModal
            accessibilityElementsHidden={!!reading || !!lookup}
            importantForAccessibility={
              reading || lookup ? "no-hide-descendants" : "auto"
            }
          >
            {(page === "settings" || page === "billing") && (
              <Settings
                client={client}
                mailboxId={mailboxId}
                organizationId={mailbox.organizationId}
                initialBilling={page === "billing"}
                onBack={closePage}
                signOut={signOut}
              />
            )}
            {page === "reminders" && (
              <Reminders
                client={client}
                mailboxId={mailboxId}
                onBack={closePage}
                openMessage={openMessage}
              />
            )}
            {page === "tools" && (
              <MailTools
                client={client}
                mailbox={mailbox}
                active={!reading && !lookup}
                onBack={closePage}
                openLabel={(label) => {
                  navigate({ folder: "all", label, view: "mail" });
                }}
                openThread={openMessage}
              />
            )}
          </Animated.View>
        )}
        {lookup && lookupMailbox && (
          <Animated.View
            entering={enter}
            style={overlayStyle}
            accessibilityViewIsModal
            accessibilityElementsHidden={!!reading}
            importantForAccessibility={reading ? "no-hide-descendants" : "auto"}
          >
            {lookup.kind === "files" ? (
              <Files
                key={JSON.stringify([
                  lookup.mailboxId,
                  lookup.filename,
                  lookup.threadId,
                ])}
                mailbox={lookupMailbox}
                client={client}
                bottomInset={insets.bottom}
                openDrawer={openDrawer}
                openThread={(id, queue) => {
                  openThread(id, queue, "active", lookup.mailboxId);
                }}
                filename={lookup.filename}
                threadId={lookup.threadId}
                onBack={closeLookup}
              />
            ) : (
              renderList(
                lookupMailbox,
                { folder: "all", view: "mail" },
                lookup.query
              )
            )}
          </Animated.View>
        )}
        {reading && readerMailbox && (
          <Animated.View
            entering={enter}
            style={overlayStyle}
            accessibilityViewIsModal
          >
            <ConversationReader
              backLabel={backLabel}
              provider={readerMailbox.provider}
              client={client}
              mailboxId={readerMailbox.id}
              mailboxAddress={readerMailbox.emailAddress}
              showMailbox={location.view === "unified" && tab === "Mail"}
              senderDomain={readerMailbox.senderDomain}
              capabilities={readerMailbox.capabilities}
              folder={reading.folder}
              threadId={reading.threadId}
              onBack={closeReader}
              replyMessageId={replyId}
              replyPending={
                !!replyId &&
                deliveries.some(
                  (item) =>
                    item.delivery.mailboxId === reading.mailboxId &&
                    item.reply?.sourceThreadId === reading.threadId &&
                    item.reply.sourceMessageId === replyId
                )
              }
              onDone={
                reading.replies
                  ? () => {
                      setBaseReading((current) =>
                        finishReply(current, reading, replyId)
                      );
                    }
                  : (step(1) ?? closeReader)
              }
              onCompose={(target) => {
                setCompose({
                  mailboxId: readerMailbox.id,
                  origin: reading.replies ? reading : undefined,
                  target,
                });
              }}
              onSearch={(query) => {
                openLookup({
                  kind: "search",
                  mailboxId: readerMailbox.id,
                  query,
                });
              }}
              onFiles={(filename) => {
                openLookup({
                  filename: filename ?? "",
                  kind: "files",
                  mailboxId: readerMailbox.id,
                  threadId: filename ? undefined : reading.threadId,
                });
              }}
              navigation={
                index !== -1 && available.length > 1
                  ? {
                      label: `${String(index + 1)} of ${String(available.length)}`,
                      onNext: step(1),
                      onPrevious: step(-1),
                    }
                  : undefined
              }
            />
          </Animated.View>
        )}
        {compose && composeMailbox && (
          <Composer
            key={composeMailbox.id}
            client={client}
            mailbox={composeMailbox}
            target={compose.target}
            onClose={() => {
              setCompose(undefined);
            }}
            onConfirmed={(reply) => {
              if (reply && reply.sourceThreadId === composeSource?.threadId) {
                setBaseReading((current) =>
                  finishReply(current, composeSource, reply.sourceMessageId)
                );
              }
            }}
            onSent={(delivery, reply) => {
              const source =
                delivery.mailboxId === composeSource?.mailboxId &&
                reply?.sourceThreadId === composeSource.threadId
                  ? composeSource
                  : undefined;
              if (delivery.status === "accepted") {
                setBaseReading((current) =>
                  finishReply(current, source, reply?.sourceMessageId)
                );
              }
              setDeliveries((current) => [
                ...current,
                { delivery, reading: source, reply },
              ]);
            }}
          />
        )}
        {deliveries.map(({ delivery, reply, reading: source }, position) => (
          <SendNotice
            key={JSON.stringify([delivery.mailboxId, delivery.sendOperationId])}
            client={client}
            delivery={delivery}
            visible={position === deliveries.length - 1}
            bottom={Math.max(insets.bottom, 12) + 76}
            restore={(draftId) => {
              if (
                source?.replies &&
                reply?.sourceMessageId === source.replies.get(source.threadId)
              ) {
                setBaseReading((current) =>
                  current &&
                  current.replies === source.replies &&
                  current.queue.some(
                    (entry) =>
                      entry.mailboxId === source.mailboxId &&
                      entry.threadId === source.threadId
                  )
                    ? { ...current, threadId: source.threadId }
                    : current
                );
              }
              setCompose(
                (current) =>
                  current ?? {
                    mailboxId: delivery.mailboxId,
                    origin: source,
                    target: { draftId, kind: "draft" },
                  }
              );
            }}
            close={(accepted) => {
              if (accepted && delivery.status !== "accepted") {
                setBaseReading((current) =>
                  finishReply(current, source, reply?.sourceMessageId)
                );
              }
              setDeliveries((current) =>
                current.filter(
                  (entry) =>
                    entry.delivery.mailboxId !== delivery.mailboxId ||
                    entry.delivery.sendOperationId !== delivery.sendOperationId
                )
              );
            }}
          />
        ))}
      </DrawerLayout>
    </MailLabelProvider>
  );
};
