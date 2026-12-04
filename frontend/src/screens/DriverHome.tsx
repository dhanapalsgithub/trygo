import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Location from "expo-location";
import { useRouter } from "expo-router";
import { MapPin, Power, ShieldAlert } from "lucide-react-native";
import React, { useCallback, useEffect, useState } from "react";
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { api, inr } from "@/src/api";
import { Load, LoadCard } from "@/src/components/LoadCard";
import { usesNativeTabs } from "@/src/navigation";
import { HomeHeader, Updates } from "@/src/screens/ShipperHome";
import { colors, font, radius, spacing } from "@/src/theme";
import { useToast } from "@/src/toast";
import { Badge, Button, Card, SectionTitle } from "@/src/ui";

async function currentCoords(): Promise<{ lat: number; lng: number } | null> {
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (!perm.granted) return null;
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    return { lat: pos.coords.latitude, lng: pos.coords.longitude };
  } catch {
    return null;
  }
}

export function DriverHome() {
  const { t } = useTranslation();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const [busy, setBusy] = useState(false);
  const [locDenied, setLocDenied] = useState<null | "ask" | "settings">(null);

  const comp = useQuery({ queryKey: ["compliance"], queryFn: () => api("/compliance/me") });
  const settings = useQuery({ queryKey: ["settings-public"], queryFn: () => api("/settings/public") });
  const active = useQuery({ queryKey: ["loads", "active"], queryFn: () => api<Load[]>("/loads?scope=active"), refetchInterval: 15000 });
  const wallet = useQuery({ queryKey: ["wallet"], queryFn: () => api("/wallet") });

  const vehicle = comp.data?.vehicles?.find((v: any) => !v.blockers?.length) ?? comp.data?.vehicles?.[0];
  const online = !!vehicle?.is_available;
  const canOperate = !!comp.data?.can_operate;

  // Share live GPS every 60s while online and this screen is open
  useEffect(() => {
    if (!online || !vehicle) return;
    const push = async () => {
      const c = await currentCoords();
      if (c) api(`/vehicles/${vehicle.id}/location`, { body: c }).catch(() => {});
    };
    push();
    const id = setInterval(push, 60000);
    return () => clearInterval(id);
  }, [online, vehicle]);

  const toggle = useCallback(async () => {
    if (!vehicle) return;
    setBusy(true);
    try {
      let coords: { lat: number; lng: number } | null = null;
      if (!online) {
        const perm = await Location.getForegroundPermissionsAsync();
        if (!perm.granted) {
          const req = perm.canAskAgain ? await Location.requestForegroundPermissionsAsync() : perm;
          if (!req.granted) setLocDenied(req.canAskAgain ? "ask" : "settings");
          else setLocDenied(null);
        }
        coords = await currentCoords();
      }
      await api(`/vehicles/${vehicle.id}/availability`, { method: "PATCH", body: { is_available: !online, ...(coords ?? {}) } });
      await qc.invalidateQueries({ queryKey: ["compliance"] });
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  }, [vehicle, online, qc, toast]);

  const refresh = () => {
    comp.refetch(); active.refetch(); settings.refetch(); wallet.refetch();
  };

  return (
    <View style={styles.root} testID="driver-home">
      <HomeHeader />
      <ScrollView
        contentContainerStyle={{ padding: spacing.lg, paddingBottom: bottomChrome + spacing.xl }}
        refreshControl={<RefreshControl refreshing={comp.isRefetching} onRefresh={refresh} tintColor={colors.brandPrimary} />}
      >
        {!canOperate && comp.data && (
          <Card style={styles.warn} testID="driver-compliance-warning">
            <View style={styles.row}>
              <ShieldAlert color={colors.error} size={22} />
              <Text style={styles.warnTitle}>{t("home.complianceNeeded")}</Text>
            </View>
            <Text style={styles.warnSub}>{t("docs.blocked")}</Text>
            <Button testID="driver-complete-docs-button" title={t("home.completeDocs")} onPress={() => router.push("/compliance")} style={{ marginTop: spacing.md }} />
          </Card>
        )}

        <Pressable
          testID="driver-online-toggle"
          disabled={!canOperate || busy}
          onPress={toggle}
          style={({ pressed }) => [styles.toggle, { backgroundColor: online ? colors.success : colors.brandPrimary }, !canOperate && { opacity: 0.45 }, pressed && { transform: [{ scale: 0.98 }] }]}
        >
          <View style={styles.powerCircle}><Power color={online ? colors.success : colors.brandPrimary} size={34} /></View>
          <View style={{ flex: 1 }}>
            <Text style={styles.toggleTitle} testID="driver-online-status">{online ? t("home.online") : t("home.offline")}</Text>
            <Text style={styles.toggleSub}>{online ? t("home.onlineSub") : t("home.offlineSub")}</Text>
            <Text style={styles.toggleCta}>{busy ? "…" : online ? t("home.goOffline") : t("home.goOnline")}</Text>
          </View>
        </Pressable>
        {locDenied && (
          <Card style={{ marginTop: spacing.md }} testID="driver-location-denied">
            <View style={styles.row}><MapPin size={18} color={colors.warningText} /><Text style={[styles.warnSub, { flex: 1, marginTop: 0 }]}>{t("home.locationDenied")}</Text></View>
            {locDenied === "settings" && <Button testID="driver-location-settings-button" size="md" variant="outline" title={t("common.openSettings")} onPress={() => Linking.openSettings()} style={{ marginTop: spacing.md }} />}
          </Card>
        )}

        <View style={styles.modeBox} testID="driver-mode-banner">
          <Badge label={settings.data?.is_automated_marketplace ? "AUTO" : "MANUAL"} tone={settings.data?.is_automated_marketplace ? "success" : "warning"} />
          <Text style={styles.modeText}>{settings.data?.is_automated_marketplace ? t("home.autoMode") : t("home.manualMode")}</Text>
        </View>

        {vehicle && (
          <Card style={{ marginTop: spacing.md }}>
            <View style={[styles.row, { justifyContent: "space-between" }]}>
              <View>
                <Text style={styles.vno} testID="driver-vehicle-number">{vehicle.vehicle_number}</Text>
                <Text style={styles.vtype}>{t(`vt.${vehicle.vehicle_type}`)}</Text>
              </View>
              <Badge label={t(`vstatus.${vehicle.verification_status}`)} tone={vehicle.is_compliance_verified ? "success" : vehicle.verification_status === "REJECTED" ? "error" : "warning"} />
            </View>
          </Card>
        )}

        <SectionTitle>{t("home.activeTrip")}</SectionTitle>
        {(active.data ?? []).length ? (active.data ?? []).map((l, i) => <LoadCard key={l.id} load={l} index={i} />) : (
          <Button testID="driver-view-loads-button" variant="outline" title={t("home.viewLoads")} onPress={() => router.push("/(tabs)/loads")} />
        )}

        <SectionTitle>{t("home.earnings")}</SectionTitle>
        <Pressable testID="driver-wallet-card" onPress={() => router.push("/(tabs)/wallet")} style={styles.walletCard}>
          <Text style={styles.walletAmt}>{inr(wallet.data?.balance)}</Text>
        </Pressable>
        <Updates />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  warn: { borderColor: colors.error, backgroundColor: colors.errorTint, marginBottom: spacing.lg },
  warnTitle: { fontSize: font.lg, fontWeight: "600", color: colors.onSurface, flex: 1 },
  warnSub: { fontSize: font.base, color: colors.onSurfaceTertiary, marginTop: spacing.xs },
  toggle: { borderRadius: radius.lg, padding: spacing.xl, flexDirection: "row", alignItems: "center", gap: spacing.lg, minHeight: 130 },
  powerCircle: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  toggleTitle: { fontSize: font.xxl, fontWeight: "700", color: colors.onBrandPrimary },
  toggleSub: { fontSize: font.base, color: colors.onBrandPrimary, opacity: 0.92, marginTop: 2 },
  toggleCta: { fontSize: font.base, color: colors.onBrandPrimary, fontWeight: "600", marginTop: spacing.sm, textDecorationLine: "underline" },
  modeBox: { flexDirection: "row", alignItems: "center", gap: spacing.sm, marginTop: spacing.lg, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border },
  modeText: { fontSize: font.base, color: colors.onSurface, flex: 1 },
  vno: { fontSize: font.xl, fontWeight: "700", color: colors.onSurface, letterSpacing: 1 },
  vtype: { fontSize: font.sm, color: colors.muted },
  walletCard: { backgroundColor: colors.brandTertiary, borderRadius: radius.md, padding: spacing.lg },
  walletAmt: { fontSize: font.xxl, fontWeight: "700", color: colors.onSurface },
});
