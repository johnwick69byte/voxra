import { StyleSheet, View, ViewStyle } from "react-native";
import { Photo } from "./Photo";
import { theme } from "../../theme/tokens";

export function Avatar({
  uri,
  name,
  size = 64,
  style,
}: {
  uri?: string | null;
  name?: string;
  size?: number;
  style?: ViewStyle;
}) {
  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={name?.trim() || "Profile"}
      style={[styles.box, { width: size, height: size, borderRadius: size * 0.32 }, style]}
    >
      <Photo uri={uri} style={styles.fill} iconSize={Math.round(size * 0.46)} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { overflow: "hidden", backgroundColor: theme.colors.surface },
  fill: { width: "100%", height: "100%" },
});
