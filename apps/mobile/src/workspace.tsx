import { useColors } from "@quieter/ui-native";
import { useEffect, useRef, useState } from "react";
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

import { Assistant } from "./assistant";
import { Calendar } from "./calendar";
import { Composer } from "./compose";
import type { ComposeDelivery, ComposeTarget } from "./compose-model";
import type { MobileClient } from "./data";
import { Mail } from "./mail";
import { mailFolders } from "./mail-data";
import { ConversationReader } from "./reader";
import { Reminders } from "./reminders";
import { SendNotice } from "./send-notice";
import { Settings } from "./settings";
import { Sidebar } from "./sidebar";
import type { Location, Mailbox } from "./sidebar";
import { AppTabs } from "./tabs";
import type { Tab } from "./tabs";

type Reading = {
  threadId: string;
  queue: string[];
  folder: "active" | "spam" | "trash";
};
const enter = FadeInRight.duration(180).reduceMotion(ReduceMotion.System);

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
  });
  const [page, setPage] = useState<"settings" | "reminders">();
  const [searching, setSearching] = useState(false);
  const [reading, setReading] = useState<Reading>();
  const [target, setTarget] = useState<ComposeTarget>();
  const [deliveries, setDeliveries] = useState<ComposeDelivery[]>([]);
  const [keyboard, setKeyboard] = useState(false);
  const mailboxId = mailbox.id;
  const mailboxName = mailbox.displayName || mailbox.emailAddress;
  const mailProps = {
    client,
    mailboxAddress: mailbox.emailAddress,
    mailboxId,
    senderDomain: mailbox.senderDomain,
  };
  const blocked = !!page || !!reading || !!target || searching;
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
    }
    setTab(next);
    if (!visited.has(next)) {
      setVisited((previous) => new Set(previous).add(next));
    }
  };
  const shared = { bottomInset, client, mailboxId, openDrawer };
  const openMessage = (threadId: string) => {
    setReading({ folder: "active", queue: [threadId], threadId });
  };
  const closePage = () => {
    setPage(undefined);
  };
  const closeReader = () => {
    setReading(undefined);
  };

  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => {
      setKeyboard(true);
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => {
      setKeyboard(false);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (drawerOpen) {
        closeDrawer();
      } else if (reading) {
        closeReader();
      } else if (page) {
        closePage();
      } else if (searching) {
        setSearching(false);
      } else if (tab === "Mail") {
        return false;
      } else {
        setTab("Mail");
      }
      return true;
    });
    return () => {
      sub.remove();
    };
  }, [drawerOpen, reading, page, searching, tab]);

  let backLabel = location.label?.name ?? mailFolders[location.folder];
  if (page === "reminders") {
    backLabel = "Reminders";
  } else if (tab === "Assistant") {
    backLabel = "Assistant";
  } else if (searching) {
    backLabel = "Search";
  }
  const index = reading?.queue.indexOf(reading.threadId) ?? -1;
  const step = (delta: number) => {
    const threadId = reading?.queue[index + delta];
    return reading && threadId
      ? () => {
          setReading({ ...reading, threadId });
        }
      : undefined;
  };
  const overlayStyle = [
    StyleSheet.absoluteFill,
    { backgroundColor: colors.background },
  ];

  return (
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
          navigate={(next) => {
            setLocation(next);
            select("Mail");
            closeDrawer();
          }}
          selectMailbox={(id) => {
            closeDrawer();
            selectMailbox(id);
          }}
          compose={() => {
            closeDrawer();
            setTarget({ kind: "new" });
          }}
          openSettings={() => {
            closeDrawer();
            setPage("settings");
          }}
          openReminders={() => {
            closeDrawer();
            setPage("reminders");
          }}
        />
      )}
    >
      <View
        className="flex-1"
        accessibilityElementsHidden={!!page || !!reading || drawerOpen}
        importantForAccessibility={
          page || reading || drawerOpen ? "no-hide-descendants" : "auto"
        }
      >
        <AppTabs tab={tab} select={select} hidden={blocked || keyboard}>
          {{
            Assistant: visited.has("Assistant") ? (
              <Assistant
                {...shared}
                mailboxLabel={mailboxName}
                openMessage={openMessage}
              />
            ) : null,
            Calendar: visited.has("Calendar") ? <Calendar {...shared} /> : null,
            Mail: (
              <Mail
                {...shared}
                provider={mailbox.provider}
                mailboxName={mailboxName}
                capabilities={mailbox.capabilities}
                folder={location.folder}
                labelId={location.label?.id}
                labelName={location.label?.name}
                searching={searching}
                onSearchingChange={setSearching}
                onOpenThread={(threadId, queue, folder = "active") => {
                  setReading({ folder, queue, threadId });
                }}
                onCompose={(draftId) => {
                  setTarget(
                    draftId ? { draftId, kind: "draft" } : { kind: "new" }
                  );
                }}
              />
            ),
          }}
        </AppTabs>
      </View>
      {page && (
        <Animated.View
          entering={enter}
          style={overlayStyle}
          accessibilityViewIsModal
        >
          {page === "settings" ? (
            <Settings
              client={client}
              mailboxId={mailboxId}
              organizationId={mailbox.organizationId}
              onBack={closePage}
              signOut={signOut}
            />
          ) : (
            <Reminders
              client={client}
              mailboxId={mailboxId}
              onBack={closePage}
              openMessage={openMessage}
            />
          )}
        </Animated.View>
      )}
      {reading && (
        <Animated.View
          entering={enter}
          style={overlayStyle}
          accessibilityViewIsModal
        >
          <ConversationReader
            backLabel={backLabel}
            provider={mailbox.provider}
            {...mailProps}
            capabilities={mailbox.capabilities}
            folder={reading.folder}
            threadId={reading.threadId}
            onBack={closeReader}
            onDone={step(1) ?? closeReader}
            onCompose={setTarget}
            navigation={
              index >= 0 && reading.queue.length > 1
                ? {
                    label: `${String(index + 1)} of ${String(reading.queue.length)}`,
                    onNext: step(1),
                    onPrevious: step(-1),
                  }
                : undefined
            }
          />
        </Animated.View>
      )}
      {target && (
        <Composer
          {...mailProps}
          target={target}
          onClose={() => {
            setTarget(undefined);
          }}
          onSent={(delivery) => {
            setDeliveries((current) => [...current, delivery]);
          }}
        />
      )}
      {deliveries.map((delivery, position) => (
        <SendNotice
          key={delivery.sendOperationId}
          client={client}
          delivery={delivery}
          visible={position === deliveries.length - 1}
          bottom={Math.max(insets.bottom, 12) + 76}
          restore={(draftId) => {
            setTarget((current) => current ?? { draftId, kind: "draft" });
          }}
          close={() => {
            setDeliveries((current) =>
              current.filter(
                (entry) => entry.sendOperationId !== delivery.sendOperationId
              )
            );
          }}
        />
      ))}
    </DrawerLayout>
  );
};
