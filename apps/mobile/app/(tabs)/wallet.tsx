import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Keyboard, Pressable, RefreshControl, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as LinkingExpo from "expo-linking";
import Toast from "react-native-toast-message";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { walletAPI } from "../../src/services/api";
import { checkRecharge, startRecharge, type RechargeResult } from "../../src/services/recharge";
import { useAuthStore } from "../../src/store/authStore";
import { PrimaryButton } from "../../src/components/PrimaryButton";
import { SupportNumbers } from "../../src/components/SupportNumbers";
import { AppText, Chip, ErrorState, KeyboardScreen, ListRow, Skeleton } from "../../src/components/ui";
import { describeEntry, LEDGER_FILTERS } from "../../src/utils/ledger";
import { successFeedback } from "../../src/utils/haptics";
import { rupees } from "../../src/utils/money";
import { theme } from "../../src/theme/tokens";

type Pack = { id: string; amount: number; label?: string };

export default function WalletScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const isCreator = useAuthStore((s) => s.user?.user_type === "creator");
  const [balance, setBalance] = useState<number | null>(null);
  const [earnings, setEarnings] = useState(0);
  const [entries, setEntries] = useState<any[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [filter, setFilter] = useState<(typeof LEDGER_FILTERS)[number]["id"]>("all");

  const [packs, setPacks] = useState<Pack[] | null>(null);
  const [limits, setLimits] = useState({ min: 50, max: 0, fee: 0.06 });
  const [paying, setPaying] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [custom, setCustom] = useState("");
  const listRef = useRef<FlatList>(null);
  const customY = useRef(0);
  const customFocused = useRef(false);
  const reviewShown = useRef(false);

  const load = useCallback(async () => {
    const [b, t] = await Promise.allSettled([walletAPI.balance(), walletAPI.transactions()]);
    if (b.status === "fulfilled") {
      setBalance(Number(b.value.data.balance || 0));
      setEarnings(Number(b.value.data.earnings_balance || 0));
    }
    if (t.status === "fulfilled") setEntries(t.value.data.transactions || []);
    setFailed(b.status === "rejected" || t.status === "rejected");
  }, []);

  const loadPacks = useCallback(async () => {
    try {
      const { data } = await walletAPI.packages();
      setPacks(data.packages || []);
      setLimits({
        min: Number(data.min_recharge_amount) || 50,
        max: Number(data.max_recharge_amount) || 0,
        fee: Number(data.recharge_commission_rate) || 0,
      });
    } catch {
      setPacks((now) => now || []);
    }
  }, []);

  const report = useCallback(
    (result: RechargeResult) => {
      setPending(result.status === "pending");
      if (result.status === "credited") {
        successFeedback();
        Toast.show({
          type: "success",
          text1: result.credited > 0 ? `${rupees(result.credited)} added to your wallet` : "Money added to your wallet",
        });
        load();
      } else if (result.status === "failed") {
        Toast.show({ type: "error", text1: "Payment failed", text2: "No money was added to your wallet." });
      } else if (result.status === "review" && !reviewShown.current) {
        reviewShown.current = true;
        Toast.show({ type: "info", text1: "Payment under review", text2: "Support will check it and add the money." });
      }
    },
    [load]
  );

  useFocusEffect(
    useCallback(() => {
      load();
      loadPacks();
      checkRecharge().then(report);
    }, [load, loadPacks, report])
  );

  // The payment page comes back to the app through this link.
  useEffect(() => {
    const sub = LinkingExpo.addEventListener("url", ({ url }) => {
      if (url?.includes("wallet")) checkRecharge().then(report);
    });
    return () => sub.remove();
  }, [report]);

  // Keep the amount box and its Pay button above the keyboard.
  useEffect(() => {
    const sub = Keyboard.addListener("keyboardDidShow", () => {
      if (customFocused.current) {
        listRef.current?.scrollToOffset({ offset: Math.max(0, customY.current - 60), animated: true });
      }
    });
    return () => sub.remove();
  }, []);

  const pull = async () => {
    setPulling(true);
    await Promise.all([load(), checkRecharge().then(report)]);
    setPulling(false);
  };

  const pay = async (amount: number, packId?: string) => {
    if (paying) return;
    setPaying(packId || "custom");
    try {
      report(await startRecharge(amount, packId));
    } catch (e: any) {
      Toast.show({
        type: "error",
        text1: "Could not start the payment",
        text2: e?.response?.data?.detail || e.message,
      });
    } finally {
      setPaying(null);
    }
  };

  const check = async () => {
    setChecking(true);
    const result = await checkRecharge();
    report(result);
    if (result.status === "pending") {
      Toast.show({ type: "info", text1: "Not confirmed yet", text2: "If you paid, it can take a few minutes." });
    }
    setChecking(false);
  };

  const credited = (amount: number) => Math.round(amount * (1 - limits.fee) * 100) / 100;
  const customAmount = parseInt(custom, 10) || 0;
  const customError =
    customAmount && customAmount < limits.min
      ? `The smallest amount is ${rupees(limits.min)}`
      : limits.max && customAmount > limits.max
        ? `The largest amount is ${rupees(limits.max)}`
        : null;

  const shown = useMemo(() => {
    const all = (entries || []).map((tx) => ({ id: String(tx.transaction_id), ...describeEntry(tx) }));
    return filter === "all" ? all : all.filter((e) => e.kind === filter);
  }, [entries, filter]);

  const header = (
    <View>
      <View style={styles.balanceCard}>
        <AppText style={styles.balanceLabel}>Balance for calls, chats and gifts</AppText>
        {balance == null ? (
          <Skeleton height={44} width={150} style={{ marginTop: 8 }} />
        ) : (
          <AppText style={styles.balance} adjustsFontSizeToFit numberOfLines={1}>
            {rupees(balance)}
          </AppText>
        )}
      </View>

      {isCreator || earnings > 0 ? (
        <Pressable
          style={({ pressed }) => [styles.earnings, pressed && isCreator && { opacity: 0.7 }]}
          disabled={!isCreator}
          onPress={() => router.push("/withdraw")}
          accessibilityRole={isCreator ? "button" : undefined}
        >
          <View style={{ flex: 1 }}>
            <AppText style={styles.earningsLabel}>{isCreator ? "Your earnings" : "Referral earnings"}</AppText>
            <AppText style={styles.earningsValue}>{rupees(earnings)}</AppText>
          </View>
          {isCreator ? (
            <>
              <AppText style={styles.link}>Withdraw</AppText>
              <Ionicons name="chevron-forward" size={18} color={theme.colors.brandLight} />
            </>
          ) : null}
        </Pressable>
      ) : null}

      {pending ? (
        <View style={styles.pending}>
          <Ionicons name="time-outline" size={20} color={theme.colors.accent} />
          <AppText style={styles.pendingText}>Your last payment is not confirmed yet.</AppText>
          <Pressable onPress={check} disabled={checking} hitSlop={12} accessibilityRole="button">
            <AppText style={styles.link}>{checking ? "Checking…" : "Check again"}</AppText>
          </Pressable>
        </View>
      ) : null}

      <AppText style={styles.section}>Add money</AppText>
      <View style={styles.packs}>
        {packs == null
          ? [0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} height={88} style={styles.pack} radius={18} />)
          : packs.map((p) => (
              <PackTile
                key={p.id}
                top={rupees(p.amount)}
                bottom={`${rupees(credited(p.amount))} added`}
                label={`Pay ${rupees(p.amount)}, ${rupees(credited(p.amount))} added to your wallet`}
                busy={paying === p.id}
                disabled={!!paying}
                onPress={() => pay(p.amount, p.id)}
              />
            ))}
      </View>

      <View onLayout={(e) => (customY.current = e.nativeEvent.layout.y)}>
        <AppText style={styles.customLabel}>Or enter any amount</AppText>
        <View style={styles.customRow}>
          <View style={styles.customField}>
            <AppText style={styles.rupee}>₹</AppText>
            <TextInput
              style={styles.customInput}
              placeholder={`${limits.min} or more`}
              placeholderTextColor={theme.colors.textMuted}
              keyboardType="number-pad"
              value={custom}
              onChangeText={(t) => setCustom(t.replace(/\D/g, "").slice(0, 6))}
              onFocus={() => (customFocused.current = true)}
              onBlur={() => (customFocused.current = false)}
              accessibilityLabel="Amount to pay in rupees"
            />
          </View>
          <PrimaryButton
            label={customAmount ? `Pay ${rupees(customAmount)}` : "Pay"}
            loading={paying === "custom"}
            disabled={!packs || !!paying || !customAmount || !!customError}
            onPress={() => {
              Keyboard.dismiss();
              pay(customAmount);
            }}
            style={styles.customPay}
          />
        </View>
        {customAmount ? (
          <AppText style={[styles.customNote, customError ? { color: "#F87171" } : null]}>
            {customError || `${rupees(credited(customAmount))} will be added to your wallet.`}
          </AppText>
        ) : null}
      </View>

      <AppText style={styles.noteText}>
        Pay by UPI.{limits.fee > 0 ? ` A ${Math.round(limits.fee * 1000) / 10}% fee is taken from each payment.` : ""}
      </AppText>

      <View style={styles.help}>
        <AppText style={styles.helpTitle}>Payment help</AppText>
        <AppText style={styles.helpText}>Call us if money left your account and did not arrive here.</AppText>
        <SupportNumbers />
        <ListRow
          left={<Ionicons name="mail" size={20} color={theme.colors.brandLight} />}
          title="Write to support"
          onPress={() => router.push("/support")}
        />
      </View>

      <AppText style={styles.section}>History</AppText>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
        {LEDGER_FILTERS.filter((f) => isCreator || f.id !== "withdrawals").map((f) => (
          <Chip key={f.id} label={f.label} on={filter === f.id} onPress={() => setFilter(f.id)} />
        ))}
      </ScrollView>
    </View>
  );

  return (
    <KeyboardScreen>
      <FlatList
        ref={listRef}
        keyboardShouldPersistTaps="handled"
        data={shown}
        keyExtractor={(e) => e.id}
        ListHeaderComponent={header}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} tintColor={theme.colors.brandLight} />}
        contentContainerStyle={{ paddingTop: insets.top + 14, paddingBottom: 120 }}
        ListEmptyComponent={
          entries == null && failed ? (
            <ErrorState message="Could not load your wallet." onRetry={load} />
          ) : (
            <AppText style={styles.empty}>
              {entries == null ? "Loading…" : filter === "all" ? "Nothing here yet." : "Nothing of this kind yet."}
            </AppText>
          )
        }
        renderItem={({ item }) => (
          <ListRow
            left={
              <View style={[styles.entryIcon, !item.out && styles.entryIconIn]}>
                <Ionicons name={item.icon} size={18} color={item.out ? theme.colors.textSecondary : theme.colors.brandLight} />
              </View>
            }
            title={item.label}
            subtitle={item.when}
            right={
              <AppText style={[styles.amount, { color: item.out ? theme.colors.text : theme.colors.brandLight }]}>
                {item.amount}
              </AppText>
            }
          />
        )}
      />
    </KeyboardScreen>
  );
}

function PackTile({
  top,
  bottom,
  label,
  onPress,
  busy,
  disabled,
}: {
  top: string;
  bottom: string;
  label: string;
  onPress: () => void;
  busy: boolean;
  disabled: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled }}
      style={({ pressed }) => [
        styles.pack,
        styles.packTile,
        (pressed || (disabled && !busy)) && { opacity: 0.55 },
      ]}
    >
      <AppText style={styles.packTop}>{busy ? "Opening…" : top}</AppText>
      <AppText style={styles.packBottom} numberOfLines={1} adjustsFontSizeToFit>
        {bottom}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  balanceCard: {
    marginHorizontal: 16,
    paddingHorizontal: 22,
    paddingVertical: 20,
    borderRadius: theme.radius.xl,
    backgroundColor: theme.colors.brandDark,
  },
  balanceLabel: { fontSize: 14, lineHeight: 20, color: "rgba(243,239,232,0.82)" },
  balance: { marginTop: 2, fontFamily: theme.font.display, fontSize: 42, lineHeight: 56, letterSpacing: -1 },
  earnings: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginHorizontal: 16,
    marginTop: 10,
    paddingHorizontal: 22,
    paddingVertical: 14,
    borderRadius: theme.radius.lg,
    backgroundColor: theme.colors.backgroundElevated,
  },
  earningsLabel: { fontSize: 14, lineHeight: 20, color: theme.colors.textSecondary },
  earningsValue: { fontFamily: theme.font.bodyBold, fontSize: 20, lineHeight: 28 },
  link: { fontFamily: theme.font.bodySemi, fontSize: 14, color: theme.colors.brandLight },
  pending: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 16,
    marginTop: 10,
    padding: 14,
    borderRadius: theme.radius.md,
    backgroundColor: "rgba(232,168,124,0.12)",
  },
  pendingText: { flex: 1, fontSize: 14, lineHeight: 20 },
  section: {
    paddingHorizontal: 20,
    marginTop: 26,
    marginBottom: 12,
    fontFamily: theme.font.bodyBold,
    fontSize: 17,
    lineHeight: 24,
  },
  packs: { flexDirection: "row", flexWrap: "wrap", gap: 10, paddingHorizontal: 16 },
  pack: { flexBasis: "30%", flexGrow: 1 },
  packTile: {
    height: 88,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
    borderRadius: 18,
    backgroundColor: "rgba(45,212,191,0.12)",
    borderWidth: 1,
    borderColor: "rgba(45,212,191,0.35)",
  },
  packTop: { fontFamily: theme.font.bodyBold, fontSize: 19, lineHeight: 26 },
  packBottom: { fontSize: 12, lineHeight: 18, color: theme.colors.textSecondary },
  noteText: {
    paddingHorizontal: 20,
    marginTop: 12,
    fontSize: 13,
    lineHeight: 19,
    color: theme.colors.textSecondary,
  },
  help: {
    marginHorizontal: 16,
    marginTop: 18,
    paddingTop: 16,
    paddingBottom: 6,
    borderRadius: theme.radius.lg,
    backgroundColor: theme.colors.backgroundElevated,
    overflow: "hidden",
  },
  helpTitle: { paddingHorizontal: 20, fontFamily: theme.font.bodyBold, fontSize: 16, lineHeight: 22 },
  helpText: {
    paddingHorizontal: 20,
    marginTop: 2,
    marginBottom: 4,
    fontSize: 13,
    lineHeight: 19,
    color: theme.colors.textSecondary,
  },
  filters: { gap: 8, paddingHorizontal: 20, paddingBottom: 8 },
  empty: { paddingHorizontal: 20, paddingVertical: 18, color: theme.colors.textSecondary },
  entryIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.surface,
  },
  entryIconIn: { backgroundColor: "rgba(45,212,191,0.14)" },
  amount: { fontFamily: theme.font.bodyBold, fontSize: 15, fontVariant: ["tabular-nums"] },
  customLabel: {
    paddingHorizontal: 20,
    marginTop: 18,
    marginBottom: 8,
    fontFamily: theme.font.bodySemi,
    fontSize: 14,
    lineHeight: 20,
  },
  customRow: { flexDirection: "row", gap: 10, paddingHorizontal: 16 },
  customField: {
    flex: 1,
    height: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: "rgba(45,212,191,0.35)",
    backgroundColor: theme.colors.backgroundElevated,
  },
  rupee: { fontFamily: theme.font.bodyBold, fontSize: 18, lineHeight: 24 },
  customInput: {
    flex: 1,
    minWidth: 0,
    height: 50,
    padding: 0,
    fontFamily: theme.font.bodySemi,
    fontSize: 16,
    color: theme.colors.text,
  },
  customPay: { minWidth: 120 },
  customNote: { paddingHorizontal: 20, marginTop: 8, fontSize: 14, lineHeight: 20, color: theme.colors.textSecondary },
});
