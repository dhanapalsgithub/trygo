import { useQuery } from "@tanstack/react-query";
import { MapPin, Search } from "lucide-react-native";
import React, { useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useTranslation } from "react-i18next";

import { api } from "@/src/api";
import { colors, font, radius, spacing } from "@/src/theme";
import { Sheet } from "@/src/ui";

type City = { name: string; lat: number; lng: number };

export function CityPicker({ label, value, onChange, testID }: { label: string; value: string | null; onChange: (c: string) => void; testID: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const { data = [] } = useQuery({ queryKey: ["cities"], queryFn: () => api<City[]>("/maps/cities"), staleTime: Infinity });
  const list = useMemo(() => data.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase())), [data, q]);

  return (
    <View style={{ marginBottom: spacing.md }}>
      <Text style={styles.label}>{label}</Text>
      <Pressable testID={testID} onPress={() => setOpen(true)} style={styles.box}>
        <MapPin size={18} color={value ? colors.brandPrimary : colors.muted} />
        <Text style={[styles.value, !value && { color: colors.muted }]}>{value || t("loads.selectCity")}</Text>
      </Pressable>
      <Sheet visible={open} onClose={() => setOpen(false)} title={label} testID={`${testID}-sheet`}>
        <View style={styles.search}>
          <Search size={18} color={colors.muted} />
          <TextInput testID={`${testID}-search`} value={q} onChangeText={setQ} placeholder={t("loads.search")} placeholderTextColor={colors.muted} style={styles.searchInput} autoFocus />
        </View>
        <FlatList
          data={list}
          keyExtractor={(c) => c.name}
          style={{ maxHeight: 420 }}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => (
            <Pressable testID={`${testID}-option-${item.name}`} onPress={() => { onChange(item.name); setOpen(false); setQ(""); }} style={styles.row}>
              <MapPin size={16} color={colors.muted} />
              <Text style={styles.rowText}>{item.name}</Text>
            </Pressable>
          )}
        />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: font.base, color: colors.onSurface, marginBottom: 6, fontWeight: "500" },
  box: { minHeight: 50, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, flexDirection: "row", alignItems: "center", gap: spacing.sm, backgroundColor: colors.surface },
  value: { fontSize: font.lg, color: colors.onSurface },
  search: { flexDirection: "row", alignItems: "center", gap: spacing.sm, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, marginBottom: spacing.sm, backgroundColor: colors.surfaceTertiary },
  searchInput: { flex: 1, height: 46, fontSize: font.lg, color: colors.onSurface },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md + 2, borderBottomWidth: 1, borderBottomColor: colors.divider },
  rowText: { fontSize: font.lg, color: colors.onSurface },
});
