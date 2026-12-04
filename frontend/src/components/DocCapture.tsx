import * as ImagePicker from "expo-image-picker";
import React, { useCallback, useState } from "react";
import { Linking, Text } from "react-native";
import { useTranslation } from "react-i18next";

import { BASE, getToken } from "@/src/api";
import { colors, spacing } from "@/src/theme";
import { Button, Sheet, s } from "@/src/ui";
import { uploadForm } from "@/src/utils/upload";

type Source = "camera" | "library";

/** Capture (camera, cropped to edges) or pick a document and upload it. Returns stored file URL. */
export function useDocCapture() {
  const { t } = useTranslation();
  const [sheet, setSheet] = useState<null | { blocked: boolean; resolve: (ok: boolean) => void }>(null);

  const ensureCamera = useCallback(async (): Promise<boolean> => {
    const cur = await ImagePicker.getCameraPermissionsAsync();
    if (cur.granted) return true;
    // pre-permission explanation, or settings redirect when the OS won't ask again
    const proceed = await new Promise<boolean>((resolve) => setSheet({ blocked: !cur.canAskAgain && cur.status === "denied", resolve }));
    if (!proceed) return false;
    const res = await ImagePicker.requestCameraPermissionsAsync();
    if (!res.granted && !res.canAskAgain) {
      await new Promise<boolean>((resolve) => setSheet({ blocked: true, resolve }));
    }
    return res.granted;
  }, []);

  const capture = useCallback(async (source: Source): Promise<string | null> => {
    if (source === "camera" && !(await ensureCamera())) return null;
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], allowsEditing: true, quality: 0.85 };
    const result = source === "camera" ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (result.canceled || !result.assets?.[0]) return null;
    const asset = result.assets[0];
    const token = await getToken();
    const res = await uploadForm(`${BASE}/api/files/upload`, {
      headers: { Authorization: `Bearer ${token}` },
      files: { file: { uri: asset.uri, name: asset.fileName ?? "document.jpg", mimeType: asset.mimeType ?? "image/jpeg" } },
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.detail || "Upload failed");
    return data.url as string;
  }, [ensureCamera]);

  const close = (ok: boolean) => {
    sheet?.resolve(ok);
    setSheet(null);
  };

  const permissionSheet = (
    <Sheet visible={!!sheet} onClose={() => close(false)} title={t("docs.camTitle")} testID="camera-permission-sheet">
      <Text style={[s.body, { marginBottom: spacing.lg, color: colors.onSurfaceTertiary }]}>{sheet?.blocked ? t("docs.camDenied") : t("docs.camWhy")}</Text>
      {sheet?.blocked ? (
        <Button testID="camera-open-settings-button" title={t("common.openSettings")} onPress={() => { Linking.openSettings(); close(false); }} />
      ) : (
        <Button testID="camera-allow-button" title={t("docs.allow")} onPress={() => close(true)} />
      )}
      <Button testID="camera-permission-cancel" title={t("common.cancel")} variant="ghost" onPress={() => close(false)} style={{ marginTop: spacing.sm }} />
    </Sheet>
  );

  return { capture, permissionSheet };
}
