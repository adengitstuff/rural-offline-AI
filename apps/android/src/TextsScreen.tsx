import { FlatList, Pressable, Text, View } from "react-native";
import { parseFrame, segmentInfo } from "./core";
import { c, s } from "./theme";
import type { LogEntry } from "./types";

/** Every text Aiyo sent or received, raw — what actually crossed the air. */
export function TextsScreen({ log, onClear }: { log: LogEntry[]; onClear: () => void }) {
  return (
    <FlatList
      data={[...log].reverse()}
      keyExtractor={(e) => e.id}
      contentContainerStyle={[s.pad, { paddingBottom: 32 }]}
      ListHeaderComponent={
        <View style={[s.card, { backgroundColor: c.sunk, borderWidth: 0 }]}>
          <Text style={s.muted}>
            These are the real text messages. They also sit in your normal Messages app — you never need to open it. Ours start with “S1|”.
          </Text>
        </View>
      }
      ListEmptyComponent={<Text style={[s.muted, { textAlign: "center", marginTop: 24 }]}>No texts yet.</Text>}
      ListFooterComponent={
        log.length ? (
          <Pressable onPress={onClear} style={[s.btnGhost, { alignSelf: "center", marginTop: 8 }]}>
            <Text style={s.btnGhostText}>Clear list</Text>
          </Pressable>
        ) : undefined
      }
      renderItem={({ item }) => {
        const f = parseFrame(item.body);
        const kind = f.t === "q" ? "Question" : f.t === "a" ? `Answer ${f.i}/${f.n}` : f.t === "x" ? `Notice · ${f.code}` : "Text";
        const info = segmentInfo(item.body);
        return (
          <View style={[s.card, { gap: 6, padding: 12 }, item.dir === "in" && { backgroundColor: c.accentSoft, borderColor: "transparent" }]}>
            <View style={[s.row, { justifyContent: "space-between" }]}>
              <Text style={[s.small, { fontWeight: "700", color: item.dir === "in" ? c.accentInk : c.ink2 }]}>
                {item.dir === "out" ? "SENT TO" : "FROM"} {item.number} · {kind}
              </Text>
              <Text style={s.small}>{new Date(item.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</Text>
            </View>
            <Text style={s.mono} selectable>
              {item.body}
            </Text>
            <Text style={s.small}>
              {info.segments} {info.segments === 1 ? "text" : "texts"} · {info.slots} {info.encoding === "GSM-7" ? "chars" : "Unicode chars"}
            </Text>
          </View>
        );
      }}
    />
  );
}
