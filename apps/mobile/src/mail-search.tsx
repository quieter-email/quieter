import { parseNaturalLanguageMailSearch } from "@quieter/mail/natural-language-search";
import {
  getConflictingSearchScope,
  hasGroupedMailSearch,
  isMailSearchFilterSupported,
  isRepeatableMailSearchFilter,
  serializeStructuredSearchState,
} from "@quieter/mail/search";
import type {
  MailboxProvider,
  MailSearchFilter,
  StructuredMailSearch,
} from "@quieter/mail/search";
import { getMailSearchIssue } from "@quieter/mail/search-expression";
import {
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
const groups = [
  {
    fields: [
      { icon: "AtSign", name: "From", type: "from" },
      { icon: "AtSign", name: "To", type: "to" },
      { icon: "AtSign", name: "Cc", type: "cc" },
      { icon: "AtSign", name: "Bcc", type: "bcc" },
    ],
    title: "People",
  },
  {
    fields: [
      { icon: "Mail", name: "Subject", type: "subject" },
      { icon: "FileText", name: "Filename", type: "filename" },
      { icon: "FileText", name: "Content", type: "content" },
    ],
    title: "Content",
  },
  {
    fields: [
      { icon: "CalendarDays", name: "After", type: "after" },
      { icon: "CalendarDays", name: "Before", type: "before" },
      { icon: "Calendar", name: "Older than", type: "older_than" },
      { icon: "Calendar", name: "Newer than", type: "newer_than" },
    ],
    title: "Dates",
  },
  {
    fields: [{ icon: "Tag", name: "Label", type: "label" }],
    title: "Labels",
  },
] as const;
const fields = groups.flatMap(({ fields: entries }) => [...entries]);
const statuses = [
  { filter: { type: "is", value: "unread" }, label: "Unread" },
  { filter: { type: "is", value: "read" }, label: "Read" },
  { filter: { type: "has", value: "attachment" }, label: "With files" },
] as const;
const directions = [
  { filter: { type: "is", value: "inbound" }, label: "Inbound" },
  { filter: { type: "is", value: "outbound" }, label: "Outbound" },
  { filter: { type: "is", value: "spam" }, label: "Spam" },
  { filter: { type: "is", value: "trash" }, label: "Trash" },
] as const;
const switches = [...statuses, ...directions];
type Choice = (typeof switches)[number];
const choiceFor = (filter: MailSearchFilter): Choice | undefined => {
  if (filter.type !== "is" && filter.type !== "has") {
    return undefined;
  }
  return switches.find(
    (item) =>
      item.filter.type === filter.type && item.filter.value === filter.value
  );
};
const chipTitle = (filter: MailSearchFilter) => {
  const name =
    fields.find((field) => field.type === filter.type)?.name ?? filter.type;
  return (
    (filter.negated === true ? "Not " : "") +
    (choiceFor(filter)?.label ?? `${name} ${filter.value}`)
  );
};

export const FilterChips = <T extends { label: string }>({
  options,
  selected,
  onPick,
}: {
  options: readonly T[];
  selected: (option: T) => boolean;
  onPick: (option: T) => void;
}) => {
  const colors = useColors();
  return (
    <View style={styles.options}>
      {options.map((option) => {
        const active = selected(option);
        return (
          <Pressable
            key={option.label}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            style={({ pressed }) => [styles.optionTouch, pressed && styles.dim]}
            onPress={() => {
              onPick(option);
            }}
          >
            <View
              style={[
                styles.option,
                active && { backgroundColor: colors.active },
              ]}
            >
              <Text
                style={[
                  styles.optionText,
                  { color: active ? colors.text : colors.muted },
                ]}
              >
                {option.label}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
};

const fieldPlaceholder = (type: MailSearchFilter["type"]) => {
  if (type === "before" || type === "after") {
    return "YYYY-MM-DD";
  }
  if (type === "older_than" || type === "newer_than") {
    return "7d, 1m, 1y";
  }
  return "Any";
};

type SearchProps = {
  state: SearchState;
  setState: (next: SearchState) => void;
  folders: MailFolder[];
  provider: MailboxProvider;
};
const Filters = ({
  state,
  setState,
  folders,
  provider,
  close,
  submit,
  message,
  children,
}: SearchProps & {
  close: () => void;
  message: React.ReactNode;
  submit: () => void;
  children: React.ReactNode;
}) => {
  const colors = useColors();
  const [choosingFolder, setChoosingFolder] = useState(false);
  const [copies, setCopies] = useState(false);
  const scope = state.folder === "all" ? undefined : state.folder;
  const allowed = (filter: MailSearchFilter) =>
    isMailSearchFilterSupported(provider, filter, scope) &&
    getConflictingSearchScope(scope, filter) === null;
  const availableStatus = statuses.filter(({ filter }) => allowed(filter));
  const availableDirections = directions.filter(({ filter }) =>
    allowed(filter)
  );
  const selected = (choice: Choice) =>
    state.filters.some(
      (item) => item.negated !== true && choiceFor(item) === choice
    );
  const toggle = (choice: Choice) => {
    const remaining = state.filters.filter((filter) => {
      if (choiceFor(filter) === choice) {
        return false;
      }
      if (filter.type !== "is" || choice.filter.type !== "is") {
        return true;
      }
      return ![
        ["unread", "read"],
        ["inbound", "outbound"],
      ].some(
        (pair) =>
          pair.includes(choice.filter.value) && pair.includes(filter.value)
      );
    });
    setState({
      ...state,
      filters: selected(choice) ? remaining : [...remaining, choice.filter],
    });
  };
  const applied = state.filters.flatMap((filter, index) => {
    const choice = choiceFor(filter);
    if (choice && allowed(filter) && filter.negated !== true) {
      return [];
    }
    return [{ filter, index }];
  });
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
            <IconButton
              label="Clear filters"
              name="X"
              onPress={() => {
                setChoosingFolder(false);
                setCopies(false);
                setState(emptySearch);
              }}
            />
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
              style={styles.line}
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
            {applied.length > 0 && (
              <Text style={[styles.section, { color: colors.muted }]}>
                Applied
              </Text>
            )}
            {applied.map(({ filter, index }) => {
              const field = fields.find((item) => item.type === filter.type);
              return (
                <View
                  key={filter.type + String(index)}
                  style={[styles.line, styles.applied]}
                >
                  <Icon
                    name={field?.icon ?? "SlidersHorizontal"}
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
                        placeholder={fieldPlaceholder(filter.type)}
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
            {availableStatus.length > 0 && (
              <>
                <Text style={[styles.section, { color: colors.text }]}>
                  Status
                </Text>
                <FilterChips
                  options={availableStatus}
                  selected={selected}
                  onPick={toggle}
                />
              </>
            )}
            {groups.map(({ title, fields: entries }) => {
              const available = entries.filter(
                ({ type }) =>
                  allowed({ type, value: "" }) &&
                  !state.filters.some(
                    (item) =>
                      item.type === type &&
                      (!isRepeatableMailSearchFilter(type) ||
                        !item.value.trim())
                  )
              );
              if (!available.length) {
                return null;
              }
              return (
                <View key={title}>
                  <Text style={[styles.section, { color: colors.text }]}>
                    {title}
                  </Text>
                  {available.map(({ icon, type, name }) => {
                    if (
                      !copies &&
                      type === "bcc" &&
                      available.some((item) => item.type === "cc")
                    ) {
                      return null;
                    }
                    const expand = !copies && type === "cc";
                    return (
                      <Pressable
                        key={type}
                        accessibilityRole="button"
                        style={({ pressed }) => [
                          styles.line,
                          pressed && styles.dim,
                        ]}
                        onPress={() => {
                          if (expand) {
                            setCopies(true);
                            return;
                          }
                          setState({
                            ...state,
                            filters: [...state.filters, { type, value: "" }],
                          });
                        }}
                      >
                        <Icon
                          name={expand ? "Plus" : icon}
                          color={colors.muted}
                          size={16}
                        />
                        <Text
                          style={[
                            styles.grow,
                            styles.body,
                            { color: colors.text },
                          ]}
                        >
                          {expand ? "Cc or Bcc" : name}
                        </Text>
                        <Icon
                          name="ChevronRight"
                          color={colors.muted}
                          size={14}
                        />
                      </Pressable>
                    );
                  })}
                </View>
              );
            })}
            {availableDirections.length > 0 && (
              <>
                <Text style={[styles.section, { color: colors.text }]}>
                  Direction and placement
                </Text>
                <FilterChips
                  options={availableDirections}
                  selected={selected}
                  onPick={toggle}
                />
              </>
            )}
          </ScrollView>
          {message}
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
  const validate = (next: SearchState, strict: boolean) => {
    if (next.filters.some((filter) => !filter.value.trim())) {
      setFeedback("Enter a value for each filter or remove unused filters.");
      return false;
    }
    const scope = next.folder === "all" ? undefined : next.folder;
    const conflict = next.filters
      .map((filter) => getConflictingSearchScope(scope, filter))
      .find(Boolean);
    if (conflict) {
      setFeedback(
        `Choose ${mailFolders[conflict]} or remove the conflicting filter.`
      );
      return false;
    }
    const issue = getMailSearchIssue(
      serializeStructuredSearchState(next),
      [provider],
      scope,
      { strict }
    );
    if (issue) {
      setFeedback(issue);
      return false;
    }
    return true;
  };
  const apply = ({ text, filters }: StructuredMailSearch) => {
    if (filters.length === 0) {
      setFeedback("No filters recognized. Try adding them manually.");
      return;
    }
    const next = {
      ...queryState,
      filters: [...queryState.filters, ...filters],
      text,
    };
    if (validate(next, true)) {
      change(next);
    }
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
    if (draft && validate(draft, false)) {
      setState(draft);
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
        !hasGroupedMailSearch(queryState.text) &&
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
          message={message}
        >
          {queryField}
        </Filters>
      )}
    </>
  );
};

const styles = StyleSheet.create({
  applied: { marginRight: -14 },
  body: { fontSize: 14 },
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
  content: { paddingBottom: 20, paddingHorizontal: 20 },
  dim: { opacity: 0.6 },
  exclude: { justifyContent: "center", minHeight: 48 },
  field: {
    alignItems: "center",
    borderRadius: 10,
    flexDirection: "row",
    paddingLeft: 13,
  },
  filters: { gap: 8, paddingHorizontal: 20, paddingTop: 8 },
  folderOption: { paddingLeft: 31 },
  footer: { padding: 20 },
  grow: { flex: 1, minWidth: 0 },
  input: { flex: 1, fontSize: 15, minHeight: 44, minWidth: 0, paddingLeft: 10 },
  line: { alignItems: "center", flexDirection: "row", gap: 14, minHeight: 50 },
  message: { paddingHorizontal: 20, paddingVertical: 10 },
  option: {
    borderRadius: 10,
    justifyContent: "center",
    minHeight: 34,
    paddingHorizontal: 12,
  },
  optionText: { fontSize: 14 },
  optionTouch: { justifyContent: "center", minHeight: 48 },
  options: { columnGap: 12, flexDirection: "row", flexWrap: "wrap" },
  progress: { width: 48 },
  section: { fontSize: 14, fontWeight: "500", marginBottom: 8, marginTop: 16 },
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
