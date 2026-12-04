import { useRouter } from "expo-router";
import { Package, Truck } from "lucide-react-native";
import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import { LangSwitch } from "@/src/components/LangSwitch";
import i18n from "@/src/i18n";
import { colors, font, radius, spacing } from "@/src/theme";
import { useToast } from "@/src/toast";
import { Button, Field, ScreenHeader } from "@/src/ui";

type Role = "SHIPPER" | "DRIVER";

export default function Register() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const toast = useToast();
  const { signIn } = useAuth();
  const [step, setStep] = useState<"form" | "otp">("form");
  const [role, setRole] = useState<Role>("SHIPPER");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [demo, setDemo] = useState<string | null>(null);
  const [normalized, setNormalized] = useState("");
  const [loading, setLoading] = useState(false);

  const sendOtp = async () => {
    if (password.length < 6) return toast(t("auth.passwordHint"), "error");
    setLoading(true);
    try {
      const r = await api("/auth/send-otp", { body: { phone, purpose: "REGISTER" } });
      setNormalized(r.phone);
      setDemo(r.demo_otp ?? null);
      setStep("otp");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setLoading(false);
    }
  };

  const verify = async () => {
    setLoading(true);
    try {
      const v = await api("/auth/verify-otp", { body: { phone, code, purpose: "REGISTER" } });
      const res = await api("/auth/register", {
        body: { name, phone, password, role, preferred_language: i18n.language === "ta" ? "ta" : "en", verification_id: v.verification_id },
      });
      await signIn(res.token, res.user);
      router.replace(role === "DRIVER" ? "/compliance" : "/(tabs)");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader back title={step === "form" ? t("auth.register") : t("auth.otpTitle")} right={<LangSwitch compact />} />
      <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]}>
        {step === "form" ? (
          <>
            <Text style={styles.label}>{t("auth.iam")}</Text>
            <View style={styles.roles}>
              {(["SHIPPER", "DRIVER"] as Role[]).map((r) => {
                const on = role === r;
                const Icon = r === "SHIPPER" ? Package : Truck;
                return (
                  <Pressable key={r} testID={`register-role-${r.toLowerCase()}`} onPress={() => setRole(r)} style={[styles.role, on && styles.roleOn]}>
                    <Icon size={28} color={on ? colors.brandPrimary : colors.muted} />
                    <Text style={styles.roleTitle}>{t(r === "SHIPPER" ? "auth.shipper" : "auth.driver")}</Text>
                    <Text style={styles.roleSub}>{t(r === "SHIPPER" ? "auth.shipperSub" : "auth.driverSub")}</Text>
                  </Pressable>
                );
              })}
            </View>
            <Field testID="register-name-input" label={t("auth.name")} value={name} onChangeText={setName} autoCapitalize="words" />
            <Field testID="register-phone-input" label={t("auth.phone")} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="98765 43210" maxLength={14} />
            <Field testID="register-password-input" label={t("auth.password")} value={password} onChangeText={setPassword} secureTextEntry hint={t("auth.passwordHint")} />
            <Button testID="register-send-otp-button" title={t("auth.sendOtp")} onPress={sendOtp} loading={loading} disabled={name.trim().length < 2 || !phone || !password} />
            <Pressable testID="register-login-link" onPress={() => router.replace("/login")} style={styles.linkWrap}><Text style={styles.link}>{t("auth.haveAccount")}</Text></Pressable>
          </>
        ) : (
          <>
            <Text style={styles.sub}>{t("auth.otpSent", { phone: normalized })}</Text>
            {demo && (
              <View style={styles.demo} testID="register-demo-otp-banner">
                <Text style={styles.demoText}>{t("auth.demoOtp", { code: demo })}</Text>
              </View>
            )}
            <Field testID="register-otp-input" label="OTP" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} style={styles.otp} />
            <Button testID="register-verify-otp-button" title={t("auth.verifyOtp")} onPress={verify} loading={loading} disabled={code.length < 6} />
            <Button testID="register-resend-otp-button" title={t("auth.resend")} variant="ghost" onPress={sendOtp} style={{ marginTop: spacing.sm }} />
          </>
        )}
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  content: { padding: spacing.xl },
  label: { fontSize: font.base, color: colors.onSurface, fontWeight: "500", marginBottom: spacing.sm },
  roles: { flexDirection: "row", gap: spacing.md, marginBottom: spacing.xl },
  role: { flex: 1, borderWidth: 1.5, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md, gap: spacing.xs, backgroundColor: colors.surfaceSecondary },
  roleOn: { borderColor: colors.brandPrimary, backgroundColor: colors.brandTertiary },
  roleTitle: { fontSize: font.base, fontWeight: "600", color: colors.onSurface, marginTop: spacing.xs },
  roleSub: { fontSize: font.sm, color: colors.muted },
  sub: { fontSize: font.base, color: colors.muted, marginBottom: spacing.lg },
  demo: { backgroundColor: colors.warningTint, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.lg },
  demoText: { color: colors.warningText, fontSize: font.base, fontWeight: "500" },
  otp: { fontSize: font.xxl, letterSpacing: 8, textAlign: "center" },
  linkWrap: { alignItems: "center", marginTop: spacing.lg, minHeight: 44, justifyContent: "center" },
  link: { color: colors.brandPrimary, fontSize: font.base, fontWeight: "500" },
});
