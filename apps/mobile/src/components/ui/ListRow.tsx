import { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { AppText } from "./Text";
import { theme } from "../../theme/tokens";

/** The one list row: something on the left, two lines, something on the right. */
export function ListRow({
  left,
  title,
  titleColor,
  subtitle,
  right,
  onPress,
  accessibilityLabel,
}: {
  left?: ReactNode;
  title: string;
  titleColor?: string;
  subtitle?: string | null;
  right?: ReactNode;
  onPress?: () => void;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      disabled={!onPress}
      onPress={onPress}
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {left}
      <View style={styles.body}>
        <AppText style={[styles.title, titleColor ? { color: titleColor } : null]} numberOfLines={1}>
          {title}
        </AppText>
        {subtitle ? <AppText style={styles.subtitle}>{subtitle}</AppText> : null}
      </View>
      {right}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 64,
    paddingVertical: 10,
    paddingHorizontal: 20,
  },
  pressed: { backgroundColor: theme.colors.backgroundElevated },
  body: { flex: 1, gap: 2 },
  title: { fontFamily: theme.font.bodySemi, fontSize: 16, lineHeight: 22 },
  subtitle: { fontSize: 13, lineHeight: 18, color: theme.colors.textSecondary },
});
