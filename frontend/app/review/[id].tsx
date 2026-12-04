import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useLocalSearchParams } from "expo-router";
import { Radio, X } from "lucide-react-native";
import React, { useState } from "react";
import { Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { api, authUrl } from "@/src/api";
import { useAuth } from "@/src/auth";
import { colors, font, radius, spacing } from "@/src/theme";
import { useToast } from "@/src/toast";
import { Badge, Button, Card, Chips, Field, Loading, Row, ScreenHeader, SectionTitle, Sheet, statusTone } from "@/src/ui";

const DOCS = [
  { type: "RC", url: "rc_doc_url", exp: null },
  { type: "PERMIT", url: "permit_doc_url", exp: "permit_expiry" },
  { type: "INSURANCE", url: "insurance_doc_url", exp: "insurance_expiry" },
  { type: "FC", url: "fc_doc_url", exp: "fc_expiry" },
];
const QUICK = ["FC scan unclear, please re-scan", "Insurance copy is blurry", "Permit expired", "RC details do not match vehicle number", "GPS device not responding"];

function expTone(d?: string | null) {
  if (!d) return "neutral" as const;
  const days = (new Date(d).getTime() - Date.now()) / 86400000;
  return days < 0 ? ("error" as const) : days < 15 ? ("warning" as const) : ("success" as const);
}

export default function Review() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t } = useTranslation();
  const { token } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["review", id], queryFn: () => api(`/admin/compliance/driver/${id}`) });
  const [zoom, setZoom] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [ping, setPing] = useState<Record<string, any>>({});
  const [reject, setReject] = useState<null | { kind: "driver" | "vehicle"; id: string }>(null);
  const [reason, setReason] = useState("");

  const run = async (key: string, fn: () => Promise<any>, msg?: string) => {
    setBusy(key);
    try {
      const r = await fn();
      if (msg) toast(msg);
      await q.refetch();
      qc.invalidateQueries({ queryKey: ["queue"] });
      return r;
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(null);
    }
  };

  if (q.isLoading || !q.data) return <View style={styles.root}><ScreenHeader back title={t("admin.queue")} /><Loading /></View>;
  const { user: d, vehicles } = q.data;

  const Doc = ({ label, url, exp, testID }: { label: string; url?: string | null; exp?: string | null; testID: string }) => (
    <Pressable testID={testID} disabled={!url || url === "seed"} onPress={() => setZoom(authUrl(url!, token))} style={styles.doc}>
      {url && url !== "seed" ? <Image source={{ uri: authUrl(url, token) }} style={styles.docImg} contentFit="cover" /> : (
        <View style={[styles.docImg, styles.docEmpty]}><Text style={styles.sub}>{url === "seed" ? "Demo record" : t("docs.missing")}</Text></View>
      )}
      <Text style={styles.docLabel} numberOfLines={1}>{label}</Text>
      {exp !== undefined && <Badge label={exp || "—"} tone={expTone(exp)} />}
    </Pressable>
  );

  const submitReject = async () => {
    if (!reject || !reason.trim()) return;
    const path = reject.kind === "driver" ? `/admin/compliance/driver/${reject.id}/decision` : `/admin/compliance/vehicles/${reject.id}/decision`;
    await run("reject", () => api(path, { body: { approve: false, reason: reason.trim() } }), t("admin.saved"));
    setReject(null);
    setReason("");
  };

  return (
    <View style={styles.root} testID="review-screen">
      <ScreenHeader back title={d.name} subtitle={d.phone} right={<Pressable testID="review-call-driver" onPress={() => Linking.openURL(`tel:${d.phone}`)}><Text style={styles.link}>{t("common.call")}</Text></Pressable>} />
      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xl }}>
        <SectionTitle right={<Badge label={t(`vstatus.${d.verification_status}`)} tone={statusTone(d.verification_status)} testID="review-license-status" />}>{t("admin.license")}</SectionTitle>
        <Card>
          <View style={styles.docs}><Doc testID="review-license-doc" label={d.license_number || "—"} url={d.license_doc_url} exp={d.license_expiry} /></View>
          {d.rejection_reason ? <Text style={styles.remark}>{d.rejection_reason}</Text> : null}
          <View style={styles.actions}>
            <Button testID="review-driver-reject" size="md" variant="outline" style={{ flex: 1 }} title={t("admin.reject")} onPress={() => setReject({ kind: "driver", id: d.id })} />
            <Button testID="review-driver-approve" size="md" variant="success" style={{ flex: 1 }} title={t("admin.approveDriver")} loading={busy === "drv"} onPress={() => run("drv", () => api(`/admin/compliance/driver/${d.id}/decision`, { body: { approve: true } }), t("admin.saved"))} />
          </View>
        </Card>

        <SectionTitle>{t("admin.vehicles")}</SectionTitle>
        {vehicles.length === 0 && <Card><Text style={styles.sub}>{t("admin.noVehicle")}</Text></Card>}
        {vehicles.map((v: any) => (
          <Card key={v.id} style={{ marginBottom: spacing.md }} testID={`review-vehicle-${v.id}`}>
            <View style={styles.head}>
              <View><Text style={styles.vno}>{v.vehicle_number}</Text><Text style={styles.sub}>{t(`vt.${v.vehicle_type}`)} · {v.capacity_tons} T</Text></View>
              <Badge label={t(`vstatus.${v.verification_status}`)} tone={statusTone(v.verification_status)} />
            </View>
            <View style={styles.docs}>
              {DOCS.map((x) => <Doc key={x.type} testID={`review-doc-${x.type}`} label={t(`docs.${x.type}`)} url={v[x.url]} exp={x.exp ? v[x.exp] : undefined} />)}
            </View>
            <View style={styles.gps}>
              <Row label={t("docs.provider")} value={v.gps_provider || "—"} />
              <Row label={t("docs.deviceId")} value={v.gps_device_id || "—"} testID={`review-gps-id-${v.id}`} />
              <Row label="GPS" value={v.gps_verified ? t("admin.gpsActive") : t("docs.gpsPending")} />
              {(ping[v.id] || v.gps_last_ping) && (
                <View style={styles.pingBox} testID={`review-gps-result-${v.id}`}>
                  <Text style={styles.pingText}>{(ping[v.id] || v.gps_last_ping).lat}, {(ping[v.id] || v.gps_last_ping).lng}</Text>
                  {(ping[v.id] || v.gps_last_ping).source === "SIMULATED" && <Text style={styles.sub}>{t("admin.simulated")}</Text>}
                </View>
              )}
              <Button testID={`review-gps-ping-${v.id}`} size="md" variant="secondary" icon={<Radio color={colors.onBrandTertiary} size={18} />} title={t("admin.verifyGps")} disabled={!v.gps_device_id} loading={busy === `ping-${v.id}`}
                onPress={async () => { const r = await run(`ping-${v.id}`, () => api(`/admin/compliance/vehicles/${v.id}/gps-ping`, { body: {} })); if (r) setPing((p) => ({ ...p, [v.id]: r })); }} style={{ marginTop: spacing.sm }} />
            </View>
            {v.rejection_reason ? <Text style={styles.remark}>{v.rejection_reason}</Text> : null}
            <View style={styles.actions}>
              <Button testID={`review-vehicle-reject-${v.id}`} size="md" variant="outline" style={{ flex: 1 }} title={t("admin.reject")} onPress={() => setReject({ kind: "vehicle", id: v.id })} />
              <Button testID={`review-vehicle-approve-${v.id}`} size="md" variant="success" style={{ flex: 1 }} title={t("admin.approveVehicle")} loading={busy === `veh-${v.id}`} onPress={() => run(`veh-${v.id}`, () => api(`/admin/compliance/vehicles/${v.id}/decision`, { body: { approve: true } }), t("admin.saved"))} />
            </View>
          </Card>
        ))}
      </ScrollView>

      <Modal visible={!!zoom} transparent animationType="fade" onRequestClose={() => setZoom(null)}>
        <View style={styles.zoomBg}>
          <ScrollView maximumZoomScale={4} minimumZoomScale={1} contentContainerStyle={{ flexGrow: 1, justifyContent: "center" }} centerContent>
            {zoom && <Image source={{ uri: zoom }} style={{ width: "100%", height: 600 }} contentFit="contain" />}
          </ScrollView>
          <Pressable testID="review-zoom-close" onPress={() => setZoom(null)} style={[styles.zoomClose, { top: insets.top + spacing.md }]}><X color={colors.onSurfaceInverse} size={26} /></Pressable>
        </View>
      </Modal>

      <Sheet visible={!!reject} onClose={() => setReject(null)} title={t("admin.rejectReason")} testID="reject-sheet">
        <Chips testID="reject-quick" options={QUICK.map((x) => ({ value: x, label: x }))} value={reason} onChange={setReason} />
        <View style={{ height: spacing.md }} />
        <Field testID="reject-reason-input" label={t("admin.rejectReason")} value={reason} onChangeText={setReason} multiline style={{ minHeight: 70, textAlignVertical: "top", paddingTop: spacing.md }} />
        <Button testID="reject-confirm-button" variant="danger" title={t("admin.reject")} disabled={!reason.trim()} loading={busy === "reject"} onPress={submitReject} />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  link: { color: colors.brandPrimary, fontSize: font.base, fontWeight: "600", padding: spacing.sm },
  sub: { fontSize: font.sm, color: colors.muted },
  docs: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md },
  doc: { width: "47%", flexGrow: 1, gap: 6 },
  docImg: { width: "100%", height: 120, borderRadius: radius.md, backgroundColor: colors.surfaceTertiary },
  docEmpty: { alignItems: "center", justifyContent: "center", borderWidth: 1, borderStyle: "dashed", borderColor: colors.borderStrong },
  docLabel: { fontSize: font.sm, color: colors.onSurface, fontWeight: "600" },
  actions: { flexDirection: "row", gap: spacing.sm, marginTop: spacing.lg },
  head: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: spacing.md },
  vno: { fontSize: font.xl, fontWeight: "700", color: colors.onSurface, letterSpacing: 1 },
  gps: { marginTop: spacing.lg, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.divider },
  pingBox: { backgroundColor: colors.successTint, padding: spacing.sm, borderRadius: radius.sm, marginTop: spacing.xs },
  pingText: { fontSize: font.base, color: colors.success, fontWeight: "600" },
  remark: { fontSize: font.base, color: colors.error, backgroundColor: colors.errorTint, padding: spacing.sm, borderRadius: radius.sm, marginTop: spacing.md },
  zoomBg: { flex: 1, backgroundColor: colors.surfaceInverse },
  zoomClose: { position: "absolute", right: spacing.lg, width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: colors.overlay },
});
