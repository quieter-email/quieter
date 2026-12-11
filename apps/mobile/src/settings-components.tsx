import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon, IconButton, useColors } from "./ui";
import type { IconName } from "./ui";

export const SettingsText = ({
  children,
  muted = false,
  strong = false,
}: {
  children: ReactNode;
  muted?: boolean;
  strong?: boolean;
}) => {
  const colors = useColors();
  return (
    <Text
      style={[
        muted ? styles.caption : styles.label,
        strong && styles.strong,
        { color: muted ? colors.muted : colors.text },
      ]}
    >
      {children}
    </Text>
  );
};

export const SettingsGroup = ({
  title,
  children,
}: {
  title?: string;
  children: ReactNode;
}) => {
  const colors = useColors();
  return (
    <View style={styles.group}>
      {title ? (
        <View style={styles.groupLabel}>
          <SettingsText muted>{title}</SettingsText>
        </View>
      ) : null}
      <View style={[styles.card, { backgroundColor: colors.surface }]}>
        {children}
      </View>
    </View>
  );
};

export const SettingsRow = ({
  label,
  subtitle,
  value,
  icon,
  end,
  onPress,
  disabled,
  checked,
  external = false,
  danger = false,
  avatar,
  strong = false,
}: {
  label: string;
  subtitle?: string | null;
  value?: string | null;
  icon?: IconName;
  end?: ReactNode;
  onPress?: () => void;
  disabled?: boolean;
  checked?: boolean;
  external?: boolean;
  danger?: boolean;
  avatar?: string;
  strong?: boolean;
}) => {
  const colors = useColors();
  const content = (
    <>
      {avatar ? (
        <View style={[styles.avatar, { backgroundColor: colors.active }]}>
          <SettingsText strong>{avatar}</SettingsText>
        </View>
      ) : null}
      {icon && (
        <Icon
          color={danger ? colors.danger : colors.text}
          name={icon}
          size={19}
        />
      )}
      <View style={styles.rowLabel}>
        <Text
          style={[
            styles.label,
            strong && styles.strong,
            { color: danger ? colors.danger : colors.text },
          ]}
        >
          {label}
        </Text>
        {subtitle ? <SettingsText muted>{subtitle}</SettingsText> : null}
      </View>
      {value ? (
        <Text style={[styles.caption, styles.value, { color: colors.muted }]}>
          {value}
        </Text>
      ) : null}
      {end}
      {external && <Icon color={colors.muted} name="ExternalLink" size={16} />}
      {checked === true && <Icon color={colors.text} name="Check" size={18} />}
      {onPress &&
        !value &&
        end === undefined &&
        !external &&
        checked === undefined &&
        !danger && <Icon color={colors.text} name="ChevronRight" size={16} />}
    </>
  );
  if (!onPress) {
    return <View style={styles.row}>{content}</View>;
  }
  return (
    <Pressable
      accessibilityRole={external ? "link" : "button"}
      accessibilityState={{ disabled, selected: checked }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        avatar && styles.profile,
        pressed && { backgroundColor: colors.active },
      ]}
    >
      {content}
    </Pressable>
  );
};

export const SettingsSearchField = ({
  label,
  onChange,
  value,
}: {
  label: string;
  onChange: (value: string) => void;
  value: string;
}) => {
  const colors = useColors();
  return (
    <View style={[styles.search, { backgroundColor: colors.control }]}>
      <Icon name="Search" size={19} />
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        onChangeText={onChange}
        placeholder={label}
        placeholderTextColor={colors.muted}
        returnKeyType="search"
        style={[styles.searchInput, { color: colors.text }]}
        value={value}
      />
      {value !== "" && (
        <IconButton
          name="X"
          label={`Clear ${label.toLowerCase()}`}
          onPress={() => {
            onChange("");
          }}
        />
      )}
    </View>
  );
};

export const SettingsStatus = ({
  title,
  busy = false,
  retry,
}: {
  title: string;
  busy?: boolean;
  retry?: () => void;
}) => {
  const colors = useColors();
  return (
    <View style={styles.status}>
      {busy && <ActivityIndicator color={colors.primary} />}
      <SettingsText strong>{title}</SettingsText>
      {retry && <SettingsRow label="Try again" onPress={retry} />}
    </View>
  );
};

export const SettingsSheet = ({
  title,
  description,
  onClose,
  children,
}: {
  title: string;
  description?: string;
  onClose: () => void;
  children: ReactNode;
}) => {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  return (
    <Modal animationType="slide" onRequestClose={onClose} transparent visible>
      <View style={styles.modal}>
        <Pressable
          accessibilityLabel="Dismiss"
          accessibilityRole="button"
          onPress={onClose}
          style={styles.backdrop}
        />
        <View
          accessibilityViewIsModal
          style={[
            styles.sheet,
            {
              backgroundColor: colors.background,
              paddingBottom: Math.max(insets.bottom, 16),
            },
          ]}
        >
          <View style={[styles.grip, { backgroundColor: colors.border }]} />
          <Text
            accessibilityRole="header"
            style={[styles.sheetTitle, { color: colors.text }]}
          >
            {title}
          </Text>
          {description && <SettingsText muted>{description}</SettingsText>}
          <ScrollView
            keyboardShouldPersistTaps="handled"
            style={styles.sheetBody}
          >
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  avatar: {
    alignItems: "center",
    borderRadius: 13,
    height: 44,
    justifyContent: "center",
    width: 44,
  },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.42)" },
  caption: { fontSize: 14, lineHeight: 20 },
  card: { borderRadius: 17, overflow: "hidden" },
  grip: { alignSelf: "center", borderRadius: 3, height: 4, width: 36 },
  group: { gap: 8 },
  groupLabel: { paddingHorizontal: 4 },
  label: { fontSize: 16, lineHeight: 22 },
  modal: { flex: 1, justifyContent: "flex-end" },
  profile: { minHeight: 72 },
  row: {
    alignItems: "center",
    flexDirection: "row",
    gap: 14,
    minHeight: 52,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  rowLabel: { flex: 1, minWidth: 0 },
  search: {
    alignItems: "center",
    borderRadius: 14,
    flexDirection: "row",
    gap: 12,
    minHeight: 48,
    paddingLeft: 16,
  },
  searchInput: {
    flex: 1,
    fontSize: 16,
    minHeight: 48,
    paddingRight: 12,
    paddingVertical: 8,
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    gap: 8,
    maxHeight: "75%",
    paddingHorizontal: 16,
    paddingTop: 10,
  },
  sheetBody: { flexGrow: 0 },
  sheetTitle: { fontSize: 21, fontWeight: "600", marginTop: 8 },
  status: { alignItems: "center", gap: 10, padding: 18 },
  strong: { fontWeight: "600" },
  value: { flexShrink: 1, maxWidth: "42%", textAlign: "right" },
});
