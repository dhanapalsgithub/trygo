import { Image } from "expo-image";
import { useRouter } from "expo-router";
import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { LangSwitch } from "@/src/components/LangSwitch";
import { colors, font, spacing } from "@/src/theme";
import { useToast } from "@/src/toast";
import { Button, Field } from "@/src/ui";

export default function Login() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const toast = useToast();
  const { signIn } = useAuth();
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    setLoading(true);
    try {
      const res = await api("/auth/login", { body: { phone, password } });
      await signIn(res.token, res.user);
      router.replace("/(tabs)");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.root}>
      <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.md, paddingBottom: insets.bottom + spacing.xl }]}>
        <View style={styles.topRow}><LangSwitch /></View>
        <View style={styles.brand}>
          <Image source={require("../assets/images/logo-mark.png")} style={styles.logo} contentFit="contain" />
          <Text style={styles.app}>TryGo</Text>
          <Text style={styles.tag}>{t("common.tagline")}</Text>
        </View>
        <Text style={styles.h1}>{t("auth.welcome")}</Text>
        <Text style={styles.sub}>{t("auth.loginSub")}</Text>
        <Field testID="login-phone-input" label={t("auth.phone")} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="98765 43210" maxLength={14} autoComplete="tel" />
        <Field testID="login-password-input" label={t("auth.password")} value={password} onChangeText={setPassword} secureTextEntry placeholder="••••••" onSubmitEditing={submit} />
        <Pressable testID="login-forgot-link" onPress={() => router.push("/forgot")} style={styles.forgot}><Text style={styles.link}>{t("auth.forgot")}</Text></Pressable>
        <Button testID="login-submit-button" title={t("auth.login")} onPress={submit} loading={loading} disabled={!phone || !password} />
        <View style={styles.newRow}>
          <Text style={styles.sub}>{t("auth.newHere")}</Text>
          <Button testID="login-create-account-button" title={t("auth.createAccount")} variant="outline" onPress={() => router.push("/register")} style={{ marginTop: spacing.sm }} />
        </View>
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { paddingHorizontal: spacing.xl },
  topRow: { alignItems: "flex-end" },
  brand: { alignItems: "center", marginTop: spacing.lg, marginBottom: spacing.xl },
  logo: { width: 150, height: 88 },
  app: { fontSize: 36, fontWeight: "800", color: colors.onSurface, marginTop: spacing.sm },
  tag: { fontSize: font.lg, color: colors.brandPrimary, fontWeight: "500" },
  h1: { fontSize: font.xxl, fontWeight: "600", color: colors.onSurface },
  sub: { fontSize: font.base, color: colors.muted, marginTop: spacing.xs, marginBottom: spacing.lg },
  forgot: { alignSelf: "flex-end", marginTop: -spacing.sm, marginBottom: spacing.lg, minHeight: 44, paddingHorizontal: spacing.xs, justifyContent: "center" },
  link: { color: colors.brandPrimary, fontSize: font.base, fontWeight: "500" },
  newRow: { marginTop: spacing.xl },
});
