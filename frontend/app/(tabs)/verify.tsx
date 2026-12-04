import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import React, { useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { api } from "@/src/api";
import { usesNativeTabs } from "@/src/navigation";
import { colors, font, radius, spacing } from "@/src/theme";
import { Badge, Empty, ErrorState, Loading, ScreenHeader, Segmented, statusTone } from "@/src/ui";

export default function Verify() {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const [status, setStatus] = useState<"PENDING" | "ALL">("PENDING");
  const q = useQuery({ queryKey: ["queue", status], queryFn: () => api<any[]>(`/admin/compliance/queue?status=${status}`), refetchInterval: 20000 });

  return (
    <View style={styles.root} testID="verify-screen">
      <ScreenHeader title={t("admin.queue")} />
      <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.md }}>
        <Segmented testID="verify-filter" options={[{ value: "PENDING", label: t("admin.pending") }, { value: "ALL", label: t("admin.all") }]} value={status} onChange={setStatus} />
      </View>
      {q.isLoading ? <Loading /> : q.isError ? <ErrorState message={(q.error as Error).message} onRetry={q.refetch} /> : (
        <FlatList
          data={q.data ?? []}
          keyExtractor={(x) => x.user.id}
          contentContainerStyle={{ padding: spacing.lg, paddingBottom: bottomChrome + spacing.xl }}
          refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { q.refetch(); }} tintColor={colors.brandPrimary} />}
          ListEmptyComponent={<Empty title={t("admin.noneQueue")} />}
          renderItem={({ item }) => (
            <Pressable testID={`verify-driver-${item.user.id}`} onPress={() => router.push(`/review/${item.user.id}`)} style={styles.card}>
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={styles.name}>{item.user.name}</Text>
                <Text style={styles.sub}>{item.user.phone}</Text>
                <View style={styles.badges}>
                  <Badge label={`DL: ${t(`vstatus.${item.user.verification_status}`)}`} tone={statusTone(item.user.verification_status)} />
                  {item.vehicles.map((v: any) => (
                    <Badge key={v.id} label={`${v.vehicle_number}: ${t(`vstatus.${v.verification_status}`)}`} tone={statusTone(v.verification_status)} />
                  ))}
                </View>
              </View>
              <ChevronRight color={colors.muted} />
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  card: { flexDirection: "row", alignItems: "center", backgroundColor: colors.surfaceSecondary, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.lg, marginBottom: spacing.md },
  name: { fontSize: font.lg, fontWeight: "600", color: colors.onSurface },
  sub: { fontSize: font.sm, color: colors.muted },
  badges: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
});
