import { useRouter } from "expo-router";
import React, { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { api } from "@/src/api";
import { colors, font, radius, spacing } from "@/src/theme";
import { useToast } from "@/src/toast";
import { Button, Field, ScreenHeader } from "@/src/ui";

export default function Forgot() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const toast = useToast();
  const [phone, setPhone] = useState("");
  const [sent, setSent] = useState(false);
  const [demo, setDemo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [loading, setLoading] = useState(false);

  const send = async () => {
    setLoading(true);
    try {
      const r = await api("/auth/send-otp", { body: { phone, purpose: "RESET" } });
      setDemo(r.demo_otp ?? null);
      setSent(true);
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setLoading(false);
    }
  };

  const reset = async () => {
    setLoading(true);
    try {
      const v = await api("/auth/verify-otp", { body: { phone, code, purpose: "RESET" } });
      await api("/auth/reset-password", { body: { phone, verification_id: v.verification_id, new_password: pw } });
      toast(t("auth.resetDone"));
      router.replace("/login");
    } catch (e: any) {
      toast(e.message, "error");
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.root}>
      <ScreenHeader back title={t("auth.resetTitle")} />
      <KeyboardAwareScrollView bottomOffset={24} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: spacing.xl, paddingBottom: insets.bottom + spacing.xl }}>
        <Field testID="forgot-phone-input" label={t("auth.phone")} value={phone} onChangeText={setPhone} keyboardType="phone-pad" editable={!sent} maxLength={14} />
        {!sent ? (
          <Button testID="forgot-send-otp-button" title={t("auth.sendOtp")} onPress={send} loading={loading} disabled={!phone} />
        ) : (
          <>
            {demo && <View style={styles.demo} testID="forgot-demo-otp-banner"><Text style={styles.demoText}>{t("auth.demoOtp", { code: demo })}</Text></View>}
            <Field testID="forgot-otp-input" label="OTP" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} />
            <Field testID="forgot-new-password-input" label={t("auth.newPassword")} value={pw} onChangeText={setPw} secureTextEntry hint={t("auth.passwordHint")} />
            <Button testID="forgot-reset-button" title={t("common.save")} onPress={reset} loading={loading} disabled={code.length < 6 || pw.length < 6} />
          </>
        )}
      </KeyboardAwareScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface },
  demo: { backgroundColor: colors.warningTint, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.lg },
  demoText: { color: colors.warningText, fontSize: font.base, fontWeight: "500" },
});
