import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { AppText, Photo } from "../ui";
import { photoOf, type Creator } from "./CreatorCard";
import { rupees } from "../../utils/money";
import { theme } from "../../theme/tokens";

/** Large photos of the creators who can answer right now. */
export function LiveRow({ creators, onOpen }: { creators: Creator[]; onOpen: (c: Creator) => void }) {
  if (!creators.length) return null;
  return (
    <View style={styles.wrap}>
      <View style={styles.heading}>
        <View style={styles.dot} />
        <AppText style={styles.title}>Live now</AppText>
      </View>
      <FlatList
        horizontal
        data={creators}
        keyExtractor={(c) => c.user_id}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          <Pressable
            onPress={() => onOpen(item)}
            accessibilityRole="button"
            accessibilityLabel={`${item.name || "Creator"}, available now`}
            style={({ pressed }) => [styles.tile, pressed && { opacity: 0.85 }]}
          >
            <Photo uri={photoOf(item)} style={StyleSheet.absoluteFill} iconSize={56} />
            <LinearGradient colors={["transparent", "rgba(7,13,12,0.9)"]} style={styles.shade} />
            <AppText style={styles.name} numberOfLines={1}>
              {item.name || "Creator"}
            </AppText>
            <AppText style={styles.rate}>from {rupees(item.audio_rate_per_minute)}/min</AppText>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 12 },
  heading: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 20, marginBottom: 10 },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: theme.colors.online },
  title: { fontFamily: theme.font.bodyBold, fontSize: 17, lineHeight: 24 },
  list: { paddingHorizontal: 16, gap: 10 },
  tile: {
    width: 142,
    height: 194,
    borderRadius: theme.radius.lg,
    overflow: "hidden",
    justifyContent: "flex-end",
    padding: 12,
    backgroundColor: theme.colors.surface,
  },
  shade: { position: "absolute", left: 0, right: 0, bottom: 0, height: 96 },
  name: { fontFamily: theme.font.bodyBold, fontSize: 16, lineHeight: 22, color: "#fff" },
  rate: { fontSize: 12, lineHeight: 17, color: "rgba(255,255,255,0.86)" },
});
