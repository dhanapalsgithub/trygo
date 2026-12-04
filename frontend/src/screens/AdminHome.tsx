import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { ChevronRight, MessageSquare, Settings, Siren } from "lucide-react-native";
import React from "react";
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { api, inr, timeAgo } from "@/src/api";
import { usesNativeTabs } from "@/src/navigation";
import { HomeHeader } from "@/src/screens/ShipperHome";
import { colors, font, radius, spacing } from "@/src/theme";
import { useToast } from "@/src/toast";
import { Badge, Button, Card, SectionTitle } from "@/src/ui";

export function AdminHome() {
  const { t } = useTranslation();
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const stats = useQuery({ queryKey: ["admin-stats"], queryFn: () => api("/admin/stats"), refetchInterval: 15000 });
  const sos = useQuery({ queryKey: ["admin-sos"], queryFn: () => api<any[]>("/admin/sos"), refetchInterval: 10000 });
  const settings = useQuery({ queryKey: ["admin-settings"], queryFn: () => api("/admin/settings") });
  const s = stats.data ?? {};
  const auto = settings.data?.is_automated_marketplace;

  const resolve = async (id: string) => {
    try {
      await api(`/admin/sos/${id}/resolve`, { body: {} });
      sos.refetch(); stats.refetch();
    } catch (e: any) {
      toast(e.message, "error");
    }
  };

  const tiles = [
    { k: "pending_dispatch", label: t("admin.pendingDispatch"), to: "/(tabs)/loads", tone: colors.brandPrimary },
    { k: "active_trips", label: t("admin.activeTrips"), to: "/(tabs)/loads", tone: colors.info },
    { k: "pending_verifications", label: t("admin.verifications"), to: "/(tabs)/verify", tone: colors.warningText },
    { k: "active_sos", label: t("admin.sos"), to: null, tone: colors.error },
    { k: "live_marketplace", label: t("admin.live"), to: "/(tabs)/loads", tone: colors.onSurface },
    { k: "drivers_online", label: t("admin.driversOnline"), to: null, tone: colors.success },
  ];

  return (
    <View style={styles.root} testID="admin-home">
      <HomeHeader subtitle={t("admin.dashboard")} />
      <ScrollView
        contentContainerStyle={{ padding: spacing.lg, paddingBottom: bottomChrome + spacing.xl }}
        refreshControl={<RefreshControl refreshing={stats.isRefetching} onRefresh={() => { stats.refetch(); sos.refetch(); settings.refetch(); }} tintColor={colors.brandPrimary} />}
      >
        <Pressable testID="admin-mode-card" onPress={() => router.push("/admin-settings")} style={[styles.mode, { backgroundColor: auto ? colors.successTint : colors.brandTertiary }]}>
          <View style={{ flex: 1 }}>
            <Text style={styles.modeLabel}>Platform mode</Text>
            <Text style={styles.modeValue} testID="admin-mode-value">{auto ? t("admin.modeAuto") : t("admin.modeManual")}</Text>
          </View>
          <ChevronRight color={colors.onSurface} />
        </Pressable>

        <View style={styles.grid}>
          {tiles.map((x) => (
            <Pressable key={x.k} testID={`admin-stat-${x.k}`} disabled={!x.to} onPress={() => x.to && router.push(x.to as any)} style={styles.tile}>
              <Text style={[styles.tileNum, { color: x.tone }]}>{s[x.k] ?? "–"}</Text>
              <Text style={styles.tileLabel} numberOfLines={2}>{x.label}</Text>
            </Pressable>
          ))}
        </View>
        <Card style={{ flexDirection: "row", marginTop: spacing.md }}>
          <View style={{ flex: 1 }}><Text style={styles.tileLabel}>{t("admin.gmv")}</Text><Text style={styles.money} testID="admin-gmv">{inr(s.gmv)}</Text></View>
          <View style={{ flex: 1 }}><Text style={styles.tileLabel}>{t("admin.commission")}</Text><Text style={[styles.money, { color: colors.brandPrimary }]} testID="admin-commission">{inr(s.commission_earned)}</Text></View>
        </Card>

        <SectionTitle>{t("admin.sos")}</SectionTitle>
        {(sos.data ?? []).length === 0 ? (
          <Card><Text style={styles.muted}>{t("admin.noSos")}</Text></Card>
        ) : (sos.data ?? []).map((a) => (
          <Card key={a.id} style={styles.sos} testID={`admin-sos-${a.id}`}>
            <View style={styles.row}>
              <Siren color={colors.error} size={22} />
              <Text style={styles.sosTitle}>{a.role} · {a.user_name}</Text>
              <Badge label={timeAgo(a.created_at)} tone="error" />
            </View>
            <Text style={styles.sosBody}>Trip #{a.load_ref} · {a.user_phone}</Text>
            <Text style={styles.sosBody}>{a.lat != null ? `${a.lat.toFixed(5)}, ${a.lng.toFixed(5)}` : "Location unavailable"}</Text>
            <View style={[styles.row, { marginTop: spacing.md }]}>
              {a.lat != null && <Button size="md" variant="outline" title={t("common.openMaps")} onPress={() => Linking.openURL(`https://maps.google.com/?q=${a.lat},${a.lng}`)} style={{ flex: 1 }} testID={`admin-sos-map-${a.id}`} />}
              <Button size="md" variant="outline" title={t("common.call")} onPress={() => Linking.openURL(`tel:${a.user_phone}`)} style={{ flex: 1 }} testID={`admin-sos-call-${a.id}`} />
              <Button size="md" variant="danger" title={t("admin.resolve")} onPress={() => resolve(a.id)} style={{ flex: 1 }} testID={`admin-sos-resolve-${a.id}`} />
            </View>
            <Button size="md" variant="ghost" title="Open trip" onPress={() => router.push(`/load/${a.load_id}`)} testID={`admin-sos-trip-${a.id}`} />
          </Card>
        ))}

        <SectionTitle>Console</SectionTitle>
        <Card style={{ paddingVertical: 0 }}>
          <LinkRow testID="admin-link-settings" icon={<Settings color={colors.onSurface} size={20} />} label={t("admin.settings")} onPress={() => router.push("/admin-settings")} />
          <LinkRow testID="admin-link-sms" icon={<MessageSquare color={colors.onSurface} size={20} />} label={t("admin.smsLogs")} onPress={() => router.push("/sms-logs")} last />
        </Card>
      </ScrollView>
    </View>
  );
}

export function LinkRow({ icon, label, onPress, testID, last }: { icon: React.ReactNode; label: string; onPress: () => void; testID: string; last?: boolean }) {
  return (
    <Pressable testID={testID} onPress={onPress} style={[styles.link, !last && { borderBottomWidth: 1, borderBottomColor: colors.divider }]}>
      {icon}
      <Text style={styles.linkText}>{label}</Text>
      <ChevronRight color={colors.muted} size={20} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  mode: { flexDirection: "row", alignItems: "center", borderRadius: radius.lg, padding: spacing.lg },
  modeLabel: { fontSize: font.sm, color: colors.muted },
  modeValue: { fontSize: font.xl, fontWeight: "700", color: colors.onSurface, marginTop: 2 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md, marginTop: spacing.lg },
  tile: { width: "31%", flexGrow: 1, backgroundColor: colors.surfaceSecondary, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md, minHeight: 88 },
  tileNum: { fontSize: font.xxl, fontWeight: "700" },
  tileLabel: { fontSize: font.sm, color: colors.muted, marginTop: 4 },
  money: { fontSize: font.xl, fontWeight: "700", color: colors.onSurface, marginTop: 4 },
  muted: { fontSize: font.base, color: colors.muted },
  sos: { borderColor: colors.error, backgroundColor: colors.errorTint, marginBottom: spacing.md },
  sosTitle: { fontSize: font.lg, fontWeight: "600", color: colors.onSurface, flex: 1 },
  sosBody: { fontSize: font.base, color: colors.onSurface, marginTop: 4 },
  link: { flexDirection: "row", alignItems: "center", gap: spacing.md, minHeight: 56 },
  linkText: { flex: 1, fontSize: font.lg, color: colors.onSurface },
});
