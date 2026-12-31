import { useState } from "react";
import { StyleProp, StyleSheet, View, ViewStyle } from "react-native";
import { Image, type ImageStyle } from "expo-image";
import { Ionicons } from "@expo/vector-icons";
import { theme } from "../../theme/tokens";

/** Every photo in the app. Cached on the phone, with a quiet fallback. */
export function Photo({
  uri,
  style,
  contentFit = "cover",
  iconSize = 40,
  label,
}: {
  uri?: string | null;
  style?: StyleProp<ImageStyle>;
  contentFit?: "cover" | "contain";
  iconSize?: number;
  label?: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const source = typeof uri === "string" ? uri.trim() : "";
  if (!source || failed === source) {
    return (
      <View style={[style as StyleProp<ViewStyle>, styles.fallback]} accessibilityLabel={label}>
        <Ionicons name="person" size={iconSize} color={theme.colors.brandLight} />
      </View>
    );
  }
  return (
    <Image
      source={source}
      style={style}
      contentFit={contentFit}
      cachePolicy="memory-disk"
      // Lists reuse views; without this the previous person's photo flashes.
      recyclingKey={source}
      transition={150}
      onError={() => setFailed(source)}
      accessibilityLabel={label}
    />
  );
}

const styles = StyleSheet.create({
  fallback: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.backgroundElevated,
  },
});
