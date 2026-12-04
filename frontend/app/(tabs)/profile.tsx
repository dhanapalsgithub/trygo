import { useRouter } from "expo-router";
import { FileText, LogOut, MessageSquare, Settings } from "lucide-react-native";
import React, { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { LangSwitch } from "@/src/components/LangSwitch";
import { usesNativeTabs } from "@/src/navigation";
import { LinkRow } from "@/src/screens/AdminHome";
import { colors, font, radius, spacing } from "@/src/theme";
import { useToast } from "@/src/toast";
import { Badge, Button, Card, Field, ScreenHeader, SectionTitle, statusTone } from "@/src/ui";

export default function Profile() {
  const { t } = useTranslation();
  const { user, setUser, signOut } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const insets = useSafeAreaInsets();
  const bottomChrome = usesNativeTabs ? insets.bottom : 0;
  const [name, setName] = useState(user?.name ?? "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [saving, setSaving] = useState(false);
  if (!user) return null;

  const save = async () => {
    setSaving(true);
    try {
      setUser(await api("/auth/me", { method: "PATCH", body: { name: name.trim(), email: email.trim() || undefined } }));
      toast(t("profile.saved"));
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setSaving(false);
    }
  };

  const logout = async () => {
    await signOut();
    router.replace("/login");
  };

  return (
    <View style={styles.root} testID="profile-screen">
      <ScreenHeader title={t("profile.title")} />
      <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: spacing.lg, paddingBottom: bottomChrome + spacing.xl }}>
        <View style={styles.top}>
          <View style={styles.avatar}><Text style={styles.avatarText}>{user.name.slice(0, 1).toUpperCase()}</Text></View>
          <View style={{ flex: 1 }}>
            <Text style={styles.name} testID="profile-name">{user.name}</Text>
            <Text style={styles.sub}>{user.phone}</Text>
            <View style={{ marginTop: 6 }}><Badge label={t(`profile.${user.role}`)} tone="brand" testID="profile-role-badge" /></View>
          </View>
        </View>

        {user.role === "DRIVER" && (
          <Card style={{ marginTop: spacing.lg }}>
            <View style={styles.row}>
              <Text style={styles.cardTitle}>{t("profile.compliance")}</Text>
              <Badge label={t(`vstatus.${user.verification_status}`)} tone={statusTone(user.verification_status)} />
            </View>
            {user.rejection_reason ? <Text style={styles.reason}>{user.rejection_reason}</Text> : null}
            <Button testID="profile-compliance-button" size="md" title={t("profile.compliance")} icon={<FileText color={colors.onBrandPrimary} size={18} />} onPress={() => router.push("/compliance")} style={{ marginTop: spacing.md }} />
          </Card>
        )}

        <SectionTitle>{t("auth.language")}</SectionTitle>
        <LangSwitch />

        {user.role === "ADMIN" && (
          <>
            <SectionTitle>{t("admin.settings")}</SectionTitle>
            <Card style={{ paddingVertical: 0 }}>
              <LinkRow testID="profile-admin-settings" icon={<Settings color={colors.onSurface} size={20} />} label={t("admin.settings")} onPress={() => router.push("/admin-settings")} />
              <LinkRow testID="profile-sms-logs" icon={<MessageSquare color={colors.onSurface} size={20} />} label={t("admin.smsLogs")} onPress={() => router.push("/sms-logs")} last />
            </Card>
          </>
        )}

        <SectionTitle>{t("profile.title")}</SectionTitle>
        <Field testID="profile-name-input" label={t("auth.name")} value={name} onChangeText={setName} />
        <Field testID="profile-email-input" label={`${t("auth.email")} (${t("common.optional")})`} value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
        <Button testID="profile-save-button" title={t("common.save")} variant="secondary" onPress={save} loading={saving} />
        <Button testID="profile-logout-button" title={t("profile.logout")} variant="outline" icon={<LogOut color={colors.error} size={18} />} onPress={logout} style={{ marginTop: spacing.xl }} />
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  top: { flexDirection: "row", alignItems: "center", gap: spacing.lg },
  avatar: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.brandPrimary, alignItems: "center", justifyContent: "center" },
  avatarText: { fontSize: font.xxl, color: colors.onBrandPrimary, fontWeight: "700" },
  name: { fontSize: font.xl, fontWeight: "600", color: colors.onSurface },
  sub: { fontSize: font.base, color: colors.muted },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  cardTitle: { fontSize: font.lg, fontWeight: "600", color: colors.onSurface },
  reason: { fontSize: font.base, color: colors.error, marginTop: spacing.sm, backgroundColor: colors.errorTint, padding: spacing.sm, borderRadius: radius.sm },
});
