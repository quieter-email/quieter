import { Geist_400Regular } from "@expo-google-fonts/geist/400Regular";
import { Geist_500Medium } from "@expo-google-fonts/geist/500Medium";
import { Geist_600SemiBold } from "@expo-google-fonts/geist/600SemiBold";
import { useFonts } from "expo-font";
import { createContext, useContext } from "react";
import type { ComponentPropsWithRef, ReactNode } from "react";
import {
  StyleSheet,
  Text as NativeText,
  TextInput as NativeTextInput,
} from "react-native";
import type { StyleProp, TextStyle } from "react-native";

const fonts = { Geist_400Regular, Geist_500Medium, Geist_600SemiBold };
const FontsLoaded = createContext(false);

export const Typography = ({ children }: { children: ReactNode }) => {
  const [loaded] = useFonts(fonts);
  return <FontsLoaded value={loaded}>{children}</FontsLoaded>;
};

const useTypeStyle = (style: StyleProp<TextStyle>) => {
  const loaded = useContext(FontsLoaded);
  const {
    fontSize = 14,
    fontWeight,
    fontFamily,
  } = StyleSheet.flatten(style) ?? {};
  if (!loaded || fontFamily) {
    return style;
  }
  // Each native font file is registered by weight. Android otherwise synthesizes bold.
  const weight = fontWeight === "bold" ? 700 : Number(fontWeight);
  let face = "Geist_400Regular";
  if (weight >= 600) {
    face = "Geist_600SemiBold";
  } else if (weight >= 500) {
    face = "Geist_500Medium";
  }
  return [
    {
      includeFontPadding: false,
      letterSpacing: fontSize * (fontSize >= 20 ? -0.035 : -0.012),
    },
    style,
    { fontFamily: face, fontWeight: "normal" as const },
  ];
};

export const Text = ({
  style,
  ...props
}: ComponentPropsWithRef<typeof NativeText>) => (
  <NativeText {...props} style={useTypeStyle(style)} />
);
export const TextInput = ({
  style,
  ...props
}: ComponentPropsWithRef<typeof NativeTextInput>) => (
  <NativeTextInput {...props} style={useTypeStyle(style)} />
);
