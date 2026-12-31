import { useEffect, useRef } from "react";
import { Stack, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { AppState, View, ActivityIndicator, Platform } from "react-native";
import * as SplashScreen from "expo-splash-screen";
import Toast from "react-native-toast-message";
import { useAuthStore } from "../src/store/authStore";
import { useCallStore } from "../src/store/callStore";
import { endCall } from "../src/services/callSession";
import { registerCallForegroundTask } from "../src/services/CallForegroundService";
import { socketService } from "../src/services/socket";
import {
  consumePendingCall,
  registerNotifeeForeground,
  cancelCallNotification,
  clearPendingCall,
} from "../src/services/IncomingCallService";
import { subscribeCallRoute } from "../src/services/callRouter";
import { subscribeNavigation } from "../src/services/navigationQueue";
import { theme } from "../src/theme/tokens";
import { useAppFonts } from "../src/theme/fonts";
import { CallOverlay } from "../src/components/call/CallOverlay";
import { ForceUpdateGate } from "../src/components/ForceUpdateGate";
import {
  registerDevicePushToken,
  syncPushTokenIfPermitted,
} from "../src/services/pushRegistration";
import { ensureNotificationChannels } from "../src/services/notificationChannels";
import { callsAPI } from "../src/services/api";
import { useNotificationsStore } from "../src/store/notificationsStore";
import { useChatStore } from "../src/store/chatStore";
import { isChatThreadOpen } from "../src/services/activeChat";
import { ensureAllPermissions } from "../src/services/permissions";
import { openCallScreen, buildCallParamsFromActive } from "../src/services/callNavigation";
import {
  consumeIncomingLaunch,
  dismissIncomingCallUi,
  ringNatively,
  setIncomingCallReady,
  setReceivedCallOnScreen,
} from "../src/services/incomingCallLaunch";
import { promptCallAlerts } from "../src/services/callAlerts";

SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const { fontsLoaded } = useAppFonts();
  const { hydrate, loading, user, token } = useAuthStore();
  const setIncoming = useCallStore((s) => s.setIncoming);
  const router = useRouter();
  const hadSession = useRef(false);

  useEffect(() => {
    hydrate();
    // Notification channels must exist before the first push. The incoming
    // channel owns the custom sound and the white silhouette icon.
    ensureNotificationChannels();
    registerCallForegroundTask();
    const unsub = registerNotifeeForeground();
    return () => {
      unsub?.();
    };
  }, []);

  // If an already-authenticated session is rejected later (expired or revoked
  // token), send the user back to login. Do nothing on a cold start with no
  // token, so public/deep-linked screens are not hijacked.
  useEffect(() => {
    if (token) {
      hadSession.current = true;
      return;
    }
    if (!loading && hadSession.current) {
      hadSession.current = false;
      endCall({ review: false });
      router.replace("/(auth)/login");
    }
  }, [token, loading, router]);

  useEffect(() => {
    if (fontsLoaded && !loading) {
      SplashScreen.hideAsync().catch(() => {});
    }
  }, [fontsLoaded, loading]);

  // FCM rotates tokens while the app is backgrounded/killed. Re-upload on every
  // foreground so an offline creator cannot silently keep a dead token.
  useEffect(() => {
    if (!user || !token) return;
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        syncPushTokenIfPermitted().catch(() => {});
      }
    });
    return () => sub.remove();
  }, [user, token]);

  useEffect(() => {
    if (!user || !token) return;

    // Permissions first, then the push token. getToken() succeeds even when
    // notifications are denied, producing a token that can never display
    // anything -- so registration must not race the permission dialog.
    (async () => {
      // Camera, mic and notifications once per session. Every branch is a
      // no-op when the permission is already held, so this never re-prompts.
      await ensureAllPermissions();
      await registerDevicePushToken();
      if (user.user_type === "creator") {
        await promptCallAlerts(() => router.push("/call-alerts"));
      }
    })();

    /**
     * The only place an incoming screen is opened.
     *
     * Incoming calls can arrive through the socket, an FCM notification tap,
     * the persisted headless payload, and the active-call recovery endpoint.
     * They all converge here. The store claim is synchronous, so the second
     * caller is rejected before it can push a second route.
     */
    const openIncoming = async (
      payload: any,
      opts?: { action?: string; verify?: boolean }
    ) => {
      const callId = String(payload?.call_id || payload?.callId || "");
      if (!callId) return;

      // A decline coming from a legacy native/notification action must reject
      // server-side, not open the in-app screen.
      if (opts?.action === "decline") {
        try {
          await callsAPI.reject(callId, String(payload?.decline_token || ""));
        } catch {
          /* already handled */
        }
        await cancelCallNotification(callId);
        dismissIncomingCallUi(callId);
        clearPendingCall(callId).catch(() => {});
        setIncoming(null);
        useCallStore.getState().setIncomingOpen(null);
        return;
      }

      // The native lock screen owns the ring while this activity is not
      // visible. Accept is the exception: it is what brings the app forward.
      if (
        Platform.OS === "android" &&
        AppState.currentState !== "active" &&
        opts?.action !== "accept"
      ) {
        // The push normally got there first. When the phone held it back, this
        // connection is the only thing that knows about the call.
        if (payload?.decline_token) ringNatively(payload);
        return;
      }

      // Notification taps can be seconds old. Confirm with the authoritative
      // call state before showing a screen; if the call was already accepted,
      // go straight to the call screen instead.
      let effective = payload;
      if (opts?.verify) {
        try {
          // Short timeout: a notification tap must not wait 30s for a cold
          // Render instance before showing the call screen.
          const res = await callsAPI.active({ timeout: 3500 });
          const active = res.data;
          const call = active?.call;
          if (
            !call ||
            call.call_id !== callId ||
            active.role !== "receiver" ||
            call.status !== "RINGING"
          ) {
            if (
              call?.call_id === callId &&
              ["ACCEPTED", "LIVE"].includes(call.status)
            ) {
              const params = buildCallParamsFromActive(active);
              if (params) openCallScreen(params);
            } else if (opts?.action === "accept") {
              // Accepted from the lock screen just as the call ended.
              setReceivedCallOnScreen(false);
              Toast.show({ type: "info", text1: "This call has ended" });
            }
            dismissIncomingCallUi(callId);
            return;
          }
          // Merge the fresh server record over the push payload, keeping the
          // push's caller name/picture/decline token when the active endpoint
          // does not carry them.
          effective = { ...call, ...payload };
        } catch {
          /* network unavailable: trust the fresh push payload */
        }
      }

      const store = useCallStore.getState();
      if (store.activeCallId) return;
      // The server allows only one ringing call per creator. Refusing a second
      // screen here also protects against duplicate socket/push deliveries.
      if (store.incomingOpen) return;

      store.setIncomingOpen(callId);
      setIncoming(effective);
      // The in-app screen is now the only UI. Drop the lock-screen activity.
      dismissIncomingCallUi(callId);
      // Clean up any legacy Notifee notification/persisted payload. Do not
      // await: the incoming screen must appear immediately.
      cancelCallNotification(callId).catch(() => {});

      router.push({
        pathname: "/incoming-call",
        params: {
          callId,
          callerName: effective.caller_name || "Someone",
          callerId: effective.caller_id || "",
          callerPicture: effective.caller_picture || "",
          callType: effective.call_type || "AUDIO",
          channelName: effective.channel_name || "",
          declineToken: effective.decline_token || "",
          autoAccept: opts?.action === "accept" ? "1" : "",
        },
      });
    };

    const onIncoming = async (payload: any) => {
      await openIncoming(payload);
    };

    const onCancelNotif = async (payload: any) => {
      await cancelCallNotification(payload?.call_id);
      dismissIncomingCallUi(payload?.call_id);
      clearPendingCall(payload?.call_id).catch(() => {});
      setIncoming(null);
      // Release the slot so a subsequent call for the same id can open again.
      useCallStore.getState().setIncomingOpen(null);
    };

    const onNewNotification = (payload: any) => {
      if (!payload || payload.type === "incoming_call") return;
      useNotificationsStore.getState().setUnread(
        useNotificationsStore.getState().unread + 1
      );
      Toast.show({
        type: payload.type?.includes("reject") ? "error" : "info",
        text1: payload.title || "New update",
        text2: payload.message,
        visibilityTime: 4000,
      });
    };

    const onChatMessage = (payload: any) => {
      useChatStore.getState().refresh();
      if (!payload || isChatThreadOpen(payload.conversation_id)) return;
      const preview = String(payload.text || "").slice(0, 80);
      Toast.show({
        type: "info",
        text1: "New message",
        text2: preview || "Open Chat to reply",
        onPress: () => {
          Toast.hide();
          if (payload.conversation_id) router.push(`/chat/${payload.conversation_id}`);
        },
        visibilityTime: 4000,
      });
    };

    // From here a ring can be shown in the app, so the native side may hand
    // it over.
    setIncomingCallReady(true);
    socketService.on("incoming_call", onIncoming);
    socketService.on("chat_message", onChatMessage);
    socketService.on("cancel_call_notification", onCancelNotif);
    socketService.on("call_cancelled", onCancelNotif);
    socketService.on("call_missed", onCancelNotif);
    socketService.on("new_notification", onNewNotification);
    useNotificationsStore.getState().refresh();

    // Notification taps (cold start, backgrounded, or while running) all land
    // here. Verification is deliberately on: a tap can race the ring timeout.
    const unsubscribeRoute = subscribeCallRoute(async (payload) => {
      await openIncoming(payload, {
        action: payload.action,
        verify: payload.action !== "decline",
      });
    });

    // Taps on non-call notifications (creator online, approval, withdrawal).
    // Buffered when the tap cold-started the app, so it still navigates.
    const unsubscribeNav = subscribeNavigation((path) => {
      router.push(path as never);
    });

    // Cold start is handled by the recovery below. This only runs after the
    // app has been in the background, which is when Accept or a manual return
    // should take over from the lock-screen UI.
    let initialRecoveryDone = false;
    let leftForeground = AppState.currentState !== "active";
    const onAppState = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        leftForeground = true;
        return;
      }
      if (!initialRecoveryDone || !leftForeground) return;
      leftForeground = false;
      const store = useCallStore.getState();
      if (store.incomingOpen || store.activeCallId) return;
      consumeIncomingLaunch()
        .then((launch) => {
          if (launch?.action === "accept" && launch.call_id) {
            return openIncoming(launch, { action: "accept", verify: true });
          }
          return callsAPI.active({ timeout: 4000 }).then((res) => {
            const call = res.data?.call;
            if (call?.status === "RINGING" && res.data?.role === "receiver") {
              return openIncoming(call);
            }
          });
        })
        .catch(() => {});
    });

    /**
     * Cold-start recovery.
     *
     * /calls/active is authoritative. A persisted push payload is only used
     * when the active request cannot be completed, or when it matches the
     * active RINGING call. A lock-screen Accept is consumed first so it cannot
     * also open a second ringing screen.
     */
    (async () => {
      try {
        const launch = await consumeIncomingLaunch();
        const pending = await consumePendingCall();
        if (launch?.action === "accept" && launch.call_id) {
          await openIncoming(
            { ...pending, ...launch, type: "incoming_call" },
            { action: "accept", verify: true }
          );
          return;
        }
        let activeData: any = null;
        let activeKnown = false;
        try {
          const res = await callsAPI.active({ timeout: 6000 });
          activeData = res.data;
          activeKnown = true;
        } catch {
          /* offline: the fresh persisted payload is the best available state */
        }

        // Accept can be tapped while that request was in flight.
        const lateLaunch = await consumeIncomingLaunch();
        if (lateLaunch?.action === "accept" && lateLaunch.call_id) {
          await openIncoming(lateLaunch, { action: "accept", verify: true });
          return;
        }

        const call = activeData?.call;
        const role = activeData?.role;
        if (call) {
          if (call.status === "RINGING" && role === "receiver") {
            const effective =
              pending?.call_id === call.call_id ? { ...call, ...pending } : call;
            await openIncoming(effective);
            return;
          }
          if (
            ["ACCEPTED", "LIVE"].includes(call.status) ||
            (call.status === "RINGING" && role === "caller")
          ) {
            const params = buildCallParamsFromActive(activeData);
            if (params) openCallScreen(params);
            return;
          }
        }

        if (pending?.call_id && !activeKnown) {
          await openIncoming(pending);
        }
      } finally {
        initialRecoveryDone = true;
      }
    })();

    return () => {
      setIncomingCallReady(false);
      unsubscribeRoute();
      unsubscribeNav();
      onAppState.remove();
      socketService.off("incoming_call", onIncoming);
      socketService.off("cancel_call_notification", onCancelNotif);
      socketService.off("call_cancelled", onCancelNotif);
      socketService.off("call_missed", onCancelNotif);
      socketService.off("new_notification", onNewNotification);
      socketService.off("chat_message", onChatMessage);
    };
  }, [user]);

  if (loading || !fontsLoaded) {
    return (
      <View
        style={{
          flex: 1,
          justifyContent: "center",
          alignItems: "center",
          backgroundColor: theme.colors.background,
        }}
      >
        <ActivityIndicator color={theme.colors.brandLight} size="large" />
      </View>
    );
  }

  return (
    <>
      <StatusBar style="light" />
      <ForceUpdateGate />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.colors.background },
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="(auth)/login" />
        <Stack.Screen name="(auth)/complete-profile" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen
          name="incoming-call"
          options={{ presentation: "fullScreenModal", gestureEnabled: false }}
        />
        <Stack.Screen name="creator/[id]" />
        <Stack.Screen name="pricing-setup" />
        <Stack.Screen name="creator-photos" />
        <Stack.Screen name="verification-selfie" />
        <Stack.Screen name="pending-approval" />
        <Stack.Screen name="call-review" />
        <Stack.Screen name="call-history" />
        <Stack.Screen name="call-alerts" />
        <Stack.Screen name="chat/[conversationId]" />
        <Stack.Screen name="edit-profile" />
        <Stack.Screen name="notifications" />
        <Stack.Screen name="support" />
        <Stack.Screen name="earnings" />
        <Stack.Screen name="withdraw" />
        <Stack.Screen name="reviews" />
        <Stack.Screen name="privacy" />
        <Stack.Screen name="terms" />
      </Stack>
      <CallOverlay />
      <Toast />
    </>
  );
}
