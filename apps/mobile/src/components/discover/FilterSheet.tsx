import { StyleSheet, View } from "react-native";
import { AppText, Chip, Sheet } from "../ui";
import { PrimaryButton } from "../PrimaryButton";
import { theme } from "../../theme/tokens";

const SORTS = [
  { id: "recommended", label: "Recommended" },
  { id: "rating", label: "Top rated" },
  { id: "price_asc", label: "Lowest price" },
  { id: "price_desc", label: "Highest price" },
  { id: "newest", label: "Newest" },
] as const;

export type Filters = { gender: string; language: string; sort: (typeof SORTS)[number]["id"] };
export const EMPTY_FILTERS: Filters = { gender: "", language: "", sort: "recommended" };

export function FilterSheet({
  visible,
  onClose,
  filters,
  onChange,
  genders,
  languages,
}: {
  visible: boolean;
  onClose: () => void;
  filters: Filters;
  onChange: (f: Filters) => void;
  genders: string[];
  languages: string[];
}) {
  const choices = (key: "gender" | "language", options: string[]) => (
    <View style={styles.chips}>
      <Chip label="Any" on={!filters[key]} onPress={() => onChange({ ...filters, [key]: "" })} />
      {options.map((o) => (
        <Chip key={o} label={o} on={filters[key] === o} onPress={() => onChange({ ...filters, [key]: o })} />
      ))}
    </View>
  );
  return (
    <Sheet visible={visible} onClose={onClose} title="Filters">
      <AppText style={styles.label}>Sort by</AppText>
      <View style={styles.chips}>
        {SORTS.map((s) => (
          <Chip
            key={s.id}
            label={s.label}
            on={filters.sort === s.id}
            onPress={() => onChange({ ...filters, sort: s.id })}
          />
        ))}
      </View>
      <AppText style={styles.label}>Gender</AppText>
      {choices("gender", genders)}
      <AppText style={styles.label}>Language</AppText>
      {choices("language", languages)}
      <View style={styles.actions}>
        <PrimaryButton label="Reset" variant="ghost" onPress={() => onChange(EMPTY_FILTERS)} style={{ flex: 1 }} />
        <PrimaryButton label="Show results" onPress={onClose} style={{ flex: 1 }} />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  label: { marginTop: 18, marginBottom: 10, fontFamily: theme.font.bodySemi, fontSize: 14, color: theme.colors.textSecondary },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  actions: { flexDirection: "row", gap: 10, marginTop: 26 },
});
