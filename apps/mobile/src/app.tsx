import "../global.css";
import { View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";

export const App = () => (
  <GestureHandlerRootView>
    <View className="flex-1" />
  </GestureHandlerRootView>
);
