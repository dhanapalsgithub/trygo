import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react-native";
import React, { useState } from "react";
import { FlatList, RefreshControl, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { api, inr, timeAgo } from "@/src/api";
import { useAuth } from "@/src/auth";
import { usesNativeTabs } from "@/src/navigation";
import { startPayment } from "@/src/payments";
import { colors, font, radius, spacing } from "@/src/theme";
import { useToast } from "@/src/toast";
import { Badge, Button, Chips, Empty, Field, Loading, ScreenHeader, Sheet } from "@/src/ui";

export default function WalletScreen() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const q = useQuery({ queryKey: ["wallet"], queryFn: () => api("/wallet") });
  const cfg = useQuery({ queryKey: ["rzp-config"], queryFn: () => api("/payments/razorpay/config") });
  const [sheet, setSheet] = useState(false);
  const [amount, setAmount] = useState("1000");
  const [busy, setBusy] = useState(false);
  const shipper = user?.role === "SHIPPER";

  const submit = async () => {
    const amt = Number(amount);
    if (!amt || amt < 100) return toast("Minimum ₹100", "error");
    setBusy(true);
    try {
      if (shipper) {
        const r = await startPayment("WALLET_TOPUP", { amount: amt });
        toast(r === "PAID" ? t("wallet.paySuccess") : t("wallet.payPending"), r === "PAID" ? "success" : "info");
      } else {
        await api("/wallet/payout", { body: { amount: amt } });
        toast(t("wallet.payoutDone"));
      }
      setSheet(false);
      qc.invalidateQueries({ queryKey: ["wallet"] });
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const disabled = shipper && cfg.data && !cfg.data.configured;

  return (
    <View style={styles.root} testID="wallet-screen">
      <ScreenHeader title={t("wallet.title")} />
      {q.isLoading ? <Loading /> : (
        <FlatList
          data={q.data?.ledger ?? []}
          keyExtractor={(x: any) => x.id}
          refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => { q.refetch(); }} tintColor={colors.brandPrimary} />}
          contentContainerStyle={{ padding: spacing.lg, paddingBottom: bottomChrome + spacing.xl }}
          ListHeaderComponent={
            <>
              <View style={styles.hero}>
                <Text style={styles.heroLabel}>{t("wallet.balance")}</Text>
                <Text style={styles.heroAmt} testID="wallet-balance">{inr(q.data?.balance)}</Text>
                <Button testID="wallet-primary-action" title={shipper ? t("wallet.topup") : t("wallet.payout")} onPress={() => setSheet(true)} disabled={!!disabled} style={{ marginTop: spacing.lg }} />
                {disabled && <Text style={styles.note} testID="wallet-razorpay-not-ready">{t("wallet.payNotReady")}</Text>}
                {shipper && cfg.data?.configured && <Text style={styles.note}>Razorpay · {cfg.data.mode === "test" ? "Test mode" : "Live"} · UPI, Cards, NetBanking</Text>}
              </View>
              <Text style={styles.section}>{t("wallet.ledger")}</Text>
            </>
          }
          ListEmptyComponent={<Empty title={t("wallet.empty")} />}
          renderItem={({ item }: any) => {
            const credit = item.direction === "CREDIT";
            return (
              <View style={styles.tx} testID={`ledger-${item.id}`}>
                <View style={[styles.txIcon, { backgroundColor: credit ? colors.successTint : colors.surfaceTertiary }]}>
                  {credit ? <ArrowDownLeft color={colors.success} size={18} /> : <ArrowUpRight color={colors.onSurface} size={18} />}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.txTitle}>{t(`wallet.${item.transaction_type}`)}</Text>
                  <Text style={styles.txSub} numberOfLines={1}>{item.note} · {timeAgo(item.created_at)}</Text>
                </View>
                <View style={{ alignItems: "flex-end", gap: 4 }}>
                  <Text style={[styles.txAmt, { color: credit ? colors.success : colors.onSurface }]}>{credit ? "+" : "−"}{inr(item.amount)}</Text>
                  {item.status !== "SUCCESS" && <Badge label={item.status} tone={item.status === "FAILED" ? "error" : "warning"} />}
                </View>
              </View>
            );
          }}
        />
      )}
      <Sheet visible={sheet} onClose={() => setSheet(false)} title={shipper ? t("wallet.topup") : t("wallet.payout")} testID="wallet-sheet">
        <Chips testID="wallet-amount-preset" options={["500", "1000", "5000", "10000"].map((v) => ({ value: v, label: `₹${v}` }))} value={amount} onChange={setAmount} />
        <View style={{ height: spacing.md }} />
        <Field testID="wallet-amount-input" label={t("wallet.amount")} value={amount} onChangeText={setAmount} keyboardType="number-pad" />
        <Button testID="wallet-sheet-submit" title={shipper ? t("wallet.topup") : t("wallet.payout")} onPress={submit} loading={busy} />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  hero: { backgroundColor: colors.brandTertiary, borderRadius: radius.lg, padding: spacing.xl },
  heroLabel: { fontSize: font.base, color: colors.onBrandTertiary, fontWeight: "500" },
  heroAmt: { fontSize: 36, fontWeight: "700", color: colors.onSurface, marginTop: spacing.xs },
  note: { fontSize: font.sm, color: colors.onBrandTertiary, marginTop: spacing.sm, textAlign: "center" },
  section: { fontSize: font.lg, fontWeight: "600", color: colors.onSurface, marginTop: spacing.xl, marginBottom: spacing.sm },
  tx: { flexDirection: "row", alignItems: "center", gap: spacing.md, paddingVertical: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.divider },
  txIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  txTitle: { fontSize: font.base, fontWeight: "600", color: colors.onSurface },
  txSub: { fontSize: font.sm, color: colors.muted, marginTop: 2 },
  txAmt: { fontSize: font.lg, fontWeight: "700" },
});
