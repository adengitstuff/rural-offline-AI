import { useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { BRAND, type AskStatus } from "./core";
import { c, s } from "./theme";
import type { Turn } from "./types";

/** A search bar. The question leaves as a text; the answer comes back as texts. */
export function AskScreen({
  turns,
  onAsk,
  onRetry,
  textsLeft,
  ready,
  prefer,
  limitTexts,
  onPrefer,
  onLimitTexts,
  network,
  checking,
  onCheck,
}: {
  turns: Turn[];
  onAsk: (text: string) => void;
  onRetry: (t: Turn) => void;
  textsLeft: number;
  ready: boolean;
  prefer: "local" | "online";
  limitTexts: boolean;
  onPrefer: (p: "local" | "online") => void;
  onLimitTexts: (v: boolean) => void;
  network: { available: number; online: number; at: number } | null;
  checking: boolean;
  onCheck: () => void;
}) {
  const [text, setText] = useState("");
  const busy = turns.some((t) => t.status && !["answered", "failed"].includes(t.status.phase));
  const home = turns.length === 0;

  const send = () => {
    const q = text.trim();
    if (!q || busy || !ready) return;
    setText("");
    onAsk(q);
  };

  const search = (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", height: 56, borderRadius: 28, backgroundColor: c.surface, borderWidth: 1, borderColor: c.line, paddingLeft: 20, paddingRight: 6, elevation: 2 }}>
        <TextInput
          style={{ flex: 1, fontSize: 17, color: c.ink }}
          value={text}
          onChangeText={setText}
          placeholder="Ask anything"
          placeholderTextColor={c.ink3}
          returnKeyType="search"
          onSubmitEditing={send}
          editable={!busy}
        />
        <Pressable onPress={send} disabled={!text.trim()} style={{ height: 44, paddingHorizontal: 18, borderRadius: 22, backgroundColor: c.accent, alignItems: "center", justifyContent: "center", opacity: text.trim() ? 1 : 0.4 }} accessibilityLabel="Ask AI">
          <Text style={{ color: "#fff", fontSize: 15, fontWeight: "700" }}>Ask AI</Text>
        </Pressable>
      </View>
      <View style={[s.row, { justifyContent: "center", gap: 10, flexWrap: "wrap" }]}>
        <View style={{ flexDirection: "row", backgroundColor: c.sunk, borderRadius: 999, padding: 3 }}>
          {(["local", "online"] as const).map((p) => (
            <Pressable key={p} onPress={() => onPrefer(p)} style={{ paddingHorizontal: 14, paddingVertical: 6, borderRadius: 999, backgroundColor: prefer === p ? c.surface : "transparent" }} accessibilityState={{ selected: prefer === p }}>
              <Text style={{ fontSize: 14, fontWeight: "600", color: prefer === p ? c.ink : c.ink2 }}>{p === "local" ? "On-device AI" : "Online AI"}</Text>
            </Pressable>
          ))}
        </View>
        <Pressable onPress={() => onLimitTexts(!limitTexts)} style={s.row} accessibilityRole="checkbox" accessibilityState={{ checked: !limitTexts }}>
          <View style={{ width: 18, height: 18, borderRadius: 4, borderWidth: 1.5, borderColor: !limitTexts ? c.accent : c.ink3, backgroundColor: !limitTexts ? c.accent : "transparent", alignItems: "center", justifyContent: "center" }}>
            {!limitTexts && <Text style={{ color: "#fff", fontSize: 12, fontWeight: "800" }}>✓</Text>}
          </View>
          <Text style={{ fontSize: 14, color: c.ink2 }}>Longer replies</Text>
        </Pressable>
      </View>
      <Text style={[s.small, { textAlign: "center" }]}>
        {prefer === "online" ? "Your request will wait up to 5 minutes for a large AI model online." : "Your request will try an on-device AI first, for the fastest answer."} Important questions always go online if anyone can. · {textsLeft} texts left this hour
      </Text>
      <View style={[s.row, { justifyContent: "center" }]}>
        <Text style={s.small}>{network ? `Checked ${ago(network.at)}: ${network.available} available, ${network.online} online` : "Network not checked yet"}</Text>
        <Pressable onPress={onCheck} disabled={checking} hitSlop={8}>
          <Text style={{ fontSize: 13, fontWeight: "700", color: c.accent }}>{checking ? "Checking…" : "Check"}</Text>
        </Pressable>
      </View>
    </View>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
      <ScrollView contentContainerStyle={[s.pad, { flexGrow: 1 }, home && { justifyContent: "center", paddingBottom: 120 }]} keyboardShouldPersistTaps="handled">
        {home && <Text style={{ fontSize: 52, fontWeight: "800", letterSpacing: -2, color: c.ink, textAlign: "center", marginBottom: 8 }}>{BRAND.name}</Text>}
        {search}
        {[...turns].reverse().map((t) => (
          <View key={t.cid} style={[s.card, { gap: 10 }]}>
            <Text style={[s.h2, { fontSize: 18 }]}>{t.question}</Text>
            <Reply turn={t} onRetry={() => onRetry(t)} />
          </View>
        ))}
        <Text style={{ marginTop: "auto", paddingTop: 18, textAlign: "center", fontSize: 12, color: c.ink3 }}>{BRAND.name} isn't a licensed medical professional. Seek qualified help for medical emergencies.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Reply({ turn, onRetry }: { turn: Turn; onRetry: () => void }) {
  const st = turn.status;
  if (!st) return null;
  if (st.phase === "answered")
    return (
      <View style={{ gap: 6 }}>
        <Text style={[s.body, { lineHeight: 23 }]}>{st.text}</Text>
        <Text style={s.small}>
          From a receiver by text{st.source === "d" ? ", on their device" : st.source === "c" ? ", with Gemini online" : ""}
        </Text>
        {st.source === "u" && (
          <Text style={{ fontSize: 14, fontWeight: "700", color: c.danger }}>Unsure: no online receiver could be reached. If it's serious, get help in person.</Text>
        )}
        {st.shortened && <Text style={{ fontSize: 13, color: c.saffronInk }}>A shorter answer: no receiver could send a long one right now.</Text>}
      </View>
    );
  if (st.phase === "failed")
    return (
      <View style={{ gap: 8, backgroundColor: c.dangerSoft, borderRadius: 12, padding: 12 }}>
        <Text style={{ color: c.danger, fontSize: 15 }}>{st.reason}</Text>
        <Pressable onPress={onRetry} style={[s.btnGhost, { alignSelf: "flex-start" }]}>
          <Text style={s.btnGhostText}>Try again</Text>
        </Pressable>
      </View>
    );
  return (
    <View style={{ gap: 6 }}>
      <View style={s.row}>
        <ActivityIndicator size="small" color={c.accent} />
        <Text style={[s.body, { flexShrink: 1, color: c.ink2 }]}>{statusLine(st)}</Text>
      </View>
      {"route" in st && <Text style={s.small}>Texting: {st.route.kind === "relay" ? "receiver network" : st.route.label}</Text>}
      {st.phase === "receiving" && (
        <View style={[s.row, { gap: 4 }]}>
          {Array.from({ length: st.of }, (_, i) => (
            <View key={i} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: i < st.got ? c.saffron : c.saffronSoft }} />
          ))}
        </View>
      )}
    </View>
  );
}

function ago(at: number): string {
  const m = Math.round((Date.now() - at) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}

function statusLine(st: AskStatus): string {
  switch (st.phase) {
    case "sending":
      return "Sending a text…";
    case "waiting":
      return "Retrieving information from a receiver…";
    case "hang-tight":
      return "No receiver free yet. Hang tight, we keep trying.";
    case "receiving":
      return `Receiving answer ${st.got}/${st.of}…`;
    default:
      return "";
  }
}
