import { parseNaturalLanguageMailSearch } from "@quieter/mail/natural-language-search";
import type {
  MailboxProvider,
  MailSearchFilter,
  StructuredMailSearch,
} from "@quieter/mail/search";
import {
  Switch,
  Text,
  TextInput,
  Action,
  Icon,
  IconButton,
  useColors,
} from "@quieter/ui-native";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { MobileClient } from "./data";
import { mailFolders } from "./mail-data";
import type { MailFolder } from "./mail-data";
import { mailErrorMessage } from "./reader-error";

export type SearchState = StructuredMailSearch & { folder: MailFolder };
export const emptySearch: SearchState = {
  filters: [],
  folder: "all",
  text: "",
};
const fields = [
  { icon: "UserRound", name: "From", type: "from" },
  { icon: "AtSign", name: "To", type: "to" },
  { icon: "Mail", name: "Subject", type: "subject" },
  { icon: "Folder", name: "Label", type: "label" },
  { icon: "Calendar", name: "After", type: "after" },
  { icon: "Calendar", name: "Before", type: "before" },
] as const;
const switches = [
  {
    filter: { type: "has", value: "attachment" },
    icon: "Paperclip",
    name: "With files",
  },
  {
    filter: { type: "is", value: "unread" },
    icon: "MailOpen",
    name: "Unread only",
  },
] as const;

const chipTitle = (filter: MailSearchFilter) => {
  const choice = switches.find(
    (item) =>
      item.filter.type === filter.type && item.filter.value === filter.value
  );
  const name =
    fields.find((field) => field.type === filter.type)?.name ?? filter.type;
  return (
    (filter.negated === true ? "Not " : "") +
    (choice?.name ?? `${name} ${filter.value}`)
  );
};

type SearchProps = {
  state: SearchState;
  setState: (next: SearchState) => void;
  folders: MailFolder[];
  provider?: MailboxProvider;
};
const Filters = ({
  state,
  setState,
  folders,
  provider,
  close,
  submit,
  children,
}: SearchProps & {
  close: () => void;
  submit: () => void;
  children: React.ReactNode;
}) => {
  const colors = useColors();
  const [choosingFolder, setChoosingFolder] = useState(false);
  const replace = (index: number, next: MailSearchFilter) => {
    setState({
      ...state,
      filters: state.filters.map((item, i) => (i === index ? next : item)),
    });
  };
  return (
    <Modal animationType="slide" onRequestClose={close}>
      <SafeAreaView
        style={[styles.grow, { backgroundColor: colors.background }]}
      >
        <KeyboardAvoidingView
          style={styles.grow}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <View style={styles.toolbar}>
            <IconButton
              label="Back to search"
              name="ChevronLeft"
              onPress={close}
            />
            <Text
              accessibilityRole="header"
              style={[styles.grow, styles.title, { color: colors.text }]}
            >
              Search
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setChoosingFolder(false);
                setState(emptySearch);
              }}
              style={styles.clear}
            >
              <Text style={{ color: colors.muted }}>Clear</Text>
            </Pressable>
          </View>
          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
          >
            {children}
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: choosingFolder }}
              onPress={() => {
                Keyboard.dismiss();
                setChoosingFolder(!choosingFolder);
              }}
              style={[styles.line, styles.folder]}
            >
              <Icon name="Folder" color={colors.muted} />
              <Text style={[styles.grow, styles.body, { color: colors.text }]}>
                Folder
              </Text>
              <Text style={{ color: colors.muted }}>
                {mailFolders[state.folder]}
              </Text>
              <Icon
                name={choosingFolder ? "ChevronUp" : "ChevronDown"}
                size={15}
                color={colors.muted}
              />
            </Pressable>
            {choosingFolder &&
              folders.map((folder) => (
                <Pressable
                  key={folder}
                  accessibilityRole="button"
                  accessibilityState={{ selected: folder === state.folder }}
                  style={[styles.line, styles.folderOption]}
                  onPress={() => {
                    setState({ ...state, folder });
                    setChoosingFolder(false);
                  }}
                >
                  <Text
                    style={[styles.grow, styles.body, { color: colors.text }]}
                  >
                    {mailFolders[folder]}
                  </Text>
                  {folder === state.folder && (
                    <Icon name="Check" color={colors.primary} />
                  )}
                </Pressable>
              ))}
            {state.filters.length > 0 && (
              <Text style={[styles.section, { color: colors.muted }]}>
                Applied
              </Text>
            )}
            {state.filters.map((filter, index) => {
              const field = fields.find((item) => item.type === filter.type);
              const choice = switches.find(
                (item) =>
                  item.filter.type === filter.type &&
                  item.filter.value === filter.value
              );
              return (
                <View
                  key={filter.type + String(index)}
                  style={[styles.line, styles.applied]}
                >
                  <Icon
                    name={field?.icon ?? choice?.icon ?? "SlidersHorizontal"}
                    color={colors.muted}
                    size={17}
                  />
                  {field ? (
                    <>
                      <Text style={[styles.body, { color: colors.text }]}>
                        {filter.negated === true && field.type !== "label"
                          ? `Not ${field.name}`
                          : field.name}
                      </Text>
                      <TextInput
                        value={filter.value}
                        accessibilityLabel={field.name}
                        // oxlint-disable-next-line jsx-a11y/no-autofocus -- Focus the filter just added by the user.
                        autoFocus={filter.value === ""}
                        onChangeText={(value) => {
                          replace(index, { ...filter, value });
                        }}
                        autoCapitalize="none"
                        autoCorrect={false}
                        placeholder={
                          field.type === "after" || field.type === "before"
                            ? "YYYY-MM-DD"
                            : "Any"
                        }
                        placeholderTextColor={colors.muted}
                        style={[
                          styles.input,
                          styles.value,
                          { color: colors.text },
                        ]}
                      />
                      {field.type === "label" && (
                        <Pressable
                          accessibilityRole="switch"
                          accessibilityState={{
                            checked: filter.negated === true,
                          }}
                          accessibilityLabel="Exclude label"
                          style={styles.exclude}
                          onPress={() => {
                            replace(index, {
                              ...filter,
                              negated: filter.negated !== true,
                            });
                          }}
                        >
                          <Text style={{ color: colors.primary }}>
                            {filter.negated === true ? "Exclude" : "Include"}
                          </Text>
                        </Pressable>
                      )}
                    </>
                  ) : (
                    <Text
                      style={[styles.grow, styles.body, { color: colors.text }]}
                    >
                      {chipTitle(filter)}
                    </Text>
                  )}
                  <IconButton
                    name="X"
                    color={colors.muted}
                    label={`Remove ${chipTitle(filter)}`}
                    onPress={() => {
                      setState({
                        ...state,
                        filters: state.filters.filter((_, i) => i !== index),
                      });
                    }}
                  />
                </View>
              );
            })}
            {provider !== "api" && (
              <>
                <Text style={[styles.section, { color: colors.muted }]}>
                  Add filter
                </Text>
                {fields.map(({ type, icon, name }) =>
                  state.filters.some((item) => item.type === type) ? null : (
                    <Pressable
                      key={type}
                      accessibilityRole="button"
                      style={styles.line}
                      onPress={() => {
                        setState({
                          ...state,
                          filters: [...state.filters, { type, value: "" }],
                        });
                      }}
                    >
                      <Icon name={icon} size={17} color={colors.muted} />
                      <Text
                        style={[
                          styles.grow,
                          styles.body,
                          { color: colors.text },
                        ]}
                      >
                        {name}
                      </Text>
                      <Icon name="Plus" size={15} color={colors.muted} />
                    </Pressable>
                  )
                )}
                {switches.map(({ filter, name, icon }) =>
                  state.filters.some(
                    (item) =>
                      item.type === filter.type &&
                      item.value === filter.value &&
                      item.negated !== true
                  ) ? null : (
                    <View key={name} style={styles.line}>
                      <Icon name={icon} size={17} color={colors.muted} />
                      <Text
                        style={[
                          styles.grow,
                          styles.body,
                          { color: colors.text },
                        ]}
                      >
                        {name}
                      </Text>
                      <Switch
                        accessibilityLabel={name}
                        value={false}
                        onValueChange={() => {
                          setState({
                            ...state,
                            filters: [...state.filters, filter],
                          });
                        }}
                      />
                    </View>
                  )
                )}
              </>
            )}
          </ScrollView>
          <View style={styles.footer}>
            <Action label="Search" onPress={submit} />
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
};

export const SearchControls = ({
  state,
  setState,
  folders,
  provider,
  client,
  mailboxId,
  onBack,
  labels,
}: SearchProps & {
  client: MobileClient;
  mailboxId: string;
  onBack: () => void;
  labels: string[];
}) => {
  const colors = useColors();
  const [draft, setDraft] = useState<SearchState>();
  const queryState = draft ?? state;
  const interpret = useMutation(
    client.orpc.ai.interpretSearchQuery.mutationOptions()
  );
  const [feedback, setFeedback] = useState("");
  const change = (next: SearchState) => {
    interpret.reset();
    setFeedback("");
    if (draft) {
      setDraft(next);
    } else {
      setState(next);
    }
  };
  const apply = ({ text, filters }: StructuredMailSearch) => {
    if (filters.length === 0) {
      setFeedback("No filters recognized. Try adding them manually.");
      return;
    }
    change({
      ...queryState,
      filters: [...queryState.filters, ...filters],
      text,
    });
  };
  const convert = () => {
    Keyboard.dismiss();
    const query = queryState.text.trim();
    const local = parseNaturalLanguageMailSearch({ labels, text: query });
    if (local.filters.length) {
      apply(local);
      return;
    }
    interpret.mutate(
      {
        availableLabels: labels
          .filter((name) => name.length <= 120)
          .slice(0, 100),
        category: queryState.folder === "all" ? undefined : queryState.folder,
        mailboxId,
        query,
      },
      { onSuccess: apply }
    );
  };
  const close = () => {
    interpret.reset();
    setFeedback("");
    setDraft(undefined);
  };
  const submit = () => {
    if (draft) {
      setState({
        ...draft,
        filters: draft.filters.filter((filter) => filter.value.trim()),
      });
      close();
    }
  };
  const queryField = (
    <View style={[styles.field, { backgroundColor: colors.section }]}>
      {!queryState.text && (
        <Icon name="Search" size={16} color={colors.muted} />
      )}
      <TextInput
        accessibilityLabel="Search mail"
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- The user explicitly opened mobile search to type.
        autoFocus={!draft}
        autoCorrect={false}
        autoCapitalize="none"
        onChangeText={(text) => {
          change({ ...queryState, text });
        }}
        placeholder="Search mail"
        placeholderTextColor={colors.muted}
        returnKeyType="search"
        onSubmitEditing={submit}
        value={queryState.text}
        style={[
          styles.input,
          queryState.text.length > 0 && styles.typing,
          { color: colors.text },
        ]}
      />
      {interpret.isPending && (
        <ActivityIndicator
          style={styles.progress}
          accessibilityLabel="Finding filters"
          color={colors.muted}
        />
      )}
      {!interpret.isPending &&
        provider !== "api" &&
        queryState.text.trim().length > 0 && (
          <IconButton
            name="Sparkles"
            label="Turn my words into filters"
            color={colors.muted}
            onPress={convert}
          />
        )}
      {queryState.text.length > 0 && (
        <IconButton
          name="X"
          label="Clear search text"
          color={colors.muted}
          onPress={() => {
            change({ ...queryState, text: "" });
          }}
        />
      )}
    </View>
  );
  const message =
    interpret.error || feedback ? (
      <Text
        accessibilityRole="alert"
        style={[styles.message, { color: colors.muted }]}
      >
        {interpret.error
          ? mailErrorMessage(
              interpret.error,
              "Couldn’t read this search. Try again."
            )
          : feedback}
      </Text>
    ) : null;
  return (
    <>
      <View style={styles.toolbar}>
        <IconButton name="ChevronLeft" label="Close search" onPress={onBack} />
        <View style={styles.grow}>{queryField}</View>
        <IconButton
          name="SlidersHorizontal"
          label="Search filters"
          onPress={() => {
            Keyboard.dismiss();
            interpret.reset();
            setFeedback("");
            setDraft(state);
          }}
        />
      </View>
      {!draft && message}
      {(state.folder !== "all" || state.filters.length > 0) && (
        <ScrollView
          style={styles.chips}
          horizontal
          contentContainerStyle={styles.filters}
          keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false}
        >
          {state.folder !== "all" && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear folder"
              onPress={() => {
                change({ ...state, folder: "all" });
              }}
              style={[styles.chip, { backgroundColor: colors.control }]}
            >
              <Text style={{ color: colors.text }}>
                {mailFolders[state.folder]}
              </Text>
              <Icon name="X" size={14} />
            </Pressable>
          )}
          {state.filters.map((filter, index) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Remove ${chipTitle(filter)}`}
              key={chipTitle(filter) + String(index)}
              style={[styles.chip, { backgroundColor: colors.control }]}
              onPress={() => {
                change({
                  ...state,
                  filters: state.filters.filter((item) => item !== filter),
                });
              }}
            >
              <Text style={{ color: colors.text }}>{chipTitle(filter)}</Text>
              <Icon name="X" size={14} />
            </Pressable>
          ))}
        </ScrollView>
      )}
      {draft && (
        <Filters
          state={draft}
          provider={provider}
          folders={folders}
          close={close}
          setState={change}
          submit={submit}
        >
          {queryField}
          {message}
        </Filters>
      )}
    </>
  );
};

const styles = StyleSheet.create({
  applied: { marginRight: -14 },
  body: { fontSize: 15 },
  chip: {
    alignItems: "center",
    borderRadius: 10,
    flexDirection: "row",
    gap: 8,
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: 12,
  },
  chips: { flexGrow: 0, flexShrink: 0 },
  clear: { justifyContent: "center", minHeight: 50, paddingHorizontal: 20 },
  content: { paddingBottom: 20, paddingHorizontal: 20, paddingTop: 12 },
  exclude: { justifyContent: "center", minHeight: 48 },
  field: {
    alignItems: "center",
    borderRadius: 10,
    flexDirection: "row",
    paddingLeft: 13,
  },
  filters: { gap: 8, paddingHorizontal: 20, paddingTop: 8 },
  folder: { marginTop: 18 },
  folderOption: { paddingLeft: 31 },
  footer: { padding: 20 },
  grow: { flex: 1, minWidth: 0 },
  input: { flex: 1, fontSize: 15, minHeight: 44, minWidth: 0, paddingLeft: 10 },
  line: { alignItems: "center", flexDirection: "row", gap: 14, minHeight: 50 },
  message: { paddingHorizontal: 20, paddingVertical: 10 },
  progress: { width: 48 },
  section: { fontSize: 13, fontWeight: "500", marginBottom: 8, marginTop: 22 },
  title: { fontSize: 19, fontWeight: "500", letterSpacing: -0.55 },
  toolbar: {
    alignItems: "center",
    flexDirection: "row",
    minHeight: 56,
    paddingLeft: 4,
  },
  typing: { paddingLeft: 0 },
  value: { paddingLeft: 0, textAlign: "right" },
});
