import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { walletAPI } from "../services/api";

/** Spendable balance, read again each time the screen is shown. Null until known. */
export function useWalletBalance(enabled = true): number | null {
  const [balance, setBalance] = useState<number | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (!enabled) return;
      let active = true;
      walletAPI
        .balance()
        .then((r) => {
          const next = Number(r.data?.balance);
          if (active && !Number.isNaN(next)) setBalance(next);
        })
        .catch(() => {});
      return () => {
        active = false;
      };
    }, [enabled])
  );
  return balance;
}
