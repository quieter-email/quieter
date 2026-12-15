import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import {
  MapPin,
  AlarmClock,
  Square,
  Star,
  SquarePen,
  UserRound,
  Video,
  Folder,
  AtSign,
  MailOpen,
  Mails,
  Palette,
  Tags,
  Globe,
  MailCheck,
  ShieldBan,
  Gauge,
  KeyRound,
  Archive,
  ArrowUp,
  Bell,
  Calendar,
  CalendarCheck,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  CircleAlert,
  CircleCheck,
  Clock,
  Copy,
  CreditCard,
  Download,
  Ellipsis,
  ExternalLink,
  FileText,
  ImageIcon,
  Flag,
  Forward,
  History,
  Inbox,
  LogOut,
  Mail,
  Maximize2,
  Menu,
  MessageCircle,
  MessageSquare,
  Minimize2,
  Paperclip,
  PenLine,
  Plug,
  Plus,
  Reply,
  ReplyAll,
  Search,
  SearchX,
  Send,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash,
  Trash2,
  Users,
  X,
} from "lucide-react-native";
import { useState } from "react";
import type { ComponentProps, ReactNode } from "react";
import {
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Switch as NativeSwitch,
  useColorScheme,
  View,
} from "react-native";

import { Text } from "./typography";

export { Text, TextInput, Typography } from "./typography";

const light = {
  accent: "#4256CE",
  active: "#E7E9EF",
  background: "#FFFFFF",
  border: "#E2E4E9",
  canvas: "#F1F2F5",
  control: "#E4E6ED",
  danger: "#B91C1C",
  floating: "#F9FAFB",
  muted: "#5C5E65",
  onPrimary: "#FFFFFF",
  primary: "#445DEF",
  section: "#F4F5F7",
  star: "#8E4A1B",
  success: "#16754F",
  text: "#1E1F22",
};
const dark = {
  accent: "#A0B7FF",
  active: "#343438",
  background: "#131315",
  border: "#303035",
  canvas: "#0A0A0B",
  control: "#26262A",
  danger: "#FF8080",
  floating: "#212124",
  muted: "#A5A5AC",
  onPrimary: "#141416",
  primary: "#F0F0F2",
  section: "#1B1B1E",
  star: "#F9B985",
  success: "#82D6B2",
  text: "#EDEDED",
};

export const useColors = () => (useColorScheme() === "dark" ? dark : light);
const glyphs = {
  AlarmClock,
  Archive,
  ArrowUp,
  AtSign,
  Bell,
  Calendar,
  CalendarCheck,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  CircleAlert,
  CircleCheck,
  Clock,
  Copy,
  CreditCard,
  Download,
  Ellipsis,
  ExternalLink,
  FileText,
  Flag,
  Folder,
  Forward,
  Gauge,
  Globe,
  History,
  ImageIcon,
  Inbox,
  KeyRound,
  LogOut,
  Mail,
  MailCheck,
  MailOpen,
  Mails,
  MapPin,
  Maximize2,
  Menu,
  MessageCircle,
  MessageSquare,
  Minimize2,
  Palette,
  Paperclip,
  PenLine,
  Plug,
  Plus,
  Reply,
  ReplyAll,
  Search,
  SearchX,
  Send,
  Settings,
  ShieldBan,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  SquarePen,
  Star,
  Tag,
  Tags,
  Trash,
  Trash2,
  UserRound,
  Users,
  Video,
  X,
};
export type IconName = keyof typeof glyphs;
export const Icon = ({
  name,
  size = 17,
  filled = false,
  color,
}: {
  name: IconName;
  size?: number;
  filled?: boolean;
  color?: string;
}) => {
  const colors = useColors();
  const Glyph = glyphs[name];
  return (
    <Glyph
      color={color ?? colors.text}
      size={size}
      strokeWidth={1.65}
      fill={filled ? (color ?? colors.text) : "none"}
    />
  );
};

const avatarTones = {
  dark: [
    "#BC9CFA",
    "#77C9DB",
    "#F5AD78",
    "#8CB9FA",
    "#92C99D",
    "#ECA2C9",
    "#E3C677",
  ],
  light: [
    "#7241AF",
    "#236878",
    "#914911",
    "#2459A1",
    "#346848",
    "#993E70",
    "#765B17",
  ],
};

export const Avatar = ({
  label,
  muted,
  size = 34,
  uri,
}: {
  label: string;
  muted: boolean;
  size?: 24 | 34 | 38;
  uri?: string;
}) => {
  const colors = useColors();
  const scheme = useColorScheme() ?? "light";
  const [failedUri, setFailedUri] = useState<string>();
  let index = 0;
  for (const character of label.toLocaleLowerCase()) {
    index =
      (index * 31 + (character.codePointAt(0) ?? 0)) %
      avatarTones[scheme].length;
  }
  const tone = avatarTones[scheme][index];
  const words = label.trim().split(/\s+/u);
  const [first = "?"] = words[0] ?? "";
  const [last = ""] = words.length > 1 ? (words.at(-1) ?? "") : "";
  const initials = (first + last).toLocaleUpperCase();
  return (
    <View
      style={[
        styles.avatar,
        {
          backgroundColor: muted
            ? colors.control
            : `${tone}${scheme === "dark" ? "26" : "20"}`,
          borderRadius: Math.round(size * 0.29),
          height: size,
          width: size,
        },
      ]}
    >
      {!muted &&
      uri?.startsWith("data:image/jpeg;base64,") === true &&
      failedUri !== uri ? (
        <Image
          accessible={false}
          onError={() => {
            setFailedUri(uri);
          }}
          source={{ uri }}
          style={styles.logo}
        />
      ) : (
        <Text
          adjustsFontSizeToFit
          maxFontSizeMultiplier={1.15}
          numberOfLines={1}
          style={[
            styles.initial,
            {
              color: muted ? colors.muted : tone,
              fontSize: size === 24 ? 10 : 12,
            },
          ]}
        >
          {initials}
        </Text>
      )}
    </View>
  );
};

export const Switch = (props: ComponentProps<typeof NativeSwitch>) => {
  const colors = useColors();
  return (
    <NativeSwitch
      {...props}
      thumbColor={props.value === true ? colors.onPrimary : colors.muted}
      trackColor={{ false: colors.active, true: colors.primary }}
      ios_backgroundColor={colors.active}
    />
  );
};

export const IconButton = ({
  name,
  label,
  onPress,
  disabled,
  color,
}: {
  name: IconName;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  color?: string;
}) => (
  <Pressable
    accessibilityLabel={label}
    accessibilityRole="button"
    accessibilityState={{ disabled }}
    disabled={disabled}
    onPress={onPress}
    style={({ pressed }) => [
      styles.touch,
      (pressed || disabled === true) && styles.dim,
    ]}
  >
    <Icon name={name} color={color} />
  </Pressable>
);

export const FloatingBar = ({ children }: { children: ReactNode }) => {
  const colors = useColors();
  if (Platform.OS === "ios" && isLiquidGlassAvailable()) {
    return <GlassView style={styles.glass}>{children}</GlassView>;
  }
  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: colors.floating,
          borderColor: colors.border,
        },
      ]}
    >
      {children}
    </View>
  );
};

export const Action = ({
  icon,
  label,
  onPress,
  disabled = false,
  secondary = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
  icon?: IconName;
}) => {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        { backgroundColor: secondary ? colors.control : colors.primary },
        (pressed || disabled) && styles.dim,
      ]}
    >
      {icon && (
        <Icon
          name={icon}
          size={16}
          color={secondary ? colors.text : colors.onPrimary}
        />
      )}
      <Text
        style={[
          styles.actionText,
          { color: secondary ? colors.text : colors.onPrimary },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  action: {
    alignItems: "center",
    borderRadius: 10,
    flexDirection: "row",
    gap: 8,
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },

  actionText: {
    flexShrink: 1,
    fontSize: 15,
    fontWeight: "500",
    lineHeight: 21,
    textAlign: "center",
  },

  avatar: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },

  bar: {
    alignItems: "center",
    borderRadius: 19,
    borderWidth: StyleSheet.hairlineWidth,
    boxShadow: "0 5px 16px rgba(0,0,0,0.10)",
    flexDirection: "row",
    minHeight: 54,
    padding: 4,
  },

  dim: { opacity: 0.5 },

  glass: {
    alignItems: "center",
    borderRadius: 32,
    flexDirection: "row",
    minHeight: 54,
    padding: 4,
  },

  initial: { fontWeight: "500" },

  logo: { height: "100%", width: "100%" },

  touch: {
    alignItems: "center",
    height: 48,
    justifyContent: "center",
    width: 48,
  },
});
