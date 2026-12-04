import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as Location from "expo-location";
import { useLocalSearchParams } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { BadgeCheck, Check, Phone, Siren } from "lucide-react-native";
import React, { useState } from "react";
import { Linking, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { api, authUrl, inr, timeAgo } from "@/src/api";
import { useAuth } from "@/src/auth";
import { fmtDate } from "@/src/components/LoadCard";
import { RouteMap } from "@/src/components/RouteMap";
import { startPayment } from "@/src/payments";
import { colors, font, radius, spacing } from "@/src/theme";
import { useToast } from "@/src/toast";
import { Badge, Button, Card, Chips, Empty, ErrorState, Field, Loading, Row, ScreenHeader, SectionTitle, Sheet, statusTone } from "@/src/ui";

const STAGES = ["ASSIGNED", "REACHED_PICKUP", "LOADED", "IN_TRANSIT", "ARRIVED", "DELIVERED"];

export default function LoadDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  const { user, token } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["load", id], queryFn: () => api(`/loads/${id}`), refetchInterval: 10000 });
  const rzp = useQuery({ queryKey: ["rzp-config"], queryFn: () => api("/payments/razorpay/config"), enabled: user?.role === "SHIPPER" });
  const [busy, setBusy] = useState<string | null>(null);
  const [otp, setOtp] = useState("");
  const [assignOpen, setAssignOpen] = useState(false);
  const [sosOpen, setSosOpen] = useState(false);

  if (q.isLoading) return <View style={styles.root}><ScreenHeader back title="…" /><Loading /></View>;
  if (q.isError || !q.data) return <View style={styles.root}><ScreenHeader back title="Load" /><ErrorState message={(q.error as Error)?.message ?? "Error"} onRetry={q.refetch} /></View>;

  const L = q.data;
  const role = user?.role;
  const mine = role === "DRIVER" && L.assigned_driver_id === user?.id;
  const party = role === "SHIPPER" || mine;
  const activeTrip = ["ASSIGNED", "IN_TRANSIT"].includes(L.status);
  const stageIdx = L.trip_stage ? STAGES.indexOf(L.trip_stage) : -1;
  const due = Math.max(0, L.quoted_price - (L.amount_paid || 0));

  const run = async (key: string, fn: () => Promise<any>, success?: string) => {
    setBusy(key);
    try {
      await fn();
      if (success) toast(success);
      await q.refetch();
      qc.invalidateQueries({ queryKey: ["loads"] });
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(null);
    }
  };

  const pay = (purpose: "BOOKING_ADVANCE" | "FULL_FREIGHT") =>
    run("pay", async () => {
      const r = await startPayment(purpose, { loadId: L.id });
      toast(r === "PAID" ? t("wallet.paySuccess") : t("wallet.payPending"), r === "PAID" ? "success" : "info");
    });

  const sendSos = () =>
    run("sos", async () => {
      let coords: any = {};
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        const ok = perm.granted || (perm.canAskAgain && (await Location.requestForegroundPermissionsAsync()).granted);
        if (ok) {
          const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
          coords = { lat: p.coords.latitude, lng: p.coords.longitude };
        }
      } catch {
        /* backend falls back to the lorry's GPS */
      }
      await api(`/loads/${L.id}/sos`, { body: coords });
      setSosOpen(false);
    }, t("loads.sosSent"));

  const truck = L.vehicle?.current_lat != null ? { lat: L.vehicle.current_lat, lng: L.vehicle.current_lng } : null;
  const nextStage = mine && stageIdx >= 0 && stageIdx < 4 ? STAGES[stageIdx + 1] : null;

  return (
    <View style={styles.root} testID="load-detail-screen">
      <ScreenHeader back title={`#${L.ref}`} subtitle={`${L.pickup_city} → ${L.drop_city}`} right={<Badge label={t(`status.${L.status}`)} tone={statusTone(L.status)} testID="load-status-badge" />} />
      <KeyboardAwareScrollView
        bottomOffset={24}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + (party && activeTrip ? 110 : spacing.xl) }}
        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { q.refetch(); }} tintColor={colors.brandPrimary} />}
      >
        <RouteMap pickup={{ lat: L.pickup_lat, lng: L.pickup_lng }} drop={{ lat: L.drop_lat, lng: L.drop_lng }} truck={activeTrip ? truck : null} note={t("loads.mapNote")} />

        <Card style={{ marginTop: spacing.md }}>
          <View style={styles.stop}><View style={[styles.dot, { backgroundColor: colors.success }]} /><View style={{ flex: 1 }}><Text style={styles.stopLabel}>{t("loads.pickup")}</Text><Text style={styles.stopText}>{L.pickup_address}, {L.pickup_city}</Text></View></View>
          <View style={styles.vline} />
          <View style={styles.stop}><View style={[styles.dot, { backgroundColor: colors.error }]} /><View style={{ flex: 1 }}><Text style={styles.stopLabel}>{t("loads.drop")}</Text><Text style={styles.stopText}>{L.drop_address}, {L.drop_city}</Text></View></View>
          <View style={styles.divider} />
          <Row label={t("loads.schedule")} value={fmtDate(L.scheduled_at)} />
          <Row label={t("loads.distance")} value={`${L.distance_km} km · ~${L.duration_hours} h`} />
          <Row label={t("loads.material")} value={`${L.material_type} · ${L.weight} T`} />
          <Row label={t("loads.vehicleType")} value={t(`vt.${L.vehicle_type_required}`)} />
          {L.notes ? <Row label={t("loads.notes")} value={L.notes} /> : null}
        </Card>

        <SectionTitle>{t("loads.fare")}</SectionTitle>
        <Card>
          <Row label={t("loads.fare")} value={inr(L.quoted_price)} strong testID="load-fare" />
          {role !== "DRIVER" && <Row label={t("loads.paid")} value={inr(L.amount_paid)} testID="load-paid" />}
          {role !== "DRIVER" && <Row label={t("loads.balance")} value={inr(due)} />}
          {L.status === "DELIVERED" && (role === "ADMIN" || mine) && (
            <>
              <Row label={t("loads.commission")} value={`− ${inr(L.commission_amount)}`} />
              <Row label={t("loads.payout")} value={inr(L.driver_payout)} testID="load-driver-payout" />
            </>
          )}
          {role === "SHIPPER" && L.status !== "CANCELLED" && due > 0 && rzp.data && !rzp.data.configured && (
            <Text style={[styles.partySub, { marginTop: spacing.sm }]} testID="load-payments-not-ready">{t("wallet.payNotReady")}</Text>
          )}
          {role === "SHIPPER" && L.status !== "CANCELLED" && due > 0 && rzp.data?.configured && (
            <View style={styles.btnRow}>
              {!L.amount_paid && <Button testID="load-pay-advance-button" size="md" variant="secondary" style={{ flex: 1 }} title={t("loads.payAdvance", { amt: Math.round((L.quoted_price * L.advance_percent) / 100) })} loading={busy === "pay"} onPress={() => pay("BOOKING_ADVANCE")} />}
              <Button testID="load-pay-full-button" size="md" style={{ flex: 1 }} title={t("loads.payBalance", { amt: Math.round(due) })} loading={busy === "pay"} onPress={() => pay("FULL_FREIGHT")} />
            </View>
          )}
          {(role === "SHIPPER" || role === "ADMIN") && (
            <Button testID="load-invoice-button" size="md" variant="ghost" title={t("loads.invoice")} onPress={() => WebBrowser.openBrowserAsync(authUrl(`/loads/${L.id}/invoice`, token))} />
          )}
        </Card>

        {L.driver && (
          <>
            <SectionTitle>{t("loads.driver")}</SectionTitle>
            <Card testID="load-driver-card">
              <View style={styles.party}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.partyName}>{L.driver.name}</Text>
                  <Text style={styles.partySub}>{L.vehicle?.vehicle_number} · {L.vehicle?.gps_provider} GPS</Text>
                  {L.vehicle?.is_compliance_verified && (
                    <View style={styles.verified}><BadgeCheck color={colors.success} size={16} /><Text style={styles.verifiedText}>{t("loads.permitVerified")}</Text></View>
                  )}
                </View>
                <Pressable testID="load-call-driver" onPress={() => Linking.openURL(`tel:${L.driver.phone}`)} style={styles.call}><Phone color={colors.onBrandPrimary} size={20} /></Pressable>
              </View>
              {activeTrip && (
                <View style={styles.track} testID="load-live-tracking">
                  <Text style={styles.stopLabel}>{t("loads.tracking")}</Text>
                  <Text style={styles.stopText}>{truck ? `${truck.lat.toFixed(5)}, ${truck.lng.toFixed(5)} · ${t("loads.lastUpdate", { time: timeAgo(L.vehicle?.location_updated_at) })}` : t("loads.noLocation")}</Text>
                  {truck && <Button testID="load-open-maps" size="md" variant="outline" title={t("common.openMaps")} onPress={() => Linking.openURL(`https://maps.google.com/?q=${truck.lat},${truck.lng}`)} style={{ marginTop: spacing.sm }} />}
                </View>
              )}
            </Card>
          </>
        )}
        {L.shipper?.phone && role !== "SHIPPER" && (
          <>
            <SectionTitle>{t("loads.shipper")}</SectionTitle>
            <Card><View style={styles.party}><View style={{ flex: 1 }}><Text style={styles.partyName}>{L.shipper.name}</Text><Text style={styles.partySub}>{L.shipper.phone}</Text></View>
              <Pressable testID="load-call-shipper" onPress={() => Linking.openURL(`tel:${L.shipper.phone}`)} style={styles.call}><Phone color={colors.onBrandPrimary} size={20} /></Pressable></View></Card>
          </>
        )}

        {stageIdx >= 0 && (
          <>
            <SectionTitle>{t("loads.tripProgress")}</SectionTitle>
            <Card testID="load-trip-stepper">
              {STAGES.map((st, i) => {
                const done = i <= stageIdx;
                return (
                  <View key={st} style={styles.step}>
                    <View style={[styles.stepDot, done && { backgroundColor: colors.brandPrimary, borderColor: colors.brandPrimary }]}>{done && <Check color={colors.onBrandPrimary} size={14} />}</View>
                    <Text style={[styles.stepText, done && { color: colors.onSurface, fontWeight: "600" }]}>{t(`stage.${st}`)}</Text>
                  </View>
                );
              })}
            </Card>
          </>
        )}

        {role === "SHIPPER" && L.trip_stage === "ARRIVED" && L.delivery_otp && (
          <View style={styles.otpBox} testID="load-delivery-otp">
            <Text style={styles.stopLabel}>{t("loads.deliveryOtp")}</Text>
            <Text style={styles.otpValue}>{L.delivery_otp}</Text>
            <Text style={styles.partySub}>{t("loads.otpShare")}</Text>
          </View>
        )}

        <View style={{ marginTop: spacing.xl, gap: spacing.md }}>
          {role === "ADMIN" && (["PENDING_ADMIN", "LIVE_MARKETPLACE"].includes(L.status) || (L.status === "ASSIGNED" && L.trip_stage === "ASSIGNED")) && (
            <Button testID="load-assign-button" title={L.status === "ASSIGNED" ? t("admin.reassign") : t("admin.assign")} onPress={() => setAssignOpen(true)} />
          )}
          {role === "DRIVER" && L.status === "LIVE_MARKETPLACE" && L.is_automated_marketplace && (
            <Button testID="load-book-now-button" title={`${t("loads.bookNow")} · ${inr(L.quoted_price)}`} loading={busy === "book"} onPress={() => run("book", () => api(`/loads/${L.id}/book`, { body: {} }), t("loads.booked"))} />
          )}
          {role === "DRIVER" && ["PENDING_ADMIN", "LIVE_MARKETPLACE"].includes(L.status) && !L.is_automated_marketplace && (
            <Card><Text style={styles.partySub} testID="load-readonly-note">{t("loads.readOnly")}</Text></Card>
          )}
          {nextStage && (
            <Button testID="load-next-stage-button" title={t("loads.markStep", { step: t(`stage.${nextStage}`) })} loading={busy === "stage"} onPress={() => run("stage", () => api(`/loads/${L.id}/stage`, { body: { stage: nextStage } }))} />
          )}
          {mine && L.trip_stage === "ARRIVED" && (
            <Card>
              <Field testID="load-delivery-otp-input" label={t("loads.enterOtp")} value={otp} onChangeText={setOtp} keyboardType="number-pad" maxLength={4} style={{ fontSize: font.xxl, letterSpacing: 8, textAlign: "center" }} />
              <Button testID="load-confirm-delivery-button" variant="success" title={t("loads.confirmDelivery")} disabled={otp.length < 4} loading={busy === "deliver"} onPress={() => run("deliver", () => api(`/loads/${L.id}/deliver`, { body: { otp } }), t("loads.delivered"))} />
            </Card>
          )}
          {(role === "ADMIN" || role === "SHIPPER") && (["PENDING_ADMIN", "LIVE_MARKETPLACE"].includes(L.status) || (L.status === "ASSIGNED" && ["ASSIGNED", "REACHED_PICKUP"].includes(L.trip_stage))) && (
            <Button testID="load-cancel-button" variant="outline" title={t("loads.cancel")} loading={busy === "cancel"} onPress={() => run("cancel", () => api(`/loads/${L.id}/cancel`, { body: {} }), t("loads.cancelled"))} />
          )}
        </View>
      </KeyboardAwareScrollView>

      {party && activeTrip && (
        <Pressable testID="load-sos-button" onPress={() => setSosOpen(true)} style={({ pressed }) => [styles.sos, { bottom: insets.bottom + spacing.lg }, pressed && { transform: [{ scale: 0.95 }] }]}>
          <Siren color={colors.onError} size={26} />
          <Text style={styles.sosText}>{t("loads.sos")}</Text>
        </Pressable>
      )}

      <Sheet visible={sosOpen} onClose={() => setSosOpen(false)} title={t("loads.sosTitle")} testID="sos-sheet">
        <Text style={[styles.partySub, { marginBottom: spacing.lg, fontSize: font.base }]}>{t("loads.sosBody")}</Text>
        <Button testID="sos-confirm-button" variant="danger" title={t("loads.sosSend")} loading={busy === "sos"} onPress={sendSos} />
        <Button testID="sos-cancel-button" variant="ghost" title={t("common.cancel")} onPress={() => setSosOpen(false)} style={{ marginTop: spacing.sm }} />
      </Sheet>

      {role === "ADMIN" && <AssignSheet load={L} open={assignOpen} onClose={() => setAssignOpen(false)} onDone={() => { setAssignOpen(false); q.refetch(); qc.invalidateQueries({ queryKey: ["loads"] }); }} />}
    </View>
  );
}

function AssignSheet({ load, open, onClose, onDone }: { load: any; open: boolean; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [all, setAll] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [price, setPrice] = useState(String(Math.round(load.quoted_price)));
  const [busy, setBusy] = useState(false);
  const q = useQuery({
    queryKey: ["eligible", all ? "all" : load.vehicle_type_required],
    queryFn: () => api<any[]>(`/admin/eligible-drivers${all ? "" : `?vehicle_type=${load.vehicle_type_required}`}`),
    enabled: open,
  });
  const chosen = (q.data ?? []).find((d) => d.vehicle_id === pick);

  const assign = async () => {
    if (!chosen) return;
    setBusy(true);
    try {
      await api(`/admin/loads/${load.id}/assign`, { body: { driver_id: chosen.driver_id, vehicle_id: chosen.vehicle_id, quoted_price: Number(price) || undefined } });
      toast(t("admin.assigned"));
      onDone();
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={open} onClose={onClose} title={t("admin.assignTitle")} testID="assign-sheet">
      <Chips testID="assign-filter" options={[{ value: "match", label: t(`vt.${load.vehicle_type_required}`) }, { value: "all", label: t("admin.allTypes") }]} value={all ? "all" : "match"} onChange={(v) => setAll(v === "all")} />
      <View style={{ maxHeight: 280, marginVertical: spacing.md }}>
        {q.isLoading ? <Loading /> : (q.data ?? []).length === 0 ? <Empty title={t("admin.noDrivers")} /> : (
          <KeyboardAwareScrollView>
            {(q.data ?? []).map((d) => (
              <Pressable key={d.vehicle_id} testID={`assign-driver-${d.vehicle_id}`} onPress={() => setPick(d.vehicle_id)} style={[styles.driverRow, pick === d.vehicle_id && styles.driverOn]}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.partyName}>{d.name} · {d.vehicle_number}</Text>
                  <Text style={styles.partySub}>{t(`vt.${d.vehicle_type}`)} · {d.phone}</Text>
                </View>
                <Badge label={d.is_available ? "Online" : "Offline"} tone={d.is_available ? "success" : "neutral"} />
              </Pressable>
            ))}
          </KeyboardAwareScrollView>
        )}
      </View>
      <Field testID="assign-price-input" label={t("admin.price")} value={price} onChangeText={setPrice} keyboardType="number-pad" />
      <Button testID="assign-confirm-button" title={t("admin.assignConfirm")} onPress={assign} loading={busy} disabled={!chosen} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  stop: { flexDirection: "row", gap: spacing.md, alignItems: "flex-start" },
  dot: { width: 12, height: 12, borderRadius: 6, marginTop: 4 },
  vline: { width: 2, height: 18, backgroundColor: colors.border, marginLeft: 5, marginVertical: 2 },
  stopLabel: { fontSize: font.sm, color: colors.muted, fontWeight: "500" },
  stopText: { fontSize: font.base, color: colors.onSurface, marginTop: 2 },
  divider: { height: 1, backgroundColor: colors.divider, marginVertical: spacing.md },
  btnRow: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.md },
  party: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  partyName: { fontSize: font.lg, fontWeight: "600", color: colors.onSurface },
  partySub: { fontSize: font.sm, color: colors.muted, marginTop: 2 },
  verified: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 6 },
  verifiedText: { fontSize: font.sm, color: colors.success, fontWeight: "600" },
  call: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.brandPrimary, alignItems: "center", justifyContent: "center" },
  track: { marginTop: spacing.md, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.divider },
  step: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: 6 },
  stepDot: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.borderStrong, alignItems: "center", justifyContent: "center" },
  stepText: { fontSize: font.base, color: colors.muted },
  otpBox: { marginTop: spacing.lg, backgroundColor: colors.brandTertiary, borderRadius: radius.md, padding: spacing.lg, alignItems: "center" },
  otpValue: { fontSize: 40, fontWeight: "800", letterSpacing: 10, color: colors.onSurface, marginVertical: spacing.xs },
  sos: { position: "absolute", right: spacing.lg, width: 76, height: 76, borderRadius: 38, backgroundColor: colors.error, alignItems: "center", justifyContent: "center", shadowColor: colors.error, shadowOpacity: 0.4, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 8 },
  sosText: { color: colors.onError, fontSize: font.sm, fontWeight: "800" },
  driverRow: { flexDirection: "row", alignItems: "center", gap: spacing.md, padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, marginBottom: spacing.sm },
  driverOn: { borderColor: colors.brandPrimary, backgroundColor: colors.brandTertiary },
});
