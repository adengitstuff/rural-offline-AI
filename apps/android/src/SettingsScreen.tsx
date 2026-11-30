import { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { BRAND, normalizePhone } from "./core";
import { c, s } from "./theme";
import type { Settings } from "./types";

export function SettingsScreen({
  settings,
  onChange,
  usedThisHour,
  smsReady,
  onGrant,
  onTexts,
  textCount,
  onAddFriend,
}: {
  settings: Settings;
  onChange: (s: Settings) => void;
  usedThisHour: number;
  smsReady: boolean | null;
  onGrant: () => void;
  onTexts: () => void;
  textCount: number;
  onAddFriend: (name: string, phone: string) => Promise<void>;
}) {
  const [note, setNote] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => onChange({ ...settings, [k]: v });
  const add = () => {
    const p = normalizePhone(phone);
    if (p.replace("+", "").length < 7) return setNote("Enter their full number with its country code, like +1 555 123 4567.");
    set("relatives", [...settings.relatives.filter((r) => r.phone !== p), { name: name.trim() || p, phone: p }]);
    setNote("Sending a friend request by text…");
    onAddFriend(name.trim() || p, p).then(
      () => setNote("Sent. They'll see it with your next question."),
      (e) => setNote(e instanceof Error ? e.message : String(e)),
    );
    setName("");
    setPhone("");
  };
  const move = (i: number, d: -1 | 1) => {
    const list = [...settings.relatives];
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j]!, list[i]!];
    set("relatives", list);
  };

  return (
    <ScrollView contentContainerStyle={[s.pad, { paddingBottom: 40 }]} keyboardShouldPersistTaps="handled">
      {smsReady === false && (
        <View style={[s.card, { backgroundColor: c.saffronSoft, borderColor: "transparent" }]}>
          <Text style={[s.body, { color: c.saffronInk }]}>{BRAND.name} needs permission to send and receive texts.</Text>
          <Pressable onPress={onGrant} style={[s.btn, { alignSelf: "flex-start" }]}>
            <Text style={s.btnText}>Allow texts</Text>
          </Pressable>
        </View>
      )}

      <View style={s.card}>
        <Text style={s.h2}>Friends</Text>
        <Text style={s.muted}>Friends who help on {BRAND.name} get your questions first, and see your name.</Text>
        <TextInput style={s.input} value={settings.myName} onChangeText={(v) => set("myName", v)} placeholder="Your name, for friends" placeholderTextColor={c.ink3} />
        {settings.relatives.map((r, i) => (
          <View key={r.phone} style={[s.row, { justifyContent: "space-between", paddingVertical: 6, borderTopWidth: i ? 1 : 0, borderTopColor: c.line }]}>
            <View style={{ flex: 1 }}>
              <Text style={s.label}>
                {i + 1}. {r.name}
              </Text>
              <Text style={s.small}>{r.phone}</Text>
            </View>
            <Pressable onPress={() => move(i, -1)} hitSlop={8} accessibilityLabel="Move up">
              <Text style={[s.muted, { fontSize: 18, paddingHorizontal: 6 }]}>↑</Text>
            </Pressable>
            <Pressable onPress={() => set("relatives", settings.relatives.filter((_, j) => j !== i))} hitSlop={8} accessibilityLabel="Remove">
              <Text style={[s.muted, { fontSize: 18, paddingHorizontal: 6 }]}>×</Text>
            </Pressable>
          </View>
        ))}
        <View style={{ gap: 8 }}>
          <TextInput style={s.input} value={name} onChangeText={setName} placeholder="Name (e.g. Didi in Pokhara)" placeholderTextColor={c.ink3} />
          <View style={s.row}>
            <TextInput style={[s.input, { flex: 1 }]} value={phone} onChangeText={setPhone} placeholder="Phone number" placeholderTextColor={c.ink3} keyboardType="phone-pad" />
            <Pressable onPress={add} style={s.btnGhost}>
              <Text style={s.btnGhostText}>Add</Text>
            </Pressable>
          </View>
        </View>
        {note && <Text style={s.small}>{note}</Text>}
      </View>

      <View style={s.card}>
        <Text style={s.h2}>{BRAND.name} network</Text>
        <Text style={s.muted}>The relay number connects you to receivers. They never see your number.</Text>
        <TextInput style={s.input} value={settings.relayNumber} onChangeText={(v) => set("relayNumber", v)} keyboardType="phone-pad" placeholder="+1 555 0100" placeholderTextColor={c.ink3} />
      </View>

      <View style={s.card}>
        <Text style={s.h2}>Texts per hour</Text>
        <Stepper label={`${usedThisHour} used this hour`} value={settings.textsPerHour} min={1} max={60} step={1} onChange={(v) => set("textsPerHour", v)} />
        <Text style={s.small}>A question is usually 1 text. Answers you receive don't count.</Text>
      </View>

      <View style={s.card}>
        <Text style={s.h2}>Your region</Text>
        <Text style={s.muted}>Optional. Helps find a receiver who knows your area.</Text>
        <TextInput style={s.input} value={settings.region} onChangeText={(v) => set("region", v)} placeholder="City, province or country" placeholderTextColor={c.ink3} />
      </View>
      <Pressable onPress={onTexts} style={[s.card, s.row, { justifyContent: "space-between" }]}>
        <Text style={s.label}>Texts sent and received</Text>
        <Text style={s.muted}>{textCount} ›</Text>
      </Pressable>
    </ScrollView>
  );
}

function Stepper({ label, value, unit = "", min, max, step, onChange }: { label: string; value: number; unit?: string; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return (
    <View style={[s.row, { justifyContent: "space-between" }]}>
      <Text style={s.muted}>{label}</Text>
      <View style={s.row}>
        <Pressable onPress={() => onChange(Math.max(min, value - step))} style={[s.btnGhost, { width: 40, paddingHorizontal: 0 }]} accessibilityLabel="Less">
          <Text style={s.btnGhostText}>−</Text>
        </Pressable>
        <Text style={[s.label, { minWidth: 48, textAlign: "center" }]}>
          {value}
          {unit}
        </Text>
        <Pressable onPress={() => onChange(Math.min(max, value + step))} style={[s.btnGhost, { width: 40, paddingHorizontal: 0 }]} accessibilityLabel="More">
          <Text style={s.btnGhostText}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}
