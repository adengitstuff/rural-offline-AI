// Aiyo — the offline sender. Works with no internet: questions leave as SMS,
// answers come back as SMS and are put back together here.

import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PermissionsAndroid, Platform, Pressable, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { SathiSms } from "./modules/sathi-sms";
import { AskScreen } from "./src/AskScreen";
import {
  SmsSender,
  canSpend,
  encodeCheck,
  encodeFriend,
  parseFrame,
  parseNodes,
  currentBudget,
  newCid,
  remainingTexts,
  segmentInfo,
  senderRoutes,
  spend,
  type AskStatus,
  type BudgetState,
} from "./src/core";
import { SettingsScreen } from "./src/SettingsScreen";
import { useStored } from "./src/stored";
import { TextsScreen } from "./src/TextsScreen";
import { c, s } from "./src/theme";
import { DEFAULT_SETTINGS, type LogEntry, type Settings, type Turn } from "./src/types";

type Screen = "ask" | "texts" | "settings";

export default function App() {
  return (
    <SafeAreaProvider>
      <Main />
    </SafeAreaProvider>
  );
}

function Main() {
  const [tab, setTab] = useState<Screen>("ask");
  const [settings, setSettings, settingsReady] = useStored<Settings>("settings", DEFAULT_SETTINGS);
  const [budget, setBudget] = useStored<BudgetState | undefined>("budget", undefined);
  const [turns, setTurns, turnsReady] = useStored<Turn[]>("turns", []);
  const [log, setLog] = useStored<LogEntry[]>("log", []);
  const [smsReady, setSmsReady] = useState<boolean | null>(null);
  const [network, setNetwork] = useStored<{ available: number; online: number; at: number } | null>("network", null);
  const [checking, setChecking] = useState(false);

  // The sender lives for the whole session; it reads current values through refs.
  const live = useRef({ settings, budget });
  live.current = { settings, budget };

  const addLog = useCallback(
    (e: Omit<LogEntry, "id" | "at">) => setLog((l) => [...l.slice(-199), { ...e, id: `${Date.now()}-${Math.random()}`, at: Date.now() }]),
    [setLog],
  );
  const setStatus = useCallback((cid: string, status: AskStatus) => setTurns((ts) => ts.map((t) => (t.cid === cid ? { ...t, status } : t))), [setTurns]);

  const sender = useMemo(
    () =>
      new SmsSender({
        async send(to, body) {
          if (!SathiSms) throw new Error("Texting isn't available in this build. Run `npm run android` to install the development build.");
          const n = segmentInfo(body).segments;
          const { settings: st, budget: b } = live.current;
          if (!canSpend(b, st.textsPerHour, n, Date.now(), "hour")) throw new Error(`That would go over your ${st.textsPerHour} texts this hour. You can raise the limit in Settings.`);
          await SathiSms.send(to, body);
          setBudget((old) => spend(old, n, Date.now(), "hour"));
          addLog({ dir: "out", number: to, body });
        },
        onStatus: setStatus,
        get relativeTimeoutMs() {
          return live.current.settings.relativeWaitSeconds * 1000;
        },
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  // Incoming texts: log every one, let the sender claim Aiyo's.
  useEffect(() => {
    if (!SathiSms) return;
    const sub = SathiSms.addListener("onSms", ({ from, body }) => {
      addLog({ dir: "in", number: from, body });
      const f = parseFrame(body);
      if (f.t === "x" && f.code === "nodes") {
        const n = parseNodes(f.note);
        if (n) setNetwork({ ...n, at: Date.now() });
        setChecking(false);
        return;
      }
      sender.receive(from, body);
    });
    return () => sub.remove();
  }, [sender, addLog]);

  // Conversations cut off by an app restart can't resume; say so plainly.
  useEffect(() => {
    if (!turnsReady) return;
    setTurns((ts) =>
      ts.map((t) => (t.status && !["answered", "failed"].includes(t.status.phase) ? { ...t, status: { phase: "failed", reason: "The app was closed before the answer arrived." } } : t)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnsReady]);

  const grant = useCallback(async () => {
    if (Platform.OS !== "android") return setSmsReady(false);
    const res = await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.SEND_SMS, PermissionsAndroid.PERMISSIONS.RECEIVE_SMS]);
    setSmsReady(Object.values(res).every((r) => r === PermissionsAndroid.RESULTS.GRANTED));
  }, []);
  useEffect(() => {
    void grant();
  }, [grant]);

  const ask = (text: string) => {
    const cid = newCid();
    setTurns((ts) => [...ts.slice(-49), { cid, question: text, kind: "ask", status: null, at: Date.now() }]);
    // Everything goes to the central number; the network puts friends first.
    const routes = senderRoutes([], settings.relayNumber);
    void sender.ask({ text, kind: "ask", region: settings.region || undefined, prefer: settings.prefer, long: !settings.limitTexts }, routes, cid);
  };

  const now = Date.now();
  const left = remainingTexts(budget, settings.textsPerHour, now, "hour");
  const used = currentBudget(budget, now, "hour").used;

  return (
    <SafeAreaView style={s.screen} edges={["top", "bottom"]}>
      <StatusBar style="dark" />
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 10 }}>
        {tab === "ask" ? (
          <View />
        ) : (
          <Pressable onPress={() => setTab(tab === "texts" ? "settings" : "ask")} hitSlop={10} accessibilityLabel="Back">
            <Text style={{ fontSize: 17, fontWeight: "600", color: c.accent }}>‹ {tab === "texts" ? "Settings" : "Back"}</Text>
          </Pressable>
        )}
        <View style={s.row}>
          <View style={[s.row, { backgroundColor: c.sunk, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 }]}>
            <View style={{ width: 8, height: 8, borderRadius: 4, borderWidth: 1.5, borderColor: smsReady ? c.accent : c.ink3, backgroundColor: smsReady ? c.accent : "transparent" }} />
            <Text style={{ fontSize: 14, fontWeight: "600", color: c.ink2 }}>{smsReady ? "Texting ready" : "Texting off"}</Text>
          </View>
          {tab === "ask" && (
            <Pressable onPress={() => setTab("settings")} hitSlop={10} accessibilityLabel="Settings" style={{ padding: 6 }}>
              <Text style={{ fontSize: 20, color: c.ink2 }}>⚙︎</Text>
            </Pressable>
          )}
        </View>
      </View>

      {!SathiSms && (
        <View style={{ backgroundColor: c.saffronSoft, padding: 12 }}>
          <Text style={{ color: c.saffronInk, fontSize: 14 }}>This build has no texting module. Install the development build with `npm run android` (Expo Go can't send SMS).</Text>
        </View>
      )}

      <View style={{ flex: 1 }}>
        {tab === "ask" && (
          <AskScreen
            turns={turns}
            ready={settingsReady}
            textsLeft={left}
            onAsk={ask}
            prefer={settings.prefer}
            limitTexts={settings.limitTexts}
            onPrefer={(prefer) => setSettings((x) => ({ ...x, prefer }))}
            onLimitTexts={(limitTexts) => setSettings((x) => ({ ...x, limitTexts }))}
            network={network}
            checking={checking}
            onCheck={async () => {
              if (!SathiSms) return;
              const body = encodeCheck(newCid());
              setChecking(true);
              setTimeout(() => setChecking(false), 60_000);
              await SathiSms.send(settings.relayNumber, body).catch(() => setChecking(false));
              setBudget((old) => spend(old, 1, Date.now(), "hour"));
              addLog({ dir: "out", number: settings.relayNumber, body });
            }}
            onRetry={(t) => {
              setTurns((ts) => ts.filter((x) => x.cid !== t.cid));
              ask(t.question);
            }}
          />
        )}
        {tab === "texts" && <TextsScreen log={log} onClear={() => setLog([])} />}
        {tab === "settings" && (
          <SettingsScreen
            settings={settings}
            onChange={setSettings}
            onAddFriend={async (name, phone) => {
              if (!SathiSms) throw new Error("Texting isn't available in this build.");
              const body = encodeFriend({ cid: newCid(), phone, name: settings.myName || "A friend" });
              await SathiSms.send(settings.relayNumber, body);
              setBudget((old) => spend(old, 1, Date.now(), "hour"));
              addLog({ dir: "out", number: settings.relayNumber, body });
            }} usedThisHour={used} smsReady={smsReady} onGrant={grant} onTexts={() => setTab("texts")} textCount={log.length} />
        )}
      </View>

    </SafeAreaView>
  );
}
