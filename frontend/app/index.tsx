import { Image } from "expo-image";
import { useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeInDown } from "react-native-reanimated";

import { useAuth } from "@/src/auth";
import { colors, font, spacing } from "@/src/theme";

export default function Splash() {
  const { ready, user } = useAuth();
  const router = useRouter();
  const [minDone, setMinDone] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setMinDone(true), 1300);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (ready && minDone) router.replace(user ? "/(tabs)" : "/login");
  }, [ready, minDone, user, router]);

  return (
    <View style={styles.root} testID="splash-screen">
      <Animated.View entering={FadeIn.duration(500)}>
        <Image source={require("../assets/images/logo-mark.png")} style={styles.logo} contentFit="contain" />
      </Animated.View>
      <Animated.Text entering={FadeInDown.delay(250).duration(500)} style={styles.title} testID="splash-title">TryGo</Animated.Text>
      <Animated.View entering={FadeInDown.delay(450).duration(500)}>
        <Text style={styles.tag} testID="splash-tagline">Shift your Load</Text>
      </Animated.View>
      <ActivityIndicator color={colors.brandPrimary} style={{ marginTop: spacing.xxl }} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  logo: { width: 220, height: 130 },
  title: { fontSize: 48, fontWeight: "800", color: colors.onSurface, letterSpacing: 1, marginTop: spacing.lg },
  tag: { fontSize: font.xl, color: colors.brandPrimary, fontWeight: "500", marginTop: spacing.xs },
});
