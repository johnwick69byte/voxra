import { Pressable, StyleSheet, View } from "react-native";
import { AppText } from "./Text";
import { theme } from "../../theme/tokens";

export function Chip({
  label,
  on,
  onPress,
  dot,
}: {
  label: string;
  on?: boolean;
  onPress: () => void;
  /** Colour of a small leading dot. */
  dot?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={{ top: 6, bottom: 6 }}
      accessibilityRole="button"
      accessibilityState={{ selected: !!on }}
      style={({ pressed }) => [styles.chip, on && styles.on, pressed && styles.pressed]}
    >
      {dot ? <View style={[styles.dot, { backgroundColor: dot }]} /> : null}
      <AppText style={[styles.label, on && styles.labelOn]}>{label}</AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: theme.radius.full,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  on: { backgroundColor: theme.colors.brand, borderColor: theme.colors.brand },
  pressed: { opacity: 0.7 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  label: { fontFamily: theme.font.bodySemi, fontSize: 13, color: theme.colors.textSecondary },
  labelOn: { color: theme.colors.onBrand },
});
