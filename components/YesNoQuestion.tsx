import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radius, spacing, type } from '../theme';

export default function YesNoQuestion({ label, value, onChange }: { label: string; value: boolean | null; onChange: (value: boolean) => void }) {
  return (
    <View style={styles.group}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {([true, false] as const).map(option => {
          const selected = value === option;
          const answer = option ? 'Yes' : 'No';
          return (
            <Pressable
              key={answer}
              accessibilityRole="radio"
              accessibilityLabel={answer}
              accessibilityState={{ selected }}
              onPress={() => onChange(option)}
              style={({ pressed }) => [styles.choice, selected && styles.selected, pressed && styles.pressed]}
            >
              <Text style={[styles.choiceText, selected && styles.selectedText]}>{selected ? '✓ ' : ''}{answer}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { marginBottom: spacing.lg },
  label: { ...type.label, color: colors.text, marginBottom: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.md },
  choice: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1 },
  selected: { backgroundColor: colors.primarySoft, borderColor: colors.primary, borderWidth: 2 },
  pressed: { opacity: 0.8 },
  choiceText: { ...type.label, color: colors.text },
  selectedText: { color: colors.primary, fontWeight: '700' },
});
