import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Plus } from "lucide-react-native";
import React, { useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { Load, LoadCard } from "@/src/components/LoadCard";
import { usesNativeTabs } from "@/src/navigation";
import { colors, font, spacing } from "@/src/theme";
import { Empty, ErrorState, Loading, ScreenHeader, Segmented } from "@/src/ui";

export default function Loads() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const role = user?.role;

  const options =
    role === "ADMIN"
      ? [{ value: "pending", label: t("loads.pending") }, { value: "live", label: t("loads.live") }, { value: "active", label: t("loads.active") }, { value: "history", label: t("loads.history") }]
      : role === "DRIVER"
        ? [{ value: "available", label: t("loads.available") }, { value: "active", label: t("loads.active") }, { value: "history", label: t("loads.history") }]
        : [{ value: "active", label: t("loads.active") }, { value: "history", label: t("loads.history") }];
  const [scope, setScope] = useState(options[0].value);
  const settings = useQuery({ queryKey: ["settings-public"], queryFn: () => api("/settings/public"), enabled: role === "DRIVER" });
  const q = useQuery({ queryKey: ["loads", scope], queryFn: () => api<Load[]>(`/loads?scope=${scope}`), refetchInterval: 15000 });

  const readOnly = role === "DRIVER" && scope === "available" && settings.data && !settings.data.is_automated_marketplace;

  return (
    <View style={styles.root} testID="loads-screen">
      <ScreenHeader
        title={role === "ADMIN" ? t("admin.dashboard") : t("loads.title")}
        right={role === "SHIPPER" ? (
          <Pressable testID="loads-new-button" onPress={() => router.push("/post-load")} style={styles.add}><Plus color={colors.onBrandPrimary} size={22} /></Pressable>
        ) : undefined}
      />
      <View style={styles.segWrap}>
        <Segmented testID="loads-scope" options={options} value={scope} onChange={setScope} />
        {readOnly && <Text style={styles.readOnly} testID="loads-readonly-note">{t("loads.readOnly")}</Text>}
      </View>
      {q.isLoading ? <Loading /> : q.isError ? <ErrorState message={(q.error as Error).message} onRetry={q.refetch} /> : (
        <FlatList
          data={q.data ?? []}
          keyExtractor={(l) => l.id}
          renderItem={({ item, index }) => <LoadCard load={item} index={index} />}
          contentContainerStyle={{ padding: spacing.lg, paddingBottom: bottomChrome + spacing.xl }}
          refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { q.refetch(); }} tintColor={colors.brandPrimary} />}
          ListEmptyComponent={<Empty title={t("loads.empty")} />}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  segWrap: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  readOnly: { fontSize: font.sm, color: colors.warningText, marginTop: spacing.sm },
  add: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.brandPrimary, alignItems: "center", justifyContent: "center" },
});
