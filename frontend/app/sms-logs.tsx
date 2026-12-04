import { useQuery } from "@tanstack/react-query";
import React from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { api, timeAgo } from "@/src/api";
import { colors, font, spacing } from "@/src/theme";
import { Badge, Empty, Loading, ScreenHeader } from "@/src/ui";

export default function SmsLogs() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const q = useQuery({ queryKey: ["sms-logs"], queryFn: () => api<any[]>("/admin/sms-logs"), refetchInterval: 15000 });
  return (
    <View style={styles.root} testID="sms-logs-screen">
      <ScreenHeader back title={t("admin.smsLogs")} />
      {q.isLoading ? <Loading /> : (
        <FlatList
          data={q.data ?? []}
          keyExtractor={(x) => x.id}
          contentContainerStyle={{ padding: spacing.lg, paddingBottom: insets.bottom + spacing.xl }}
          refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { q.refetch(); }} tintColor={colors.brandPrimary} />}
          ListEmptyComponent={<Empty title="No SMS yet" />}
          renderItem={({ item }) => (
            <View style={styles.row} testID={`sms-log-${item.id}`}>
              <View style={styles.head}>
                <Text style={styles.phone}>{item.recipient_phone}</Text>
                <Badge label={item.kind} tone="neutral" />
                <Badge label={item.status} tone={item.status === "SENT" ? "success" : item.status === "FAILED" ? "error" : "warning"} />
              </View>
              <Text style={styles.body}>{item.message_body}</Text>
              {item.error ? <Text style={styles.err} numberOfLines={2}>{item.error}</Text> : null}
              <Text style={styles.time}>{timeAgo(item.sent_at)}</Text>
            </View>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  row: { paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.divider, gap: 6 },
  head: { flexDirection: "row", alignItems: "center", gap: spacing.sm, flexWrap: "wrap" },
  phone: { fontSize: font.base, fontWeight: "600", color: colors.onSurface, marginRight: "auto" },
  body: { fontSize: font.base, color: colors.onSurfaceTertiary },
  err: { fontSize: font.sm, color: colors.error },
  time: { fontSize: font.sm, color: colors.muted },
});
