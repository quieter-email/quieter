import {
  Avatar,
  Text,
  TextInput,
  Icon,
  IconButton,
  useColors,
} from "@quieter/ui-native";
import type { IconName } from "@quieter/ui-native";
import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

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
  navigation = false,
}: {
  title?: string;
  children: ReactNode;
  navigation?: boolean;
}) => {
  const colors = useColors();
  return (
    <View style={styles.group}>
      {title ? (
        <Text
          accessibilityRole="header"
          style={[styles.groupLabel, { color: colors.muted }]}
        >
          {title}
        </Text>
      ) : null}
      {navigation ? (
        <View>{children}</View>
      ) : (
        <View style={[styles.card, { backgroundColor: colors.section }]}>
          {children}
        </View>
      )}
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
  avatar = false,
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
  avatar?: boolean;
  strong?: boolean;
}) => {
  const colors = useColors();
  const content = (
    <>
      {avatar && <Avatar label={label} muted={false} size={38} />}
      {icon && (
        <Icon
          color={danger ? colors.danger : colors.muted}
          name={icon}
          size={17}
        />
      )}
      <View style={styles.rowLabel}>
        <Text
          style={[
            styles.label,
            strong && styles.strong,
            avatar && styles.profileLabel,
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
        end === undefined &&
        !external &&
        checked === undefined &&
        !danger && <Icon color={colors.muted} name="ChevronRight" size={15} />}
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
    <View style={[styles.search, { backgroundColor: colors.section }]}>
      <Icon name="Search" color={colors.muted} size={16} />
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
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(10,10,11,0.34)",
  },
  caption: { fontSize: 13, lineHeight: 18 },
  card: {
    borderRadius: 13,
    overflow: "hidden",
    paddingHorizontal: 14,
    paddingVertical: 3,
  },
  grip: { alignSelf: "center", borderRadius: 3, height: 4, width: 36 },
  group: { gap: 8 },
  groupLabel: { fontSize: 13, fontWeight: "500", lineHeight: 18 },
  label: { fontSize: 15, lineHeight: 21 },
  modal: { flex: 1, justifyContent: "flex-end" },
  profile: { gap: 12, minHeight: 48, paddingVertical: 0 },
  profileLabel: { fontSize: 16, lineHeight: 22 },
  row: {
    alignItems: "center",
    borderRadius: 8,
    flexDirection: "row",
    gap: 14,
    minHeight: 50,
    paddingVertical: 12,
  },
  rowLabel: { flex: 1, gap: 3, minWidth: 0 },
  search: {
    alignItems: "center",
    borderRadius: 10,
    flexDirection: "row",
    gap: 10,
    minHeight: 44,
    paddingLeft: 13,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    minHeight: 44,
    paddingRight: 12,
    paddingVertical: 8,
  },
  sheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    gap: 8,
    maxHeight: "75%",
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  sheetBody: { flexGrow: 0 },
  sheetTitle: {
    fontSize: 20,
    fontWeight: "500",
    lineHeight: 26,
    marginVertical: 12,
  },
  status: { alignItems: "center", gap: 10, padding: 18 },
  strong: { fontWeight: "500" },
  value: {
    flexShrink: 1,
    fontSize: 14,
    lineHeight: 20,
    maxWidth: "46%",
    textAlign: "right",
  },
});
