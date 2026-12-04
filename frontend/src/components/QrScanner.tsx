import { CameraView, useCameraPermissions } from "expo-camera";
import { X } from "lucide-react-native";
import React, { useRef } from "react";
import { Linking, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";

import { colors, font, radius, spacing } from "@/src/theme";
import { Button } from "@/src/ui";

export function QrScanner({ visible, onClose, onScanned }: { visible: boolean; onClose: () => void; onScanned: (code: string) => void }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [perm, request] = useCameraPermissions();
  const done = useRef(false);

  const blocked = perm && !perm.granted && !perm.canAskAgain;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} onShow={() => { done.current = false; }}>
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <View style={styles.bar}>
          <Text style={styles.title}>{t("docs.scanQr")}</Text>
          <Pressable testID="qr-scanner-close" onPress={onClose} hitSlop={12} style={styles.close}><X color={colors.onSurfaceInverse} size={24} /></Pressable>
        </View>
        {perm?.granted ? (
          <View style={{ flex: 1 }}>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ["qr", "code128", "code39", "ean13", "datamatrix", "pdf417"] }}
              onBarcodeScanned={({ data }) => {
                if (done.current || !data) return;
                done.current = true;
                onScanned(data.trim());
              }}
            />
            <View style={styles.frameWrap} pointerEvents="none"><View style={styles.frame} /></View>
            <Text style={[styles.help, { bottom: insets.bottom + spacing.xl }]}>{t("docs.scanning")}</Text>
          </View>
        ) : (
          <View style={styles.permBox}>
            <Text style={styles.permText}>{blocked ? t("docs.camDenied") : t("docs.camWhy")}</Text>
            {blocked ? (
              <Button testID="qr-open-settings-button" title={t("common.openSettings")} onPress={() => Linking.openSettings()} />
            ) : (
              <Button testID="qr-allow-camera-button" title={t("docs.allow")} onPress={() => request()} />
            )}
          </View>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surfaceInverse },
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: spacing.lg, height: 56 },
  title: { color: colors.onSurfaceInverse, fontSize: font.xl, fontWeight: "600" },
  close: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  frameWrap: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center" },
  frame: { width: 250, height: 250, borderWidth: 3, borderColor: colors.brand, borderRadius: radius.lg },
  help: { position: "absolute", left: spacing.xl, right: spacing.xl, textAlign: "center", color: colors.onSurfaceInverse, fontSize: font.lg },
  permBox: { flex: 1, justifyContent: "center", padding: spacing.xl, gap: spacing.lg },
  permText: { color: colors.onSurfaceInverse, fontSize: font.lg, textAlign: "center" },
});
