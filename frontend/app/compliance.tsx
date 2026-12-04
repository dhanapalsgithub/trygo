import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { Camera, CircleCheck, QrCode, Upload } from "lucide-react-native";
import React, { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { api, authUrl } from "@/src/api";
import { useAuth } from "@/src/auth";
import { useDocCapture } from "@/src/components/DocCapture";
import { QrScanner } from "@/src/components/QrScanner";
import { colors, font, radius, spacing } from "@/src/theme";
import { useToast } from "@/src/toast";
import { Badge, Button, Card, Chips, Field, Loading, ScreenHeader, SectionTitle, statusTone } from "@/src/ui";

const DOCS = [
  { type: "RC", url: "rc_doc_url", exp: null },
  { type: "PERMIT", url: "permit_doc_url", exp: "permit_expiry" },
  { type: "INSURANCE", url: "insurance_doc_url", exp: "insurance_expiry" },
  { type: "FC", url: "fc_doc_url", exp: "fc_expiry" },
] as const;

const today = () => new Date().toISOString().slice(0, 10);

function DocThumb({ url }: { url: string | null }) {
  const { token } = useAuth();
  if (!url || url === "seed") return null;
  return <Image source={{ uri: authUrl(url, token) }} style={styles.thumb} contentFit="cover" />;
}

export default function Compliance() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const { refresh } = useAuth();
  const insets = useSafeAreaInsets();
  const { capture, permissionSheet } = useDocCapture();
  const q = useQuery({ queryKey: ["compliance"], queryFn: () => api("/compliance/me") });
  const [busy, setBusy] = useState<string | null>(null);

  // licence
  const [licNo, setLicNo] = useState("");
  const [licExp, setLicExp] = useState("");
  const [licUrl, setLicUrl] = useState<string | null>(null);
  // vehicle create
  const [vno, setVno] = useState("");
  const [vtype, setVtype] = useState<string | null>(null);
  const [cap, setCap] = useState("");
  // docs
  const [docUrls, setDocUrls] = useState<Record<string, string | null>>({});
  const [docExp, setDocExp] = useState<Record<string, string>>({});
  // gps
  const [gpsId, setGpsId] = useState("");
  const [provider, setProvider] = useState<string | null>(null);
  const [scanOpen, setScanOpen] = useState(false);

  const rules = useQuery({ queryKey: ["fare-rules"], queryFn: () => api<any[]>("/fare-rules") });
  const data = q.data;
  const user = data?.user;
  const vehicle = data?.vehicles?.[0];

  // Seed the form from the server once per signed-in driver (never from another account's cache)
  const { user: me } = useAuth();
  const seededFor = React.useRef<string | null>(null);
  useEffect(() => {
    if (!data || data.user.id !== me?.id) return;
    const v = data.vehicles?.[0];
    if (seededFor.current !== data.user.id) {
      seededFor.current = data.user.id;
      setLicNo(data.user.license_number || "");
      setLicExp(data.user.license_expiry || "");
      setLicUrl(data.user.license_doc_url ?? null);
    }
    if (v) {
      setGpsId((x) => x || v.gps_device_id || "");
      setProvider((x) => x ?? v.gps_provider ?? null);
      setDocExp((x) => ({ PERMIT: v.permit_expiry || "", INSURANCE: v.insurance_expiry || "", FC: v.fc_expiry || "", ...x }));
    }
  }, [data, me?.id]);

  const run = async (key: string, fn: () => Promise<any>, msg?: string) => {
    setBusy(key);
    try {
      await fn();
      if (msg) toast(msg);
      await q.refetch();
      qc.invalidateQueries({ queryKey: ["compliance"] });
      refresh().catch(() => {});
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(null);
    }
  };

  const grab = async (key: string, source: "camera" | "library", set: (u: string) => void) => {
    setBusy(`cap-${key}`);
    try {
      const url = await capture(source);
      if (url) set(url);
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(null);
    }
  };

  if (q.isLoading || !data) return <View style={styles.root}><ScreenHeader back title={t("docs.title")} /><Loading /></View>;

  const capRow = (key: string, set: (u: string) => void) => (
    <View style={styles.capRow}>
      <Button testID={`${key}-scan-button`} size="md" variant="secondary" style={{ flex: 1 }} icon={<Camera color={colors.onBrandTertiary} size={18} />} title={t("docs.scan")} loading={busy === `cap-${key}`} onPress={() => grab(key, "camera", set)} />
      <Button testID={`${key}-upload-button`} size="md" variant="outline" style={{ flex: 1 }} icon={<Upload color={colors.onSurface} size={18} />} title={t("docs.upload")} onPress={() => grab(key, "library", set)} />
    </View>
  );

  return (
    <View style={styles.root} testID="compliance-screen">
      <ScreenHeader back title={t("docs.title")} subtitle={t("docs.sub")} />
      <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xl }}>
        <Text style={styles.tip}>{t("docs.tipsCrop")}</Text>

        {/* Driving licence */}
        <SectionTitle right={<Badge testID="license-status-badge" label={t(`vstatus.${user.verification_status}`)} tone={statusTone(user.verification_status)} />}>{t("docs.license")}</SectionTitle>
        <Card>
          {user.rejection_reason && user.verification_status === "REJECTED" ? <Text style={styles.remark}>{t("docs.remark")}: {user.rejection_reason}</Text> : null}
          <Field testID="license-number-input" label={t("docs.licenseNo")} value={licNo} onChangeText={setLicNo} autoCapitalize="characters" />
          <Field testID="license-expiry-input" label={t("docs.expiry")} value={licExp} onChangeText={setLicExp} placeholder="2030-12-31" maxLength={10} />
          <DocThumb url={licUrl} />
          {capRow("license", setLicUrl)}
          <Button testID="license-submit-button" title={t("docs.submit")} disabled={!licUrl || licNo.length < 5 || licExp.length !== 10} loading={busy === "lic"} onPress={() => run("lic", () => api("/compliance/license", { method: "PUT", body: { license_number: licNo, license_expiry: licExp, license_doc_url: licUrl } }), t("docs.submitted"))} style={{ marginTop: spacing.md }} />
        </Card>

        {/* Vehicle */}
        {!vehicle ? (
          <>
            <SectionTitle>{t("docs.addVehicle")}</SectionTitle>
            <Card>
              <Field testID="vehicle-number-input" label={t("docs.vehicleNo")} value={vno} onChangeText={setVno} autoCapitalize="characters" placeholder="TN 01 AB 1234" />
              <Text style={styles.label}>{t("loads.vehicleType")}</Text>
              <Chips testID="vehicle-type" options={(rules.data ?? []).map((r) => ({ value: r.vehicle_type, label: t(`vt.${r.vehicle_type}`) }))} value={vtype} onChange={(v) => { setVtype(v); const r = rules.data?.find((x) => x.vehicle_type === v); if (r && !cap) setCap(String(r.capacity_tons)); }} />
              <View style={{ height: spacing.md }} />
              <Field testID="vehicle-capacity-input" label={t("docs.capacity")} value={cap} onChangeText={setCap} keyboardType="decimal-pad" />
              <Button testID="vehicle-create-button" title={t("docs.addVehicle")} disabled={vno.length < 6 || !vtype || !Number(cap)} loading={busy === "veh"} onPress={() => run("veh", () => api("/vehicles", { body: { vehicle_number: vno, vehicle_type: vtype, capacity_tons: Number(cap) } }))} />
            </Card>
          </>
        ) : (
          <>
            <SectionTitle right={<Badge testID="vehicle-status-badge" label={t(`vstatus.${vehicle.verification_status}`)} tone={statusTone(vehicle.verification_status)} />}>{`${vehicle.vehicle_number} · ${t(`vt.${vehicle.vehicle_type}`)}`}</SectionTitle>
            {vehicle.rejection_reason ? <Text style={[styles.remark, { marginBottom: spacing.md }]}>{t("docs.remark")}: {vehicle.rejection_reason}</Text> : null}
            {DOCS.map((d) => {
              const savedUrl = vehicle[d.url];
              const url = docUrls[d.type] ?? savedUrl;
              const expVal = d.exp ? docExp[d.type] ?? "" : "";
              const expired = d.exp && vehicle[d.exp] && vehicle[d.exp] < today();
              const remark = vehicle.doc_remarks?.[d.type];
              const dirty = !!docUrls[d.type] || (d.exp && expVal !== (vehicle[d.exp] || ""));
              return (
                <Card key={d.type} style={{ marginBottom: spacing.md }} testID={`doc-card-${d.type}`}>
                  <View style={styles.docHead}>
                    <Text style={styles.docTitle}>{t(`docs.${d.type}`)}</Text>
                    {expired ? <Badge label={t("docs.expired")} tone="error" /> : savedUrl ? <Badge label={t("docs.uploaded")} tone={vehicle.is_compliance_verified ? "success" : "warning"} /> : <Badge label={t("docs.missing")} tone="neutral" />}
                  </View>
                  {remark ? <Text style={styles.remark}>{remark}</Text> : null}
                  <DocThumb url={url} />
                  {d.exp && <Field testID={`doc-${d.type}-expiry-input`} label={t("docs.expiry")} value={expVal} onChangeText={(v) => setDocExp((x) => ({ ...x, [d.type]: v }))} placeholder="2026-12-31" maxLength={10} />}
                  {capRow(`doc-${d.type}`, (u) => setDocUrls((x) => ({ ...x, [d.type]: u })))}
                  {dirty && (
                    <Button testID={`doc-${d.type}-submit-button`} title={t("docs.submit")} size="md" disabled={!url || (!!d.exp && expVal.length !== 10)} loading={busy === d.type} style={{ marginTop: spacing.md }}
                      onPress={() => run(d.type, async () => { await api(`/vehicles/${vehicle.id}/documents`, { method: "PUT", body: { doc_type: d.type, doc_url: url, expiry: d.exp ? expVal : undefined } }); setDocUrls((x) => ({ ...x, [d.type]: null })); }, t("docs.submitted"))} />
                  )}
                </Card>
              );
            })}

            <SectionTitle right={vehicle.gps_verified ? <Badge label={t("docs.gpsVerified")} tone="success" /> : vehicle.gps_device_id ? <Badge label={t("docs.gpsPending")} tone="warning" /> : undefined}>{t("docs.gps")}</SectionTitle>
            <Card testID="gps-card">
              <Text style={styles.tip}>{t("docs.gpsSub")}</Text>
              <Text style={styles.label}>{t("docs.provider")}</Text>
              <Chips testID="gps-provider" options={(data.gps_providers ?? []).map((p: string) => ({ value: p, label: p }))} value={provider} onChange={setProvider} />
              <View style={{ height: spacing.md }} />
              <Field testID="gps-device-id-input" label={t("docs.deviceId")} value={gpsId} onChangeText={setGpsId} autoCapitalize="characters" />
              <View style={styles.capRow}>
                <Button testID="gps-scan-qr-button" size="md" variant="secondary" style={{ flex: 1 }} icon={<QrCode color={colors.onBrandTertiary} size={18} />} title={t("docs.scanQr")} onPress={() => setScanOpen(true)} />
                <Button testID="gps-link-button" size="md" style={{ flex: 1 }} title={t("docs.linkGps")} disabled={gpsId.trim().length < 4 || !provider || (gpsId === vehicle.gps_device_id && provider === vehicle.gps_provider)} loading={busy === "gps"}
                  onPress={() => run("gps", () => api(`/vehicles/${vehicle.id}/gps`, { method: "PUT", body: { gps_device_id: gpsId, gps_provider: provider } }), t("docs.submitted"))} />
              </View>
            </Card>
            {data.can_operate && (
              <View style={styles.ok} testID="compliance-all-verified"><CircleCheck color={colors.success} size={22} /><Text style={styles.okText}>{t("vstatus.VERIFIED")}</Text></View>
            )}
          </>
        )}
      </KeyboardAwareScrollView>
      <QrScanner visible={scanOpen} onClose={() => setScanOpen(false)} onScanned={(c) => { setGpsId(c); setScanOpen(false); }} />
      {permissionSheet}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  tip: { fontSize: font.sm, color: colors.muted, marginBottom: spacing.sm },
  label: { fontSize: font.base, color: colors.onSurface, fontWeight: "500", marginBottom: spacing.xs },
  capRow: { flexDirection: "row", gap: spacing.sm },
  thumb: { width: "100%", height: 160, borderRadius: radius.md, marginBottom: spacing.md, backgroundColor: colors.surfaceTertiary },
  docHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: spacing.md },
  docTitle: { fontSize: font.lg, fontWeight: "600", color: colors.onSurface },
  remark: { fontSize: font.base, color: colors.error, backgroundColor: colors.errorTint, padding: spacing.sm, borderRadius: radius.sm, marginBottom: spacing.md },
  ok: { flexDirection: "row", gap: spacing.sm, alignItems: "center", justifyContent: "center", marginTop: spacing.xl },
  okText: { fontSize: font.lg, color: colors.success, fontWeight: "600" },
});
