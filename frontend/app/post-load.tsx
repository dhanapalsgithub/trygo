import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { KeyboardAwareScrollView, KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { api, inr } from "@/src/api";
import { CityPicker } from "@/src/components/CityPicker";
import { colors, font, radius, spacing } from "@/src/theme";
import { useToast } from "@/src/toast";
import { Button, Chips, Field, ScreenHeader } from "@/src/ui";

const MATERIALS = ["Textiles", "FMCG", "Cement", "Steel", "Vegetables", "Electronics", "Furniture", "Machinery"];

function tomorrow() {
  const d = new Date(Date.now() + 86400000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function PostLoad() {
  const { t } = useTranslation();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const [pickupCity, setPickupCity] = useState<string | null>(null);
  const [dropCity, setDropCity] = useState<string | null>(null);
  const [pickupAddr, setPickupAddr] = useState("");
  const [dropAddr, setDropAddr] = useState("");
  const [material, setMaterial] = useState("");
  const [weight, setWeight] = useState("");
  const [vtype, setVtype] = useState<string | null>(null);
  const [date, setDate] = useState(tomorrow());
  const [time, setTime] = useState("09:00");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState<any>(null);

  const rules = useQuery({ queryKey: ["fare-rules"], queryFn: () => api<any[]>("/fare-rules") });

  useEffect(() => {
    setQuote(null);
    if (!pickupCity || !dropCity || !vtype) return;
    let alive = true;
    api("/loads/quote", { body: { pickup_city: pickupCity, drop_city: dropCity, vehicle_type: vtype } })
      .then((q) => alive && setQuote(q))
      .catch(() => {});
    return () => { alive = false; };
  }, [pickupCity, dropCity, vtype]);

  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(time);
  const valid = pickupCity && dropCity && pickupAddr.trim().length >= 3 && dropAddr.trim().length >= 3 && material.trim().length >= 2 && Number(weight) > 0 && vtype && dateOk;

  const submit = async () => {
    setBusy(true);
    try {
      const load = await api("/loads", {
        body: {
          pickup_city: pickupCity, drop_city: dropCity, pickup_address: pickupAddr, drop_address: dropAddr, material_type: material,
          weight: Number(weight), vehicle_type: vtype, scheduled_at: `${date}T${time}:00+05:30`, notes: notes || undefined,
        },
      });
      toast(t("loads.posted"));
      qc.invalidateQueries({ queryKey: ["loads"] });
      router.replace(`/load/${load.id}`);
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.root} testID="post-load-screen">
      <ScreenHeader back title={t("loads.newLoad")} />
      <KeyboardAwareScrollView bottomOffset={110} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: spacing.lg, paddingBottom: 140 }}>
        <Text style={styles.group}>{t("loads.route")}</Text>
        <CityPicker testID="post-load-pickup-city" label={t("loads.pickup")} value={pickupCity} onChange={setPickupCity} />
        <Field testID="post-load-pickup-address" label={t("loads.address")} value={pickupAddr} onChangeText={setPickupAddr} placeholder="Ambattur Industrial Estate" />
        <CityPicker testID="post-load-drop-city" label={t("loads.drop")} value={dropCity} onChange={setDropCity} />
        <Field testID="post-load-drop-address" label={t("loads.address")} value={dropAddr} onChangeText={setDropAddr} placeholder="SIDCO, Kurichi" />

        <Text style={styles.group}>{t("loads.cargo")}</Text>
        <Text style={styles.label}>{t("loads.material")}</Text>
        <Chips testID="post-load-material-chip" options={MATERIALS.map((m) => ({ value: m, label: m }))} value={material} onChange={setMaterial} />
        <Field testID="post-load-material-input" label="" value={material} onChangeText={setMaterial} placeholder={t("loads.material")} style={{ marginTop: -spacing.md }} />
        <Field testID="post-load-weight-input" label={t("loads.weight")} value={weight} onChangeText={setWeight} keyboardType="decimal-pad" placeholder="5" />
        <Text style={styles.label}>{t("loads.vehicleType")}</Text>
        <Chips testID="post-load-vehicle-type" options={(rules.data ?? []).map((r) => ({ value: r.vehicle_type, label: t(`vt.${r.vehicle_type}`) }))} value={vtype} onChange={setVtype} />

        <Text style={styles.group}>{t("loads.schedule")}</Text>
        <View style={styles.two}>
          <View style={{ flex: 1.4 }}><Field testID="post-load-date-input" label={t("loads.schedule")} value={date} onChangeText={setDate} placeholder={t("loads.dateHint")} maxLength={10} /></View>
          <View style={{ flex: 1 }}><Field testID="post-load-time-input" label={t("loads.time")} value={time} onChangeText={setTime} placeholder={t("loads.timeHint")} maxLength={5} /></View>
        </View>
        <Field testID="post-load-notes-input" label={`${t("loads.notes")} (${t("common.optional")})`} value={notes} onChangeText={setNotes} multiline style={{ minHeight: 70, textAlignVertical: "top", paddingTop: spacing.md }} />

        {quote && (
          <View style={styles.quote} testID="post-load-quote">
            <Text style={styles.quoteLabel}>{t("loads.estimate")}</Text>
            <Text style={styles.quoteAmt} testID="post-load-quote-amount">{inr(quote.fare)}</Text>
            <Text style={styles.quoteSub}>{quote.distance_km} km · ~{quote.duration_hours} h · ₹{quote.base_fare} + ₹{quote.per_km_rate}/km</Text>
            {quote.capped && <Text style={styles.quoteSub}>{t("loads.capped")}</Text>}
          </View>
        )}
      </KeyboardAwareScrollView>
      <KeyboardStickyView offset={{ opened: insets.bottom }}>
        <View style={[styles.sticky, { paddingBottom: insets.bottom + spacing.lg }]}>
          <Button testID="post-load-submit-button" title={quote ? `${t("loads.post")} · ${inr(quote.fare)}` : t("loads.post")} onPress={submit} loading={busy} disabled={!valid} />
        </View>
      </KeyboardStickyView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  group: { fontSize: font.sm, color: colors.brandPrimary, fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.6, marginTop: spacing.md, marginBottom: spacing.md },
  label: { fontSize: font.base, color: colors.onSurface, fontWeight: "500", marginBottom: spacing.xs },
  two: { flexDirection: "row", gap: spacing.md },
  quote: { backgroundColor: colors.brandTertiary, borderRadius: radius.md, padding: spacing.lg },
  quoteLabel: { fontSize: font.sm, color: colors.onBrandTertiary, fontWeight: "500" },
  quoteAmt: { fontSize: 32, fontWeight: "700", color: colors.onSurface },
  quoteSub: { fontSize: font.sm, color: colors.onBrandTertiary, marginTop: 2 },
  sticky: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
});
