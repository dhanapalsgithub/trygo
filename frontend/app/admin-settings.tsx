import { useQuery, useQueryClient } from "@tanstack/react-query";
import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { api } from "@/src/api";
import { colors, font, radius, spacing } from "@/src/theme";
import { useToast } from "@/src/toast";
import { Badge, Button, Card, Field, Loading, ScreenHeader, SectionTitle, Sheet } from "@/src/ui";

function FareRuleCard({ rule, onSaved }: { rule: any; onSaved: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const keys = ["base_fare", "per_km_rate", "min_fare_cap", "max_fare_cap", "waiting_charge_per_hour"] as const;
  const labels = { base_fare: t("admin.baseFare"), per_km_rate: t("admin.perKm"), min_fare_cap: t("admin.minFare"), max_fare_cap: t("admin.maxFare"), waiting_charge_per_hour: t("admin.waiting") };
  const [vals, setVals] = useState<Record<string, string>>(Object.fromEntries(keys.map((k) => [k, String(rule[k] ?? 0)])));
  const [busy, setBusy] = useState(false);
  const dirty = keys.some((k) => Number(vals[k]) !== Number(rule[k] ?? 0));

  const save = async () => {
    setBusy(true);
    try {
      await api(`/admin/fare-rules/${rule.vehicle_type}`, { method: "PUT", body: Object.fromEntries(keys.map((k) => [k, Number(vals[k])])) });
      toast(t("admin.saved"));
      onSaved();
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={{ marginBottom: spacing.md }} testID={`fare-rule-${rule.vehicle_type}`}>
      <Text style={styles.ruleTitle}>{t(`vt.${rule.vehicle_type}`)}</Text>
      <View style={styles.grid}>
        {keys.map((k) => (
          <View key={k} style={styles.cell}>
            <Field testID={`fare-${rule.vehicle_type}-${k}`} label={`${labels[k]} ₹`} value={vals[k]} onChangeText={(v) => setVals((x) => ({ ...x, [k]: v }))} keyboardType="decimal-pad" />
          </View>
        ))}
      </View>
      {dirty && <Button testID={`fare-${rule.vehicle_type}-save`} size="md" title={t("common.save")} onPress={save} loading={busy} />}
    </Card>
  );
}

export default function AdminSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["admin-settings"], queryFn: () => api("/admin/settings") });
  const rules = useQuery({ queryKey: ["fare-rules"], queryFn: () => api<any[]>("/fare-rules") });
  const [commission, setCommission] = useState("");
  const [advance, setAdvance] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmMode, setConfirmMode] = useState<boolean | null>(null);

  useEffect(() => {
    if (q.data) {
      setCommission(String(q.data.default_commission_percent));
      setAdvance(String(q.data.advance_percent));
      setPhone(q.data.admin_alert_phone ?? "");
    }
  }, [q.data]);

  const update = async (key: string, body: any) => {
    setBusy(key);
    try {
      const r = await api("/admin/settings", { method: "PUT", body });
      qc.setQueryData(["admin-settings"], r);
      qc.invalidateQueries({ queryKey: ["settings-public"] });
      qc.invalidateQueries({ queryKey: ["admin-stats"] });
      toast(t("admin.saved"));
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(null);
    }
  };

  const expiry = async () => {
    setBusy("exp");
    try {
      const r = await api("/admin/expiry-check", { body: {} });
      toast(String(t("admin.expiryDone", r)), "info");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(null);
    }
  };

  if (!q.data) return <View style={styles.root}><ScreenHeader back title={t("admin.settings")} /><Loading /></View>;
  const s = q.data;
  const ig = s.integrations;

  return (
    <View style={styles.root} testID="admin-settings-screen">
      <ScreenHeader back title={t("admin.settings")} />
      <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xl }}>
        <View style={[styles.mode, { borderColor: s.is_automated_marketplace ? colors.success : colors.brandPrimary }]}>
          <View style={{ flex: 1 }}>
            <Text style={styles.modeTitle}>{t("admin.marketplaceToggle")}</Text>
            <Text style={styles.modeSub}>{t("admin.marketplaceSub")}</Text>
            <View style={{ marginTop: spacing.sm }}><Badge testID="settings-mode-badge" label={s.is_automated_marketplace ? t("admin.modeAuto") : t("admin.modeManual")} tone={s.is_automated_marketplace ? "success" : "brand"} /></View>
          </View>
          <Pressable testID="settings-marketplace-switch" accessibilityRole="switch" disabled={busy === "mode"} onPress={() => setConfirmMode(!s.is_automated_marketplace)} style={styles.switchHit}>
            <View pointerEvents="none">
              <Switch
                value={s.is_automated_marketplace}
                trackColor={{ true: colors.success, false: colors.borderStrong }}
                thumbColor={colors.surface}
                style={{ transform: [{ scale: 1.2 }] }}
              />
            </View>
          </Pressable>
        </View>
        <Sheet visible={confirmMode !== null} onClose={() => setConfirmMode(null)} title={confirmMode ? t("admin.modeAuto") : t("admin.modeManual")} testID="mode-confirm-sheet">
          <Text style={[styles.modeSub, { fontSize: font.base, marginBottom: spacing.lg }]}>{confirmMode ? t("admin.marketplaceSub") : t("home.manualMode")}</Text>
          <Button testID="mode-confirm-button" title={t("common.confirm")} loading={busy === "mode"} onPress={async () => { await update("mode", { is_automated_marketplace: confirmMode }); setConfirmMode(null); }} />
          <Button testID="mode-cancel-button" variant="ghost" title={t("common.cancel")} onPress={() => setConfirmMode(null)} style={{ marginTop: spacing.sm }} />
        </Sheet>

        <SectionTitle>Commission & dispatch</SectionTitle>
        <Card>
          <View style={styles.grid}>
            <View style={styles.cell}><Field testID="settings-commission-input" label={t("admin.commissionPct")} value={commission} onChangeText={setCommission} keyboardType="decimal-pad" /></View>
            <View style={styles.cell}><Field testID="settings-advance-input" label={t("admin.advancePct")} value={advance} onChangeText={setAdvance} keyboardType="decimal-pad" /></View>
          </View>
          <Field testID="settings-alert-phone-input" label={t("admin.alertPhone")} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
          <View style={styles.switchRow}>
            <Text style={styles.switchLabel}>{t("admin.smsActive")}</Text>
            <Switch testID="settings-sms-switch" value={s.sms_gateway_active} onValueChange={(v) => update("sms", { sms_gateway_active: v })} trackColor={{ true: colors.brandPrimary, false: colors.borderStrong }} thumbColor={colors.surface} />
          </View>
          <Button testID="settings-save-button" size="md" title={t("common.save")} loading={busy === "gen"} onPress={() => update("gen", { default_commission_percent: Number(commission), advance_percent: Number(advance), admin_alert_phone: phone || undefined })} />
        </Card>

        <SectionTitle>{t("admin.integrations")}</SectionTitle>
        <Card>
          {[
            [t("admin.payments"), ig.razorpay_configured, ig.razorpay_configured ? `Razorpay · ${ig.razorpay_mode}${ig.razorpay_webhook_configured ? " · webhook" : ""}` : "Razorpay"],
            [t("admin.sms"), ig.sms_configured, ig.sms_configured ? "Twilio" : "Logged in-app only"],
            [t("admin.maps"), ig.maps_configured, ig.maps_configured ? "Places · Directions" : "Basic city distances"],
          ].map(([label, ok, sub]: any) => (
            <View key={label} style={styles.intRow} testID={`integration-${label}`}>
              <View style={[styles.dot, { backgroundColor: ok ? colors.success : colors.borderStrong }]} />
              <View style={{ flex: 1 }}><Text style={styles.switchLabel}>{label}</Text><Text style={styles.modeSub}>{sub}</Text></View>
              <Badge label={ok ? t("admin.connected") : t("admin.notConnected")} tone={ok ? "success" : "neutral"} />
            </View>
          ))}
        </Card>

        <SectionTitle>{t("admin.fareRules")}</SectionTitle>
        {(rules.data ?? []).map((r) => <FareRuleCard key={`${r.vehicle_type}-${r.updated_at}`} rule={r} onSaved={() => rules.refetch()} />)}

        <Button testID="settings-expiry-check-button" variant="outline" title={t("admin.runExpiry")} loading={busy === "exp"} onPress={expiry} style={{ marginTop: spacing.md }} />
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  mode: { flexDirection: "row", alignItems: "center", gap: spacing.md, borderWidth: 2, borderRadius: radius.lg, padding: spacing.lg, backgroundColor: colors.surfaceSecondary },
  modeTitle: { fontSize: font.lg, fontWeight: "700", color: colors.onSurface },
  modeSub: { fontSize: font.sm, color: colors.muted, marginTop: 4 },
  grid: { flexDirection: "row", flexWrap: "wrap", columnGap: spacing.md },
  cell: { width: "47%", flexGrow: 1 },
  switchHit: { minWidth: 64, minHeight: 48, alignItems: "center", justifyContent: "center" },
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: spacing.lg },
  switchLabel: { fontSize: font.base, color: colors.onSurface, fontWeight: "500" },
  intRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.sm },
  dot: { width: 10, height: 10, borderRadius: 5 },
  ruleTitle: { fontSize: font.lg, fontWeight: "600", color: colors.onSurface, marginBottom: spacing.md },
});
