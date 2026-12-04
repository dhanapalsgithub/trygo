import React from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Line, Path, Rect } from "react-native-svg";

import { colors, font, radius, spacing } from "@/src/theme";

type Pt = { lat: number; lng: number } | null;

/** Lightweight route preview (pickup → drop with live lorry position) until a Google Maps key is added. */
export function RouteMap({ pickup, drop, truck, note }: { pickup: Pt; drop: Pt; truck: Pt; note: string }) {
  const W = 320, H = 170, P = 28;
  const pts = [pickup, drop, truck].filter(Boolean) as { lat: number; lng: number }[];
  const lats = pts.map((p) => p.lat), lngs = pts.map((p) => p.lng);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats), minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  const span = Math.max(maxLat - minLat, maxLng - minLng, 0.05);
  const proj = (p: { lat: number; lng: number }) => ({
    x: P + ((p.lng - minLng) / span) * (W - 2 * P) + ((span - (maxLng - minLng)) / span) * (W - 2 * P) / 2,
    y: H - P - ((p.lat - minLat) / span) * (H - 2 * P) - ((span - (maxLat - minLat)) / span) * (H - 2 * P) / 2,
  });
  const a = pickup && proj(pickup), b = drop && proj(drop), tr = truck && proj(truck);
  return (
    <View style={styles.wrap} testID="route-map-preview">
      <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`}>
        <Rect x={0} y={0} width={W} height={H} fill={colors.surfaceTertiary} />
        {[1, 2, 3].map((i) => <Line key={`h${i}`} x1={0} x2={W} y1={(H / 4) * i} y2={(H / 4) * i} stroke={colors.border} strokeWidth={1} />)}
        {[1, 2, 3, 4, 5].map((i) => <Line key={`v${i}`} y1={0} y2={H} x1={(W / 6) * i} x2={(W / 6) * i} stroke={colors.border} strokeWidth={1} />)}
        {a && b && <Path d={`M ${a.x} ${a.y} Q ${(a.x + b.x) / 2} ${Math.min(a.y, b.y) - 30} ${b.x} ${b.y}`} stroke={colors.brandPrimary} strokeWidth={4} fill="none" strokeDasharray="8 6" strokeLinecap="round" />}
        {a && <Circle cx={a.x} cy={a.y} r={8} fill={colors.success} stroke={colors.surface} strokeWidth={3} />}
        {b && <Circle cx={b.x} cy={b.y} r={8} fill={colors.error} stroke={colors.surface} strokeWidth={3} />}
        {tr && <Circle cx={tr.x} cy={tr.y} r={12} fill={colors.brandPrimary} stroke={colors.surface} strokeWidth={4} />}
      </Svg>
      <Text style={styles.note}>{note}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { borderRadius: radius.md, overflow: "hidden", borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceTertiary },
  note: { fontSize: font.sm, color: colors.muted, padding: spacing.sm, backgroundColor: colors.surface },
});
