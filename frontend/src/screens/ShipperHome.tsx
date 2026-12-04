import { useQuery } from "@tanstack/react-query";
import { useRouter } from "expo-router";
import { Bell, Plus } from "lucide-react-native";
import React from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { api, timeAgo } from "@/src/api";
import { useAuth } from "@/src/auth";
import { LangSwitch } from "@/src/components/LangSwitch";
import { Load, LoadCard } from "@/src/components/LoadCard";
import { usesNativeTabs } from "@/src/navigation";
import { colors, font, radius, spacing } from "@/src/theme";
import { Button, Card, Empty, SectionTitle } from "@/src/ui";

export function HomeHeader({ subtitle }: { subtitle?: string }) {
  const { user } = useAuth();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
      <View style={{ flex: 1 }}>
        <Text style={styles.hello} numberOfLines={1} testID="home-greeting">{t("home.hello", { name: user?.name?.split(" ")[0] ?? "" })}</Text>
        <Text style={styles.brandLine}>TryGo · {subtitle ?? t("common.tagline")}</Text>
      </View>
      <LangSwitch compact />
    </View>
  );
}

export function Updates() {
  const { t } = useTranslation();
  const { data = [] } = useQuery({ queryKey: ["notifications"], queryFn: () => api<any[]>("/auth/notifications"), refetchInterval: 20000 });
  if (!data.length) return null;
  return (
    <>
      <SectionTitle>{t("home.updates")}</SectionTitle>
      <Card style={{ paddingVertical: spacing.sm }}>
        {data.slice(0, 5).map((n, i) => (
          <View key={n.id} style={[styles.note, i > 0 && { borderTopWidth: 1, borderTopColor: colors.divider }]} testID={`notification-${n.id}`}>
            <Bell size={16} color={colors.brandPrimary} />
            <View style={{ flex: 1 }}>
              <Text style={styles.noteTitle}>{n.title}</Text>
              <Text style={styles.noteBody} numberOfLines={2}>{n.body}</Text>
            </View>
            <Text style={styles.noteTime}>{timeAgo(n.created_at)}</Text>
          </View>
        ))}
      </Card>
    </>
  );
}

export function ShipperHome() {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const q = useQuery({ queryKey: ["loads", "active"], queryFn: () => api<Load[]>("/loads?scope=active"), refetchInterval: 15000 });

  return (
    <View style={styles.root} testID="shipper-home">
      <HomeHeader />
      <FlatList
        data={q.data ?? []}
        keyExtractor={(l) => l.id}
        renderItem={({ item, index }) => <LoadCard load={item} index={index} />}
        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { q.refetch(); }} tintColor={colors.brandPrimary} />}
        contentContainerStyle={{ padding: spacing.lg, paddingBottom: spacing.xl }}
        ListHeaderComponent={
          <>
            <View style={styles.hero} testID="shipper-hero">
              <Text style={styles.heroTitle}>{t("home.readyTitle")}</Text>
              <Text style={styles.heroSub}>{t("home.readySub")}</Text>
            </View>
            <SectionTitle>{t("home.activeLoads")}</SectionTitle>
          </>
        }
        ListEmptyComponent={q.isLoading ? undefined : <Empty title={t("home.noActive")} />}
        ListFooterComponent={<Updates />}
      />
      <View style={[styles.sticky, { paddingBottom: bottomChrome + spacing.lg }]}>
        <Button testID="shipper-post-load-button" title={t("home.postLoad")} icon={<Plus color={colors.onBrandPrimary} size={20} />} onPress={() => router.push("/post-load")} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: spacing.lg, paddingBottom: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface, gap: spacing.md },
  hello: { fontSize: font.xxl, fontWeight: "600", color: colors.onSurface },
  brandLine: { fontSize: font.sm, color: colors.brandPrimary, fontWeight: "500", marginTop: 2 },
  hero: { backgroundColor: colors.brandTertiary, borderRadius: radius.lg, padding: spacing.xl },
  heroTitle: { fontSize: font.xxl, fontWeight: "700", color: colors.onSurface },
  heroSub: { fontSize: font.base, color: colors.onBrandTertiary, marginTop: spacing.sm },
  sticky: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface },
  note: { flexDirection: "row", gap: spacing.md, paddingVertical: spacing.md, alignItems: "flex-start" },
  noteTitle: { fontSize: font.base, fontWeight: "600", color: colors.onSurface },
  noteBody: { fontSize: font.sm, color: colors.onSurfaceTertiary, marginTop: 2 },
  noteTime: { fontSize: font.sm, color: colors.muted },
});
