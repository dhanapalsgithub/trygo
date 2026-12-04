import { useRouter } from "expo-router";
import { ArrowRight, Calendar, Package, Truck } from "lucide-react-native";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";
import { useTranslation } from "react-i18next";

import { inr } from "@/src/api";
import { colors, font, radius, spacing } from "@/src/theme";
import { Badge, statusTone } from "@/src/ui";

export type Load = {
  id: string; ref: string; pickup_city: string; drop_city: string; pickup_address: string; drop_address: string;
  distance_km: number; duration_hours: number; material_type: string; weight: number; vehicle_type_required: string;
  quoted_price: number; status: string; trip_stage: string | null; scheduled_at: string; amount_paid: number;
  payment_status: string; sos_triggered: boolean; delivery_otp?: string | null; commission_amount: number; driver_payout: number;
  [k: string]: any;
};

export function fmtDate(iso: string) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

export function LoadCard({ load, index = 0 }: { load: Load; index?: number }) {
  const router = useRouter();
  const { t } = useTranslation();
  return (
    <Animated.View entering={FadeInDown.delay(Math.min(index, 8) * 40).duration(300)}>
      <Pressable
        testID={`load-card-${load.id}`}
        onPress={() => router.push(`/load/${load.id}`)}
        style={({ pressed }) => [styles.card, pressed && { transform: [{ scale: 0.99 }], opacity: 0.95 }]}
      >
        <View style={styles.top}>
          <Text style={styles.ref}>#{load.ref}</Text>
          <Badge label={t(`status.${load.status}`)} tone={statusTone(load.status)} />
        </View>
        <View style={styles.route}>
          <View style={{ flex: 1 }}>
            <Text style={styles.city} numberOfLines={1}>{load.pickup_city}</Text>
            <Text style={styles.addr} numberOfLines={1}>{load.pickup_address}</Text>
          </View>
          <View style={styles.arrow}><ArrowRight size={18} color={colors.brandPrimary} /></View>
          <View style={{ flex: 1, alignItems: "flex-end" }}>
            <Text style={styles.city} numberOfLines={1}>{load.drop_city}</Text>
            <Text style={styles.addr} numberOfLines={1}>{load.drop_address}</Text>
          </View>
        </View>
        <View style={styles.meta}>
          <Meta icon={<Calendar size={14} color={colors.muted} />} text={fmtDate(load.scheduled_at)} />
          <Meta icon={<Truck size={14} color={colors.muted} />} text={t(`vt.${load.vehicle_type_required}`)} />
          <Meta icon={<Package size={14} color={colors.muted} />} text={`${load.material_type} · ${load.weight}T`} />
        </View>
        <View style={styles.bottom}>
          <Text style={styles.km}>{load.distance_km} km</Text>
          <Text style={styles.fare} testID={`load-card-fare-${load.id}`}>{inr(load.quoted_price)}</Text>
        </View>
      </Pressable>
    </Animated.View>
  );
}

function Meta({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <View style={styles.metaItem}>
      {icon}
      <Text style={styles.metaText} numberOfLines={1}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surfaceSecondary, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.lg, marginBottom: spacing.md },
  top: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: spacing.md },
  ref: { fontSize: font.sm, color: colors.muted, fontWeight: "500" },
  route: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  arrow: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.brandTertiary, alignItems: "center", justifyContent: "center" },
  city: { fontSize: font.lg, fontWeight: "600", color: colors.onSurface },
  addr: { fontSize: font.sm, color: colors.muted, marginTop: 2 },
  meta: { flexDirection: "row", flexWrap: "wrap", gap: spacing.md, marginTop: spacing.md },
  metaItem: { flexDirection: "row", alignItems: "center", gap: 4, maxWidth: "100%" },
  metaText: { fontSize: font.sm, color: colors.onSurfaceTertiary },
  bottom: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: spacing.md, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  km: { fontSize: font.base, color: colors.muted },
  fare: { fontSize: font.xl, fontWeight: "700", color: colors.brandPrimary },
});
