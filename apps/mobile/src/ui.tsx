import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import {
  MapPin,
  AlarmClock,
  Square,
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
import type { ReactNode } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useColorScheme,
  View,
} from "react-native";

const light = {
  active: "#D7DBE2",
  background: "#FCFDFE",
  border: "#D7DBE2",
  control: "#E2E5EB",
  danger: "#B91C1C",
  muted: "#404247",
  onPrimary: "#FFFFFF",
  primary: "#445DEF",
  surface: "#ECEEF3",
  text: "#1E1F22",
};
const dark = {
  active: "#2E2E31",
  background: "#131315",
  border: "#353539",
  control: "#26262A",
  danger: "#FF8080",
  muted: "#B0B0B0",
  onPrimary: "#131315",
  primary: "#EDEDEF",
  surface: "#1B1B1E",
  text: "#F4F4F5",
};

export const useColors = () => (useColorScheme() === "dark" ? dark : light);
const glyphs = {
  AlarmClock,
  Archive,
  ArrowUp,
  Bell,
  Calendar,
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
  Forward,
  Gauge,
  Globe,
  History,
  Inbox,
  KeyRound,
  LogOut,
  Mail,
  MailCheck,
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
  Tag,
  Tags,
  Trash,
  Trash2,
  Users,
  X,
};
export type IconName = keyof typeof glyphs;
export const Icon = ({
  name,
  size = 18,
  color,
}: {
  name: IconName;
  size?: number;
  color?: string;
}) => {
  const colors = useColors();
  const Glyph = glyphs[name];
  return <Glyph color={color ?? colors.text} size={size} strokeWidth={1.6} />;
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
          backgroundColor:
            colors === dark ? "rgba(35,35,39,0.98)" : "rgba(248,249,251,0.98)",
          borderColor: colors.border,
        },
      ]}
    >
      {children}
    </View>
  );
};

export const Action = ({
  label,
  onPress,
  disabled = false,
  secondary = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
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
    borderRadius: 14,
    justifyContent: "center",
    minHeight: 50,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  actionText: { fontSize: 16, fontWeight: "600", textAlign: "center" },
  bar: {
    alignItems: "center",
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    boxShadow: "0 6px 20px rgba(0,0,0,0.14)",
    flexDirection: "row",
    minHeight: 58,
    padding: 4,
  },
  dim: { opacity: 0.5 },
  glass: {
    alignItems: "center",
    borderRadius: 32,
    flexDirection: "row",
    minHeight: 58,
    padding: 4,
  },
  touch: {
    alignItems: "center",
    height: 50,
    justifyContent: "center",
    width: 50,
  },
});
