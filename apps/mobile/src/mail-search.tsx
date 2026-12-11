import { parseNaturalLanguageMailSearch } from "@quieter/mail/natural-language-search";
import type {
  MailboxProvider,
  MailSearchFilter,
  StructuredMailSearch,
} from "@quieter/mail/search";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import type { MobileClient } from "./data";
import { mailFolders } from "./mail-data";
import type { MailFolder } from "./mail-data";
import { mailErrorMessage } from "./reader-error";
import { Action, Icon, IconButton, useColors } from "./ui";

export type SearchState = StructuredMailSearch & { folder: MailFolder };
export const emptySearch: SearchState = {
  filters: [],
  folder: "all",
  text: "",
};
const fields = [
  { name: "From", type: "from" },
  { name: "To", type: "to" },
  { name: "Subject", type: "subject" },
  { name: "Label", type: "label" },
  { name: "After", type: "after" },
  { name: "Before", type: "before" },
] as const;
const switches = [
  { filter: { type: "has", value: "attachment" }, name: "With files" },
  { filter: { type: "is", value: "unread" }, name: "Unread only" },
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
}: SearchProps & { close: () => void }) => {
  const colors = useColors();
  const [draft, setDraft] = useState(state);
  const replace = (index: number, filter: MailSearchFilter) => {
    const filters = [...draft.filters];
    if (index === -1) {
      filters.push(filter);
    } else if (filter.value) {
      filters[index] = filter;
    } else {
      filters.splice(index, 1);
    }
    setDraft({ ...draft, filters });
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
          <View style={styles.line}>
            <IconButton
              label="Back to search"
              name="ChevronLeft"
              onPress={close}
            />
            <Text
              accessibilityRole="header"
              style={[styles.grow, styles.bold, { color: colors.text }]}
            >
              Filters
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setDraft(emptySearch);
              }}
              style={styles.clear}
            >
              <Text style={[styles.bold, { color: colors.text }]}>
                Clear all
              </Text>
            </Pressable>
          </View>
          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.line}>
              <Text style={[styles.key, { color: colors.muted }]}>Content</Text>
              <TextInput
                value={draft.text}
                accessibilityLabel="Content"
                onChangeText={(text) => {
                  setDraft({ ...draft, text });
                }}
                placeholder="Anything"
                placeholderTextColor={colors.muted}
                style={[styles.input, { color: colors.text }]}
              />
            </View>
            {provider !== "api" &&
              fields.map(({ name, type }) => {
                const index = draft.filters.findIndex(
                  (filter) => filter.type === type
                );
                const current = index === -1 ? undefined : draft.filters[index];
                return (
                  <View style={styles.line} key={type}>
                    <Text style={[styles.key, { color: colors.muted }]}>
                      {name}
                    </Text>
                    <TextInput
                      value={current?.value ?? ""}
                      accessibilityLabel={name}
                      onChangeText={(value) => {
                        replace(index, { ...current, type, value });
                      }}
                      autoCapitalize="none"
                      autoCorrect={false}
                      placeholder={
                        type === "after" || type === "before"
                          ? "YYYY-MM-DD"
                          : "Any"
                      }
                      placeholderTextColor={colors.muted}
                      style={[styles.input, { color: colors.text }]}
                    />
                    {current && type === "label" && (
                      <Pressable
                        accessibilityRole="switch"
                        accessibilityState={{
                          checked: current.negated === true,
                        }}
                        accessibilityLabel="Exclude label"
                        style={styles.exclude}
                        onPress={() => {
                          replace(index, {
                            ...current,
                            negated: current.negated !== true,
                          });
                        }}
                      >
                        <Text style={{ color: colors.primary }}>
                          {current.negated === true ? "Exclude" : "Include"}
                        </Text>
                      </Pressable>
                    )}
                    {current && (
                      <IconButton
                        name="X"
                        label={`Clear ${name}`}
                        onPress={() => {
                          replace(index, { type, value: "" });
                        }}
                      />
                    )}
                  </View>
                );
              })}
            <Text style={[styles.section, { color: colors.muted }]}>
              Folder
            </Text>
            <View style={styles.options}>
              {folders.map((folder) => (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: draft.folder === folder }}
                  style={[
                    styles.chip,
                    {
                      backgroundColor:
                        draft.folder === folder
                          ? colors.primary
                          : colors.control,
                    },
                  ]}
                  key={folder}
                  onPress={() => {
                    setDraft({ ...draft, folder });
                  }}
                >
                  <Text
                    style={{
                      color:
                        draft.folder === folder
                          ? colors.onPrimary
                          : colors.text,
                    }}
                  >
                    {mailFolders[folder]}
                  </Text>
                </Pressable>
              ))}
            </View>
            {provider !== "api" &&
              switches.map(({ filter, name }) => {
                const index = draft.filters.findIndex(
                  (item) =>
                    item.type === filter.type &&
                    item.value === filter.value &&
                    item.negated !== true
                );
                return (
                  <View key={name} style={styles.line}>
                    <Text
                      style={[styles.grow, styles.body, { color: colors.text }]}
                    >
                      {name}
                    </Text>
                    <Switch
                      accessibilityLabel={name}
                      value={index !== -1}
                      onValueChange={(value) => {
                        replace(
                          index,
                          value ? filter : { ...filter, value: "" }
                        );
                      }}
                    />
                  </View>
                );
              })}
          </ScrollView>
          <View style={styles.footer}>
            <Action
              label="Show results"
              onPress={() => {
                setState({
                  ...draft,
                  filters: draft.filters.filter((f) => f.value.trim()),
                });
                close();
              }}
            />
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
  const [showFilters, setShowFilters] = useState(false);
  const interpret = useMutation(
    client.orpc.ai.interpretSearchQuery.mutationOptions()
  );
  const [feedback, setFeedback] = useState("");
  const change = (next: SearchState) => {
    interpret.reset();
    setFeedback("");
    setState(next);
  };
  const apply = ({ text, filters }: StructuredMailSearch) => {
    if (filters.length === 0) {
      setFeedback("No filters recognized. Try adding them manually.");
      return;
    }
    change({ ...state, filters: [...state.filters, ...filters], text });
  };
  const convert = () => {
    Keyboard.dismiss();
    const query = state.text.trim();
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
        category: state.folder === "all" ? undefined : state.folder,
        mailboxId,
        query,
      },
      { onSuccess: apply }
    );
  };
  return (
    <>
      <View style={styles.line}>
        <IconButton name="ChevronLeft" label="Close search" onPress={onBack} />
        <View style={[styles.field, { backgroundColor: colors.control }]}>
          <TextInput
            accessibilityLabel="Search mail"
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- The user explicitly opened mobile search to type.
            autoFocus
            autoCorrect={false}
            autoCapitalize="none"
            onChangeText={(text) => {
              change({ ...state, text });
            }}
            placeholder="Search mail"
            placeholderTextColor={colors.muted}
            returnKeyType="search"
            value={state.text}
            style={[styles.input, { color: colors.text }]}
          />
          {state.text.length > 0 && (
            <IconButton
              name="X"
              label="Clear search text"
              onPress={() => {
                change({ ...state, text: "" });
              }}
            />
          )}
        </View>
        <IconButton
          name="SlidersHorizontal"
          label="Search filters"
          onPress={() => {
            Keyboard.dismiss();
            setShowFilters(true);
          }}
        />
      </View>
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
      {provider !== "api" && state.text.trim().includes(" ") && (
        <Pressable
          accessibilityRole="button"
          style={styles.interpret}
          disabled={interpret.isPending}
          onPress={convert}
        >
          <Icon name="Sparkles" size={16} />
          <Text style={{ color: colors.text }}>
            {interpret.isPending
              ? "Finding filters…"
              : "Turn my words into filters"}
          </Text>
        </Pressable>
      )}
      {interpret.error || feedback ? (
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
      ) : null}
      {showFilters && (
        <Filters
          state={state}
          provider={provider}
          folders={folders}
          close={() => {
            setShowFilters(false);
          }}
          setState={change}
        />
      )}
    </>
  );
};

const styles = StyleSheet.create({
  body: { fontSize: 16 },
  bold: { fontSize: 16, fontWeight: "600" },
  chip: {
    alignItems: "center",
    borderRadius: 13,
    flexDirection: "row",
    gap: 9,
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: 14,
  },
  chips: { flexGrow: 0, flexShrink: 0 },
  clear: { justifyContent: "center", minHeight: 50, paddingHorizontal: 20 },
  content: { paddingBottom: 20, paddingHorizontal: 20 },
  exclude: { justifyContent: "center", minHeight: 48 },
  field: {
    alignItems: "center",
    borderRadius: 15,
    flex: 1,
    flexDirection: "row",
    paddingLeft: 14,
  },
  filters: { gap: 8, paddingHorizontal: 20, paddingVertical: 12 },
  footer: { padding: 20 },
  grow: { flex: 1 },
  input: { flex: 1, fontSize: 16, minHeight: 50 },
  interpret: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 20,
  },
  key: { fontSize: 14, width: 84 },
  line: { alignItems: "center", flexDirection: "row", minHeight: 54 },
  message: { padding: 20 },
  options: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 16 },
  section: { fontSize: 14, marginBottom: 12, marginTop: 20 },
});
