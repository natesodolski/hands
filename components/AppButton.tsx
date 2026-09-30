import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';

import { colors, radius, spacing, type } from '../theme';

type Props = {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'text';
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
};

export default function AppButton({ label, onPress, variant = 'primary', disabled = false, loading = false, style, accessibilityLabel }: Props) {
  const unavailable = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || label}
      accessibilityState={{ disabled: unavailable, busy: loading }}
      disabled={unavailable}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        variant === 'primary' ? styles.primary : variant === 'secondary' ? styles.secondary : styles.textButton,
        pressed && !unavailable && (variant === 'primary' ? styles.primaryPressed : styles.pressed),
        unavailable && styles.disabled,
        style,
      ]}
    >
      {loading && <ActivityIndicator size="small" color={variant === 'primary' ? colors.surface : colors.primary} style={styles.spinner} />}
      <Text style={[styles.label, variant === 'primary' ? styles.primaryLabel : styles.secondaryLabel]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { minHeight: 48, paddingVertical: spacing.md, paddingHorizontal: spacing.xl, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', flexDirection: 'row' },
  primary: { backgroundColor: colors.primary },
  primaryPressed: { backgroundColor: colors.primaryPressed },
  secondary: { backgroundColor: colors.surface, borderColor: colors.primary, borderWidth: 1 },
  textButton: { backgroundColor: 'transparent' },
  pressed: { backgroundColor: colors.primarySoft },
  disabled: { opacity: 0.55 },
  label: { ...type.label, textAlign: 'center' },
  primaryLabel: { color: colors.surface },
  secondaryLabel: { color: colors.primary },
  spinner: { marginRight: spacing.sm },
});
