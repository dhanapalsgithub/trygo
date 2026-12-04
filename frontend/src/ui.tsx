import { useRouter } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import React from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  View,
  ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { colors, font, radius, spacing } from "@/src/theme";

type BtnVariant = "primary" | "secondary" | "outline" | "danger" | "ghost" | "success";

export function Button({
  title, onPress, variant = "primary", loading, disabled, icon, testID, style, size = "lg",
}: {
  title: string; onPress?: () => void; variant?: BtnVariant; loading?: boolean; disabled?: boolean;
  icon?: React.ReactNode; testID?: string; style?: ViewStyle; size?: "md" | "lg";
}) {
  const v = btnStyles[variant];
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        s.btn, size === "md" && s.btnMd, v.box, (disabled || loading) && s.disabled,
        pressed && { transform: [{ scale: 0.98 }], opacity: 0.9 }, style,
      ]}
    >
      {loading ? <ActivityIndicator color={v.text.color} /> : (
        <View style={s.btnRow}>
          {icon}
          <Text style={[s.btnText, size === "md" && { fontSize: font.base }, v.text]} numberOfLines={1}>{title}</Text>
        </View>
      )}
    </Pressable>
  );
}

const btnStyles: Record<BtnVariant, { box: ViewStyle; text: { color: string } }> = {
  primary: { box: { backgroundColor: colors.brandPrimary }, text: { color: colors.onBrandPrimary } },
  secondary: { box: { backgroundColor: colors.brandTertiary }, text: { color: colors.onBrandTertiary } },
  outline: { box: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.borderStrong }, text: { color: colors.onSurface } },
  danger: { box: { backgroundColor: colors.error }, text: { color: colors.onError } },
  success: { box: { backgroundColor: colors.success }, text: { color: colors.onSuccess } },
  ghost: { box: { backgroundColor: "transparent" }, text: { color: colors.brandPrimary } },
};

export function Card({ children, style, testID }: { children: React.ReactNode; style?: ViewStyle | ViewStyle[]; testID?: string }) {
  return <View testID={testID} style={[s.card, style as ViewStyle]}>{children}</View>;
}

type Tone = "brand" | "success" | "warning" | "error" | "info" | "neutral";
const toneMap: Record<Tone, { bg: string; fg: string }> = {
  brand: { bg: colors.brandTertiary, fg: colors.onBrandTertiary },
  success: { bg: colors.successTint, fg: colors.success },
  warning: { bg: colors.warningTint, fg: colors.warningText },
  error: { bg: colors.errorTint, fg: colors.error },
  info: { bg: colors.infoTint, fg: colors.info },
  neutral: { bg: colors.surfaceTertiary, fg: colors.onSurfaceTertiary },
};

export function Badge({ label, tone = "brand", testID }: { label: string; tone?: Tone; testID?: string }) {
  const t = toneMap[tone];
  return (
    <View testID={testID} style={[s.badge, { backgroundColor: t.bg }]}>
      <Text style={[s.badgeText, { color: t.fg }]} numberOfLines={1}>{label}</Text>
    </View>
  );
}

export const statusTone = (st: string): Tone =>
  ({ PENDING_ADMIN: "warning", LIVE_MARKETPLACE: "brand", ASSIGNED: "info", IN_TRANSIT: "info", DELIVERED: "success", CANCELLED: "neutral",
    VERIFIED: "success", PENDING: "warning", REJECTED: "error", NOT_SUBMITTED: "neutral" } as Record<string, Tone>)[st] ?? "neutral";

export function Field({ label, hint, error, testID, style, ...props }: TextInputProps & { label: string; hint?: string; error?: string; testID?: string }) {
  return (
    <View style={s.field}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        testID={testID}
        placeholderTextColor={colors.muted}
        style={[s.input, error ? { borderColor: colors.error } : null, style]}
        {...props}
      />
      {error ? <Text style={s.errorText}>{error}</Text> : hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  );
}

export function ScreenHeader({ title, subtitle, back, right, testID }: { title: string; subtitle?: string; back?: boolean; right?: React.ReactNode; testID?: string }) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  return (
    <View testID={testID} style={[s.header, { paddingTop: insets.top + spacing.sm }]}>
      {back && (
        <Pressable testID="header-back-button" hitSlop={12} onPress={() => (router.canGoBack() ? router.back() : router.replace("/(tabs)"))} style={s.backBtn}>
          <ChevronLeft color={colors.onSurface} size={26} />
        </Pressable>
      )}
      <View style={{ flex: 1 }}>
        <Text style={s.headerTitle} numberOfLines={1}>{title}</Text>
        {subtitle ? <Text style={s.headerSub} numberOfLines={1}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
}

export function Segmented<T extends string>({ options, value, onChange, testID }: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; testID?: string }) {
  return (
    <View testID={testID} style={s.seg}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable key={o.value} testID={`${testID}-${o.value}`} onPress={() => onChange(o.value)} style={[s.segItem, on && s.segOn]}>
            <Text style={[s.segText, on && { color: colors.onSurface }]} numberOfLines={1}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Chips<T extends string>({ options, value, onChange, testID }: { options: { value: T; label: string }[]; value: T | null; onChange: (v: T) => void; testID?: string }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chipRow} style={{ flexGrow: 0 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable key={o.value} testID={`${testID}-${o.value}`} onPress={() => onChange(o.value)} style={[s.chip, on && s.chipOn]}>
            <Text style={[s.chipText, on && { color: colors.onBrandTertiary }]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

export function Empty({ title, sub, icon, action }: { title: string; sub?: string; icon?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <View style={s.empty} testID="empty-state">
      {icon}
      <Text style={s.emptyTitle}>{title}</Text>
      {sub ? <Text style={s.emptySub}>{sub}</Text> : null}
      {action}
    </View>
  );
}

export function Loading() {
  return (
    <View style={s.loading} testID="loading-indicator">
      <ActivityIndicator color={colors.brandPrimary} size="large" />
    </View>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <View style={s.empty} testID="error-state">
      <Text style={s.emptyTitle}>{message}</Text>
      <Button title="Retry" variant="outline" size="md" onPress={onRetry} testID="error-retry-button" style={{ marginTop: spacing.md, alignSelf: "center", paddingHorizontal: spacing.xl }} />
    </View>
  );
}

export function SectionTitle({ children, right }: { children: string; right?: React.ReactNode }) {
  return (
    <View style={s.sectionRow}>
      <Text style={s.section}>{children}</Text>
      {right}
    </View>
  );
}

export function Row({ label, value, testID, strong }: { label: string; value: string; testID?: string; strong?: boolean }) {
  return (
    <View style={s.kv}>
      <Text style={s.kvLabel}>{label}</Text>
      <Text testID={testID} style={[s.kvValue, strong && { fontSize: font.lg, color: colors.brandPrimary }]}>{value}</Text>
    </View>
  );
}

/** Bottom sheet built on Modal; mounted above tabs so nothing overlaps it. */
export function Sheet({ visible, onClose, title, children, testID }: { visible: boolean; onClose: () => void; title: string; children: React.ReactNode; testID?: string }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={s.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} testID={`${testID}-backdrop`} />
        <View testID={testID} style={[s.sheet, { paddingBottom: insets.bottom + spacing.lg }]}>
          <View style={s.grabber} />
          <Text style={s.sheetTitle}>{title}</Text>
          {children}
        </View>
      </View>
    </Modal>
  );
}

export const s = StyleSheet.create({
  btn: { minHeight: 52, borderRadius: radius.md, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.lg },
  btnMd: { minHeight: 44 },
  btnRow: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  btnText: { fontSize: font.lg, fontWeight: "600" },
  disabled: { opacity: 0.5 },
  card: { backgroundColor: colors.surfaceSecondary, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.lg },
  badge: { alignSelf: "flex-start", borderRadius: radius.pill, paddingHorizontal: spacing.sm + 2, paddingVertical: 3 },
  badgeText: { fontSize: font.sm, fontWeight: "500" },
  field: { marginBottom: spacing.lg },
  label: { fontSize: font.base, color: colors.onSurface, marginBottom: spacing.xs + 2, fontWeight: "500" },
  input: { minHeight: 50, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, fontSize: font.lg, color: colors.onSurface, backgroundColor: colors.surface },
  hint: { fontSize: font.sm, color: colors.muted, marginTop: spacing.xs },
  errorText: { fontSize: font.sm, color: colors.error, marginTop: spacing.xs },
  header: { flexDirection: "row", alignItems: "center", paddingHorizontal: spacing.lg, paddingBottom: spacing.md, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border, gap: spacing.sm },
  backBtn: { width: 36, height: 44, justifyContent: "center", marginLeft: -spacing.sm },
  headerTitle: { fontSize: font.xl, fontWeight: "600", color: colors.onSurface },
  headerSub: { fontSize: font.sm, color: colors.muted, marginTop: 2 },
  seg: { flexDirection: "row", backgroundColor: colors.surfaceTertiary, borderRadius: radius.md, padding: 4 },
  segItem: { flex: 1, height: 36, borderRadius: radius.sm + 2, alignItems: "center", justifyContent: "center" },
  segOn: { backgroundColor: colors.surface, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 4, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  segText: { fontSize: font.base, color: colors.muted, fontWeight: "500" },
  chipRow: { gap: spacing.sm, paddingVertical: spacing.xs },
  chip: { height: 36, flexShrink: 0, paddingHorizontal: spacing.md, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, justifyContent: "center" },
  chipOn: { backgroundColor: colors.brandTertiary, borderColor: colors.brandPrimary },
  chipText: { fontSize: font.base, color: colors.onSurface },
  empty: { alignItems: "center", paddingVertical: spacing.xxxl, paddingHorizontal: spacing.xl, gap: spacing.sm },
  emptyTitle: { fontSize: font.lg, color: colors.onSurface, textAlign: "center", fontWeight: "500" },
  emptySub: { fontSize: font.base, color: colors.muted, textAlign: "center" },
  loading: { paddingVertical: spacing.xxxl, alignItems: "center" },
  sectionRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: spacing.xl, marginBottom: spacing.md },
  section: { fontSize: font.lg, fontWeight: "600", color: colors.onSurface },
  kv: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: spacing.sm, gap: spacing.md },
  kvLabel: { fontSize: font.base, color: colors.muted },
  kvValue: { fontSize: font.base, color: colors.onSurface, fontWeight: "500", flexShrink: 1, textAlign: "right" },
  overlay: { flex: 1, backgroundColor: colors.overlay, justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, paddingHorizontal: spacing.lg, paddingTop: spacing.sm, maxHeight: "88%" },
  grabber: { width: 40, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong, alignSelf: "center", marginBottom: spacing.md },
  sheetTitle: { fontSize: font.xl, fontWeight: "600", color: colors.onSurface, marginBottom: spacing.lg },
  screen: { flex: 1, backgroundColor: colors.surface },
  muted: { fontSize: font.base, color: colors.muted },
  body: { fontSize: font.base, color: colors.onSurface },
});
