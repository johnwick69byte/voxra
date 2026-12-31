import { useState } from "react";
import { FlatList, Modal, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText, IconButton, Photo } from "../ui";

/** Photos full screen, swiped sideways. */
export function PhotoViewer({
  photos,
  index,
  onClose,
}: {
  photos: string[];
  /** Which photo to open, or null while closed. */
  index: number | null;
  onClose: (last: number) => void;
}) {
  return index == null ? null : <Viewer photos={photos} start={index} onClose={onClose} />;
}

function Viewer({ photos, start, onClose }: { photos: string[]; start: number; onClose: (last: number) => void }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [at, setAt] = useState(start);
  return (
    <Modal visible animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={() => onClose(at)}>
      <View style={styles.wrap}>
        <FlatList
          data={photos}
          horizontal
          pagingEnabled
          initialScrollIndex={start}
          getItemLayout={(_d, i) => ({ length: width, offset: width * i, index: i })}
          showsHorizontalScrollIndicator={false}
          keyExtractor={(uri, i) => `${uri}-${i}`}
          onMomentumScrollEnd={(e) => setAt(Math.round(e.nativeEvent.contentOffset.x / width))}
          renderItem={({ item }) => <Photo uri={item} style={{ width, height }} contentFit="contain" iconSize={80} />}
        />
        <View style={[styles.bar, { top: insets.top + 10 }]}>
          <IconButton icon="close" label="Close photos" onPress={() => onClose(at)} color="#fff" style={styles.close} />
          {photos.length > 1 ? (
            <AppText style={styles.count}>
              {at + 1} of {photos.length}
            </AppText>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: "#000" },
  bar: { position: "absolute", left: 16, right: 20, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  close: { backgroundColor: "rgba(0,0,0,0.5)" },
  count: { color: "#fff", fontSize: 14 },
});
