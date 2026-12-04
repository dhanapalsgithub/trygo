import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { api } from "@/src/api";
import { useAuth } from "@/src/auth";
import i18n, { Lang, setLanguage } from "@/src/i18n";
import { colors, font, radius } from "@/src/theme";
import { useTranslation } from "react-i18next";

export function LangSwitch({ compact }: { compact?: boolean }) {
  const { i18n: inst } = useTranslation();
  const { user, setUser } = useAuth();
  const current = (inst.language || i18n.language) as Lang;

  const choose = async (lang: Lang) => {
    if (lang === current) return;
    await setLanguage(lang);
    
    // user மற்றும் setUser பாதுகாப்பாக உள்ளதா எனச் சரிபார்க்கவும்
    if (user && typeof setUser === "function") {
      try {
        const updatedUser = await api("/auth/me", { method: "PATCH", body: { preferred_language: lang } });
        if (updatedUser) {
          setUser(updatedUser);
        }
      } catch {
        /* language still switches locally */
      }
    }
  };

  return (
    <View style={[styles.wrap, compact && { height: 44 }]} testID="language-switcher">
      {(["en", "ta"] as Lang[]).map((l) => (
        <Pressable key={l} testID={`language-option-${l}`} onPress={() => choose(l)} style={[styles.item, current === l && styles.on]}>
          <Text style={[styles.text, current === l && styles.onText]}>{l === "en" ? "EN" : "தமிழ்"}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: "row", height: 48, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, padding: 3, backgroundColor: colors.surface },
  item: { paddingHorizontal: 12, borderRadius: radius.pill, justifyContent: "center", minWidth: 44, alignItems: "center" },
  on: { backgroundColor: colors.brandPrimary },
  text: { fontSize: font.sm, color: colors.onSurface, fontWeight: "500" },
  onText: { color: colors.onBrandPrimary },
});