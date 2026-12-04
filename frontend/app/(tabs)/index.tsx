import React from "react";
import { View, StyleSheet, ActivityIndicator } from "react-native";

import { useAuth } from "@/src/auth";
import { AdminHome } from "@/src/screens/AdminHome";
import { DriverHome } from "@/src/screens/DriverHome";
import { ShipperHome } from "@/src/screens/ShipperHome";
import { colors } from "@/src/theme";

export default function Home() {
  const { user, ready } = useAuth();

  // ஆத்தென்டிகேஷன் அல்லது யூசர் டேட்டா இன்னும் தயாராகவில்லை என்றால் லோடிங் காட்டவும்
  if (!ready || !user) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.brandPrimary} />
      </View>
    );
  }

  if (user.role === "ADMIN") return <AdminHome />;
  if (user.role === "DRIVER") return <DriverHome />;
  return <ShipperHome />;
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: colors.surface,
  },
});