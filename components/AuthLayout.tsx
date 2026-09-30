import React, { type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors, radius, spacing, type } from '../theme';

export default function AuthLayout({ title, introduction, children }: { title: string; introduction: string; children: ReactNode }) {
  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.content}>
            <View style={styles.brand}>
              <View style={styles.mark}><Text style={styles.markText}>H</Text></View>
              <Text style={styles.brandName}>hands</Text>
            </View>
            <View style={styles.card}>
              <Text style={styles.title}>{title}</Text>
              <Text style={styles.introduction}>{introduction}</Text>
              {children}
            </View>
            <Text style={styles.footer}>Support for the moments that matter.</Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  scroll: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: spacing.xl },
  content: { width: '100%', maxWidth: 460 },
  brand: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: spacing.xxl },
  mark: { width: 46, height: 46, backgroundColor: colors.primary, borderRadius: 15, alignItems: 'center', justifyContent: 'center', marginRight: spacing.md },
  markText: { color: colors.surface, fontSize: 28, lineHeight: 34, fontWeight: '700' },
  brandName: { color: colors.primary, fontSize: 32, lineHeight: 39, fontWeight: '700', letterSpacing: -1 },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: spacing.xl },
  title: { ...type.title, color: colors.text, marginBottom: spacing.sm },
  introduction: { ...type.body, color: colors.muted, marginBottom: spacing.xl },
  footer: { ...type.small, color: colors.muted, textAlign: 'center', marginTop: spacing.xl },
});
