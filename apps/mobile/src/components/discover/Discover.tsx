import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText, Chip, CreatorRowSkeleton, EmptyState, ErrorState, IconButton } from "../ui";
import { HelpButton } from "../HelpButton";
import { NotificationBell } from "../NotificationBell";
import { CallSheet } from "../chat/CallSheet";
import { CreatorCard, photoOf, type Creator } from "./CreatorCard";
import { LiveRow } from "./LiveRow";
import { EMPTY_FILTERS, FilterSheet, type Filters } from "./FilterSheet";
import { CATEGORIES, GENDERS, LANGUAGES } from "../../constants/creatorProfile";
import { useStartCall, type CallType } from "../../hooks/useStartCall";
import { useWalletBalance } from "../../hooks/useWalletBalance";
import { creatorsAPI } from "../../services/api";
import { socketService } from "../../services/socket";
import { useAuthStore } from "../../store/authStore";
import { rupees } from "../../utils/money";
import { theme } from "../../theme/tokens";

const PAGE_SIZE = 20;
const MAX_REFRESH = 50;

/** The creator list. Creators can look at it too, but only fans can call. */
export function Discover({ onBack }: { onBack?: () => void }) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const user = useAuthStore((s) => s.user);
  const isFan = user?.user_type !== "creator";
  const balance = useWalletBalance(isFan);
  const { startCall } = useStartCall();

  const [creators, setCreators] = useState<Creator[]>([]);
  const [live, setLive] = useState<Creator[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);

  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [show, setShow] = useState<"all" | "active" | "following">("all");
  const [category, setCategory] = useState("");
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [options, setOptions] = useState({ genders: [...GENDERS] as string[], languages: LANGUAGES });
  const [callTo, setCallTo] = useState<{ creator: Creator; type: CallType } | null>(null);

  const listRef = useRef<FlatList<Creator>>(null);
  const page = useRef(1);
  const request = useRef(0);
  const loadedFor = useRef<string | null>(null);
  const count = useRef(0);
  count.current = creators.length;

  useEffect(() => {
    const t = setTimeout(() => setSearch(query.trim()), 350);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    creatorsAPI
      .filters()
      .then((r) =>
        setOptions((o) => ({
          genders: r.data.genders?.length ? r.data.genders : o.genders,
          languages: r.data.languages?.length ? r.data.languages : o.languages,
        }))
      )
      .catch(() => {});
  }, []);

  const filterCount = [filters.gender, filters.language, filters.sort !== "recommended"].filter(Boolean).length;
  const plain = !search && !category && show === "all" && filterCount === 0;
  const key = JSON.stringify([search, category, show, filters]);

  const fetchCreators = useCallback(
    async (params: Record<string, unknown>) => {
      const res = await creatorsAPI.browse({
        sort: filters.sort,
        status: show === "active" ? "active" : "all",
        following: show === "following" ? true : undefined,
        q: search || undefined,
        category: category || undefined,
        gender: filters.gender || undefined,
        language: filters.language || undefined,
        ...params,
      });
      const list: Creator[] = (res.data?.creators || []).filter((c: Creator) => c.user_id !== user?.user_id);
      return { list, more: !!res.data?.has_more };
    },
    // `key` stands for every filter used above.
    [key, user?.user_id]
  );

  /**
   * `quiet` keeps the list and scroll position and only updates what changed.
   * That is what happens when someone comes back from a creator's page.
   */
  const load = useCallback(
    async (quiet: boolean) => {
      const seq = ++request.current;
      if (!quiet) setLoading(true);
      const limit = quiet ? Math.min(MAX_REFRESH, Math.max(PAGE_SIZE, count.current)) : PAGE_SIZE;
      try {
        const { list, more } = await fetchCreators({ page: 1, limit });
        if (seq !== request.current) return;
        loadedFor.current = key;
        setFailed(false);
        if (quiet && count.current > limit) {
          const fresh = new Set(list.map((c) => c.user_id));
          setCreators((prev) => [...list, ...prev.slice(limit).filter((c) => !fresh.has(c.user_id))]);
        } else {
          setCreators(list);
          setHasMore(more);
          page.current = Math.ceil(limit / PAGE_SIZE);
        }
        if (!quiet) listRef.current?.scrollToOffset({ offset: 0, animated: false });
      } catch {
        if (seq === request.current && !quiet) {
          setCreators([]);
          setFailed(true);
        }
      } finally {
        if (seq === request.current) setLoading(false);
      }
    },
    [fetchCreators, key]
  );

  const loadLive = useCallback(async () => {
    try {
      const res = await creatorsAPI.browse({ status: "active", limit: 12, page: 1 });
      setLive((res.data?.creators || []).filter((c: Creator) => c.user_id !== user?.user_id));
    } catch {
      /* the main list still works */
    }
  }, [user?.user_id]);

  useFocusEffect(
    useCallback(() => {
      load(loadedFor.current === key);
      loadLive();
    }, [load, loadLive, key])
  );

  const pull = async () => {
    setPulling(true);
    await Promise.all([load(true), loadLive()]);
    setPulling(false);
  };

  const loadMore = async () => {
    if (!hasMore || loadingMore || loading) return;
    setLoadingMore(true);
    const seq = request.current;
    try {
      const { list, more } = await fetchCreators({ page: page.current + 1, limit: PAGE_SIZE });
      if (seq !== request.current) return;
      page.current += 1;
      setHasMore(more);
      setCreators((prev) => {
        const seen = new Set(prev.map((c) => c.user_id));
        return [...prev, ...list.filter((c) => !seen.has(c.user_id))];
      });
    } catch {
      /* scrolling again retries */
    } finally {
      setLoadingMore(false);
    }
  };

  // The server reports every change, so statuses stay right without a refresh.
  useEffect(() => {
    const onStatus = (p: any) => {
      if (!p?.user_id) return;
      const update = (list: Creator[]) => {
        const i = list.findIndex((c) => c.user_id === p.user_id);
        if (i < 0) return list;
        // The API says ONLINE when a call ends; the listing says ACTIVE.
        const raw = p.status ?? list[i].status;
        const status = raw === "ONLINE" ? "ACTIVE" : raw;
        if (status === list[i].status) return list;
        const next = [...list];
        next[i] = { ...list[i], status, is_online: p.is_online ?? status === "ACTIVE" };
        return next;
      };
      setCreators(update);
      setLive(update);
    };
    socketService.on("creator_status", onStatus);
    return () => socketService.off("creator_status", onStatus);
  }, []);

  const open = useCallback(
    (c: Creator) => router.push({ pathname: "/creator/[id]", params: { id: c.user_id } }),
    [router]
  );
  const askCall = useCallback((creator: Creator, type: CallType) => setCallTo({ creator, type }), []);

  const clear = () => {
    setQuery("");
    setSearch("");
    setShow("all");
    setCategory("");
    setFilters(EMPTY_FILTERS);
  };

  const liveNow = live.filter((c) => c.status === "ACTIVE");
  const shows = isFan ? (["all", "active", "following"] as const) : (["all", "active"] as const);

  return (
    <View style={styles.wrap}>
      <View style={[styles.topBar, { paddingTop: insets.top + 10 }]}>
        {onBack ? <IconButton icon="chevron-back" label="Back" onPress={onBack} /> : null}
        <AppText style={styles.title} numberOfLines={1} adjustsFontSizeToFit>
          Discover
        </AppText>
        {isFan ? (
          <Pressable
            onPress={() => router.navigate("/(tabs)/wallet")}
            style={({ pressed }) => [styles.balance, pressed && { opacity: 0.7 }]}
            accessibilityRole="button"
            accessibilityLabel={
              balance == null ? "Open wallet" : `${rupees(Math.floor(balance))} in your wallet. Add money`
            }
          >
            <AppText style={styles.balanceText}>{balance == null ? "Wallet" : rupees(Math.floor(balance))}</AppText>
            <Ionicons name="add-circle" size={18} color={theme.colors.brandLight} />
          </Pressable>
        ) : null}
        <HelpButton />
        <NotificationBell />
      </View>

      <View style={styles.searchRow}>
        <View style={styles.search}>
          <Ionicons name="search" size={18} color={theme.colors.textMuted} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search creators"
            placeholderTextColor={theme.colors.textMuted}
            value={query}
            onChangeText={setQuery}
            autoCorrect={false}
            returnKeyType="search"
            accessibilityLabel="Search by name, category or language"
          />
          {query ? (
            <Pressable onPress={() => setQuery("")} hitSlop={12} accessibilityRole="button" accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color={theme.colors.textMuted} />
            </Pressable>
          ) : null}
        </View>
        <IconButton
          icon="options-outline"
          label={filterCount ? `Filters, ${filterCount} on` : "Filters"}
          onPress={() => setFiltersOpen(true)}
          size={48}
          color={filterCount ? theme.colors.brandLight : theme.colors.text}
          style={filterCount ? styles.filterOn : styles.filter}
        />
      </View>

      <FlatList
        ref={listRef}
        data={loading ? [] : creators}
        keyExtractor={(c) => c.user_id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} tintColor={theme.colors.brandLight} />}
        onEndReached={loadMore}
        onEndReachedThreshold={0.5}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.chips}
            >
              {shows.map((s) => (
                <Chip
                  key={s}
                  label={s === "all" ? "All" : s === "active" ? "Available" : "Following"}
                  dot={s === "active" ? theme.colors.online : undefined}
                  on={show === s}
                  onPress={() => setShow(s)}
                />
              ))}
              <View style={styles.divider} />
              {CATEGORIES.map((c) => (
                <Chip key={c} label={c} on={category === c} onPress={() => setCategory(category === c ? "" : c)} />
              ))}
            </ScrollView>
            {plain ? <LiveRow creators={liveNow} onOpen={open} /> : null}
          </View>
        }
        ListEmptyComponent={
          loading ? (
            <View style={{ paddingHorizontal: 16 }}>
              <CreatorRowSkeleton />
              <CreatorRowSkeleton />
              <CreatorRowSkeleton />
              <CreatorRowSkeleton />
            </View>
          ) : failed ? (
            <ErrorState message="Check your connection and try again." onRetry={() => load(false)} />
          ) : (
            <EmptyState
              title={show === "following" ? "No one followed yet" : "No creators found"}
              subtitle={
                show === "following"
                  ? "Follow a creator to see them here and hear when they come online."
                  : "Try another search or fewer filters."
              }
              actionLabel={plain ? undefined : "Show everyone"}
              onAction={plain ? undefined : clear}
            />
          )
        }
        ListFooterComponent={
          loadingMore ? <ActivityIndicator color={theme.colors.brandLight} style={{ marginVertical: 16 }} /> : null
        }
        renderItem={({ item }) => <CreatorCard creator={item} onOpen={open} onCall={isFan ? askCall : undefined} />}
      />

      <FilterSheet
        visible={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        filters={filters}
        onChange={setFilters}
        genders={options.genders}
        languages={options.languages}
      />
      <CallSheet
        type={callTo?.type ?? null}
        name={callTo?.creator.name || "Creator"}
        picture={callTo ? photoOf(callTo.creator) : null}
        rate={
          callTo?.type === "VIDEO"
            ? callTo.creator.video_rate_per_minute
            : callTo?.creator.audio_rate_per_minute
        }
        balance={balance}
        status={callTo?.creator.status}
        onClose={() => setCallTo(null)}
        onAddMoney={() => {
          setCallTo(null);
          router.navigate("/(tabs)/wallet");
        }}
        onConfirm={(callType) => {
          const c = callTo?.creator;
          setCallTo(null);
          if (c) startCall({ creatorId: c.user_id, name: c.name, picture: photoOf(c), callType });
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: theme.colors.background },
  topBar: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingBottom: 12 },
  title: { flex: 1, fontFamily: theme.font.display, fontSize: 23, lineHeight: 32, letterSpacing: -0.6 },
  balance: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 44,
    paddingHorizontal: 12,
    borderRadius: 22,
    backgroundColor: theme.colors.surface,
    borderWidth: 1,
    borderColor: "rgba(45,212,191,0.35)",
  },
  balanceText: { fontFamily: theme.font.bodyBold, fontSize: 15, lineHeight: 20 },
  searchRow: { flexDirection: "row", gap: 10, paddingHorizontal: 20, paddingBottom: 10 },
  search: {
    flex: 1,
    height: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    borderRadius: 24,
    backgroundColor: theme.colors.surface,
  },
  searchInput: { flex: 1, height: 48, color: theme.colors.text, fontFamily: theme.font.body, fontSize: 15 },
  filter: { borderWidth: 0 },
  filterOn: { borderColor: theme.colors.brandLight },
  list: { gap: 10, paddingBottom: 120 },
  chips: { gap: 8, paddingHorizontal: 20, paddingTop: 2, paddingBottom: 16, alignItems: "center" },
  divider: { width: 1, height: 20, backgroundColor: "rgba(255,255,255,0.16)" },
});
