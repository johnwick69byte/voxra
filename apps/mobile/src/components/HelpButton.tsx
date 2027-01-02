import { Pressable, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { AppText } from "./ui";
import { theme } from "../theme/tokens";

/** Opens Help & support from the top of the home screens. */
export function HelpButton() {
  const router = useRouter();
  return (
    <Pressable
      onPress={() => router.push("/support")}
      accessibilityRole="button"
      accessibilityLabel="Help and support"
      style={({ pressed }) => [styles.button, pressed && { opacity: 0.6 }]}
    >
      <AppText style={styles.text}>Help?</AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    height: 44,
    justifyContent: "center",
    paddingHorizontal: 11,
    borderRadius: 22,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  text: { fontFamily: theme.font.bodyBold, fontSize: 14, lineHeight: 20, color: theme.colors.brandLight },
});
