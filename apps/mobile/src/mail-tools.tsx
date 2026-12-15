import { mailboxLabelNamedColorSchema } from "@quieter/mail/mailbox-organization";
import type { MailboxLabelColor } from "@quieter/mail/mailbox-organization";
import type { RouterOutputs } from "@quieter/orpc-client";
import { Icon, IconButton, Text, useColors } from "@quieter/ui-native";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { labelColor } from "./label-color";
import { Actions, Rules } from "./mail-tools-automation";
import { ToolEditor, ToolField, ToolStatus } from "./mail-tools-editor";
import type { ToolProps } from "./mail-tools-editor";
import { Scheduled } from "./mail-tools-scheduled";
import { ReaderMenu } from "./reader-menu";
import type { ReaderMenuItem } from "./reader-menu";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSearchField,
  SettingsText,
} from "./settings-components";

type Label = RouterOutputs["mail"]["listLabels"][number];
type Snippet = RouterOutputs["mailSnippets"]["list"]["snippets"][number];
type ToolsProps = ToolProps & {
  active?: boolean;
  onBack: () => void;
  openLabel: (label: { id: string; name: string }) => void;
  openThread: (threadId: string) => void;
};

const destinations = [
  { icon: "Tags", name: "Labels" },
  { icon: "SlidersHorizontal", name: "Rules" },
  { icon: "FileText", name: "Snippets" },
  { icon: "History", name: "Actions" },
  { icon: "Clock", name: "Scheduled" },
] as const;
type Page = (typeof destinations)[number]["name"];

export const MailTools = ({
  client,
  mailbox,
  onBack,
  openLabel,
  openThread,
  active = true,
}: ToolsProps) => {
  const colors = useColors();
  const [page, setPage] = useState<Page>();
  const [startCreating, setStartCreating] = useState(false);
  const [editLabel, setEditLabel] = useState<Label | "new">();
  const { id: mailboxId, capabilities } = mailbox;
  const managed = mailbox.provider === "managed";
  const canEdit = capabilities.canManageLabels;
  const canManageRules = managed && mailbox.grantRole === "manager";
  const labels = useQuery(
    client.orpc.mail.listLabels.queryOptions({
      enabled:
        mailbox.provider !== "api" &&
        (!page || page === "Labels" || page === "Rules"),
      input: { mailboxId },
    })
  );
  const custom = labels.data?.filter((item) => item.type === "user") ?? [];
  const tools = destinations.filter((item) => {
    if (item.name === "Rules") {
      return canManageRules;
    }
    if (item.name === "Scheduled") {
      return capabilities.canSend;
    }
    return true;
  });
  const shared = { client, mailbox };
  useEffect(() => {
    const subscription =
      active && page
        ? BackHandler.addEventListener("hardwareBackPress", () => {
            setPage(undefined);
            return true;
          })
        : undefined;
    return () => {
      subscription?.remove();
    };
  }, [active, page]);
  const [search, setSearch] = useState("");
  const go = (next?: Page, create = false) => {
    setStartCreating(create);
    setSearch("");
    setPage(next);
  };
  const shortcuts: ReaderMenuItem[] = [];
  if (canEdit) {
    shortcuts.push({
      icon: "Tags",
      label: "New label",
      nativeIcon: "tag",
      onPress: () => {
        setEditLabel("new");
      },
    });
  }
  if (canManageRules) {
    shortcuts.push({
      icon: "SlidersHorizontal",
      label: "New rule",
      nativeIcon: "envelope",
      onPress: () => {
        go("Rules", true);
      },
    });
  }
  if (mailbox.grantRole !== "reader") {
    shortcuts.push({
      icon: "FileText",
      label: "New snippet",
      nativeIcon: "doc.text",
      onPress: () => {
        go("Snippets", true);
      },
    });
  }
  const names =
    page === "Labels"
      ? custom.filter((item) =>
          item.name.toLowerCase().includes(search.trim().toLowerCase())
        )
      : custom.filter((item) => item.visible).slice(0, 6);
  return (
    <SafeAreaView
      style={[styles.screen, { backgroundColor: colors.background }]}
    >
      <View style={styles.toolbar}>
        <IconButton
          name="ChevronLeft"
          label={page ? "Back to Mail tools" : "Back"}
          onPress={
            page
              ? () => {
                  go();
                }
              : onBack
          }
        />
        <Text
          accessibilityRole="header"
          style={[styles.heading, { color: colors.text }]}
        >
          {page ?? "Mail tools"}
        </Text>
        {!page && shortcuts.length > 0 && (
          <View style={styles.menu}>
            <ReaderMenu
              label="Mail tools menu"
              side="below"
              trigger="Ellipsis"
              groups={[shortcuts]}
            />
          </View>
        )}
      </View>
      <ScrollView
        key={page ?? "root"}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        <Text style={{ color: colors.muted }}>
          {mailbox.displayName || mailbox.emailAddress}
        </Text>
        {!page && (
          <SettingsGroup navigation>
            {tools.map((item) => (
              <SettingsRow
                key={item.name}
                icon={item.icon}
                label={item.name}
                onPress={() => {
                  go(item.name);
                }}
              />
            ))}
          </SettingsGroup>
        )}
        {(!page || page === "Labels") && (
          <View>
            {page === "Labels" && (
              <SettingsSearchField
                label="Search labels"
                value={search}
                onChange={setSearch}
              />
            )}
            <View style={styles.section}>
              <SettingsText strong>Labels</SettingsText>
              {canEdit && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    setEditLabel("new");
                  }}
                  style={styles.new}
                >
                  <Text style={{ color: colors.accent }}>New label</Text>
                </Pressable>
              )}
            </View>
            <ToolStatus
              query={labels}
              empty={names.length ? undefined : "No labels to show"}
            />
            {names.map((label) => (
              <View key={label.id} style={styles.labelRow}>
                <View
                  style={[
                    styles.dot,
                    { backgroundColor: labelColor(label.color) },
                  ]}
                />
                <View style={styles.screen}>
                  <SettingsRow
                    label={label.name}
                    subtitle={label.visible ? null : "Hidden from sidebar"}
                    onPress={() => {
                      openLabel({ id: label.id, name: label.name });
                    }}
                  />
                </View>
                {page === "Labels" && canEdit && (
                  <IconButton
                    label={`Edit ${label.name}`}
                    name="PenLine"
                    onPress={() => {
                      setEditLabel(label);
                    }}
                  />
                )}
              </View>
            ))}
            {editLabel !== undefined && canEdit && (
              <LabelEditor
                {...shared}
                label={editLabel === "new" ? undefined : editLabel}
                close={() => {
                  setEditLabel(undefined);
                }}
              />
            )}
          </View>
        )}
        {page === "Snippets" && (
          <Snippets {...shared} startCreating={startCreating} />
        )}
        {page === "Rules" && canManageRules && (
          <Rules {...shared} labels={custom} startCreating={startCreating} />
        )}
        {page === "Actions" && <Actions {...shared} openThread={openThread} />}
        {page === "Scheduled" && capabilities.canSend && (
          <Scheduled {...shared} />
        )}
      </ScrollView>
    </SafeAreaView>
  );
};

const LabelEditor = ({
  client,
  mailbox,
  label,
  close,
}: ToolProps & { label?: Label; close: () => void }) => {
  const [name, setName] = useState(label?.name ?? "");
  const [color, setColor] = useState<MailboxLabelColor | undefined>(
    label?.color ?? undefined
  );
  const mailboxId = mailbox.id;
  const mutation = useMutation({
    mutationFn: async (operation: "save" | "delete") => {
      const input = { color, mailboxId, name: name.trim() };
      if (!label) {
        await client.rpc.mail.createLabel(input);
      } else if (operation === "delete") {
        await client.rpc.mail.deleteLabel({ labelId: label.id, mailboxId });
      } else {
        await client.rpc.mail.updateLabel({ ...input, labelId: label.id });
      }
    },
    mutationKey: ["mail", mailboxId, "edit-label"],
    networkMode: "always",
    onSettled: async () => {
      await Promise.all([
        client.queryClient.invalidateQueries({
          queryKey: client.orpc.mail.listLabels.queryKey({
            input: { mailboxId },
          }),
        }),
        client.queryClient.invalidateQueries({ queryKey: ["mail", mailboxId] }),
      ]);
    },
    onSuccess: close,
  });
  return (
    <ToolEditor
      title={label ? "Edit label" : "New label"}
      close={close}
      busy={mutation.isPending}
      error={mutation.error}
      dirty={
        name !== (label?.name ?? "") || color !== (label?.color ?? undefined)
      }
      save={
        name.trim()
          ? () => {
              mutation.mutate("save");
            }
          : null
      }
      remove={
        label
          ? {
              confirm: () => {
                mutation.mutate("delete");
              },
              description:
                "This removes the label from conversations and keeps the mail.",
              title: "Delete label",
            }
          : undefined
      }
    >
      <ToolField
        label="Label name"
        limit={225}
        value={name}
        onChange={setName}
        disabled={mutation.isPending}
      />
      <SettingsText muted>Color</SettingsText>
      <View style={styles.swatches}>
        {mailboxLabelNamedColorSchema.options.map((option) => (
          <Pressable
            accessibilityRole="radio"
            accessibilityLabel={option}
            accessibilityState={{ checked: color === option }}
            key={option}
            disabled={mutation.isPending}
            onPress={() => {
              setColor(option);
            }}
            style={styles.swatch}
          >
            <Icon
              name={option === color ? "CircleCheck" : "Circle"}
              color={labelColor(option)}
              size={24}
              filled={option !== color}
            />
          </Pressable>
        ))}
      </View>
    </ToolEditor>
  );
};

const Snippets = ({
  client,
  mailbox,
  startCreating,
}: ToolProps & { startCreating: boolean }) => {
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState<Snippet | "new" | undefined>(
    startCreating ? "new" : undefined
  );
  const query = useQuery(
    client.orpc.mailSnippets.list.queryOptions({
      input: { mailboxId: mailbox.id },
    })
  );
  const filtered =
    query.data?.snippets.filter((item) =>
      [item.name, item.bodyText]
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase())
    ) ?? [];
  const canEdit = mailbox.grantRole !== "reader";
  return (
    <>
      <SettingsSearchField
        label="Search snippets"
        value={search}
        onChange={setSearch}
      />
      <SettingsGroup navigation>
        {canEdit && (
          <SettingsRow
            icon="Plus"
            label="New snippet"
            onPress={() => {
              setEdit("new");
            }}
          />
        )}
        <ToolStatus
          query={query}
          empty={filtered.length ? undefined : "No snippets to show"}
        />
        {filtered.map((item) => (
          <SettingsRow
            key={item.id}
            label={item.name}
            subtitle={
              item.bodyText.length > 90
                ? `${item.bodyText.slice(0, 90)}…`
                : item.bodyText
            }
            onPress={() => {
              setEdit(item);
            }}
          />
        ))}
      </SettingsGroup>
      {edit !== undefined && (
        <SnippetEditor
          client={client}
          mailbox={mailbox}
          snippet={edit === "new" ? undefined : edit}
          canEdit={canEdit}
          close={() => {
            setEdit(undefined);
          }}
        />
      )}
    </>
  );
};

const SnippetEditor = ({
  client,
  mailbox,
  snippet,
  close,
  canEdit,
}: ToolProps & { snippet?: Snippet; canEdit: boolean; close: () => void }) => {
  const [name, setName] = useState(snippet?.name ?? "");
  const [bodyText, setBodyText] = useState(snippet?.bodyText ?? "");
  const mailboxId = mailbox.id;
  const changedText = bodyText !== (snippet?.bodyText ?? "");
  const mutation = useMutation({
    mutationFn: async (operation: "save" | "delete") => {
      const input = { bodyText, mailboxId, name };
      if (!snippet) {
        await client.rpc.mailSnippets.create(input);
      } else if (operation === "delete") {
        await client.rpc.mailSnippets.delete({ id: snippet.id, mailboxId });
      } else {
        await client.rpc.mailSnippets.update({
          ...input,
          bodyHtml: changedText ? undefined : (snippet.bodyHtml ?? undefined),
          id: snippet.id,
        });
      }
    },
    mutationKey: ["mail", mailboxId, "edit-snippet"],
    networkMode: "always",
    onSettled: async () => {
      await client.queryClient.invalidateQueries({
        queryKey: client.orpc.mailSnippets.list.queryKey({
          input: { mailboxId },
        }),
      });
    },
    onSuccess: close,
  });
  if (!canEdit) {
    return (
      <ToolEditor title={name} close={close} busy={false} error={null}>
        <SettingsText>{bodyText}</SettingsText>
      </ToolEditor>
    );
  }
  return (
    <ToolEditor
      title={snippet ? "Edit snippet" : "New snippet"}
      close={close}
      busy={mutation.isPending}
      error={mutation.error}
      dirty={changedText || name !== (snippet?.name ?? "")}
      save={
        name.trim() && bodyText.trim()
          ? () => {
              mutation.mutate("save");
            }
          : null
      }
      remove={
        snippet
          ? {
              confirm: () => {
                mutation.mutate("delete");
              },
              description: "This removes the snippet from this mailbox.",
              title: "Delete snippet",
            }
          : undefined
      }
    >
      <ToolField
        value={name}
        label="Name"
        limit={120}
        onChange={setName}
        disabled={mutation.isPending}
      />
      <ToolField
        multiline
        value={bodyText}
        label="Snippet text"
        limit={100_000}
        onChange={setBodyText}
        disabled={mutation.isPending}
      />
      {snippet?.bodyHtml && (
        <SettingsText muted>
          Editing the text replaces this snippet’s formatting with plain text.
        </SettingsText>
      )}
    </ToolEditor>
  );
};

const styles = StyleSheet.create({
  content: { gap: 20, paddingBottom: 24, paddingHorizontal: 20 },
  dot: { borderRadius: 5, height: 10, marginHorizontal: 4, width: 10 },
  heading: { flex: 1, fontSize: 20, fontWeight: "500" },
  labelRow: { alignItems: "center", flexDirection: "row", gap: 12 },
  menu: { height: 50, width: 48 },
  new: { justifyContent: "center", minHeight: 48 },
  screen: { flex: 1 },
  section: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    minHeight: 48,
  },
  swatch: {
    alignItems: "center",
    height: 48,
    justifyContent: "center",
    width: 48,
  },
  swatches: { flexDirection: "row", flexWrap: "wrap" },
  toolbar: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: 56,
    paddingHorizontal: 4,
  },
});
