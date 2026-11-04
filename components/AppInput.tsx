import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

import { colors, radius, spacing, type } from '../theme';

type Props = TextInputProps & {
  label: string;
  hint?: string;
  error?: string;
  rightActionLabel?: string;
  onRightAction?: () => void;
};

export default function AppInput({ label, hint, error, rightActionLabel, onRightAction, style, ...inputProps }: Props) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <View style={[styles.inputRow, error && styles.inputError]}>
        <TextInput
          {...inputProps}
          accessibilityLabel={inputProps.accessibilityLabel || label}
          placeholderTextColor={colors.muted}
          selectionColor={colors.primary}
          style={[styles.input, style]}
        />
        {rightActionLabel && onRightAction && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={rightActionLabel}
            onPress={onRightAction}
            style={styles.rightAction}
          >
            <Text style={styles.rightActionText}>{rightActionLabel}</Text>
          </Pressable>
        )}
      </View>
      {hint && <Text style={styles.hint}>{hint}</Text>}
      {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { marginBottom: spacing.lg },
  label: { ...type.label, color: colors.text, marginBottom: spacing.sm },
  inputRow: { minHeight: 50, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm },
  inputError: { borderColor: colors.error },
  input: { flex: 1, minHeight: 48, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, color: colors.text, ...type.body },
  rightAction: { minWidth: 60, minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md },
  rightActionText: { ...type.label, color: colors.primary },
  hint: { ...type.small, color: colors.muted, marginTop: spacing.xs },
  error: { ...type.small, color: colors.error, marginTop: spacing.xs },
});
