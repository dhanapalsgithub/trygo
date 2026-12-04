import { Redirect, Tabs } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { House, Package, ShieldCheck, User, Wallet } from "lucide-react-native";
import React from "react";
import { Platform } from "react-native";
import { useTranslation } from "react-i18next";

import { useAuth } from "@/src/auth";
import { usesNativeTabs } from "@/src/navigation";
import { colors } from "@/src/theme";

export default function TabsLayout() {
  const { user, ready } = useAuth();
  const { t } = useTranslation();
  if (ready && !user) return <Redirect href="/login" />;
  const admin = user?.role === "ADMIN";

  if (usesNativeTabs) {
    return (
      <NativeTabs tintColor={colors.brandPrimary}>
        <NativeTabs.Trigger name="index">
          <NativeTabs.Trigger.Icon sf="house.fill" />
          <NativeTabs.Trigger.Label>{t("tabs.home")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="loads">
          <NativeTabs.Trigger.Icon sf="shippingbox.fill" />
          <NativeTabs.Trigger.Label>{admin ? t("tabs.dispatch") : t("tabs.loads")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
        {admin ? (
          <NativeTabs.Trigger name="verify">
            <NativeTabs.Trigger.Icon sf="checkmark.shield.fill" />
            <NativeTabs.Trigger.Label>{t("tabs.verify")}</NativeTabs.Trigger.Label>
          </NativeTabs.Trigger>
        ) : (
          <NativeTabs.Trigger name="wallet">
            <NativeTabs.Trigger.Icon sf="creditcard.fill" />
            <NativeTabs.Trigger.Label>{t("tabs.wallet")}</NativeTabs.Trigger.Label>
          </NativeTabs.Trigger>
        )}
        <NativeTabs.Trigger name="profile">
          <NativeTabs.Trigger.Icon sf="person.fill" />
          <NativeTabs.Trigger.Label>{t("tabs.profile")}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      </NativeTabs>
    );
  }

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.brandPrimary,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border, ...(Platform.OS === "web" ? { height: 64 } : {}) },
        tabBarItemStyle: { alignSelf: "center" },
        tabBarLabelStyle: { fontSize: 12, fontWeight: "500" },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t("tabs.home"), tabBarButtonTestID: "tab-home", tabBarIcon: ({ color }) => <House color={color} size={24} /> }} />
      <Tabs.Screen name="loads" options={{ title: admin ? t("tabs.dispatch") : t("tabs.loads"), tabBarButtonTestID: "tab-loads", tabBarIcon: ({ color }) => <Package color={color} size={24} /> }} />
      <Tabs.Screen name="verify" options={{ href: admin ? undefined : null, title: t("tabs.verify"), tabBarButtonTestID: "tab-verify", tabBarIcon: ({ color }) => <ShieldCheck color={color} size={24} /> }} />
      <Tabs.Screen name="wallet" options={{ href: admin ? null : undefined, title: t("tabs.wallet"), tabBarButtonTestID: "tab-wallet", tabBarIcon: ({ color }) => <Wallet color={color} size={24} /> }} />
      <Tabs.Screen name="profile" options={{ title: t("tabs.profile"), tabBarButtonTestID: "tab-profile", tabBarIcon: ({ color }) => <User color={color} size={24} /> }} />
    </Tabs>
  );
}
