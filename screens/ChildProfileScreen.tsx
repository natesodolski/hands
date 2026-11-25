import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import AppButton from '../components/AppButton';
import ChildProfileSwitcher from '../components/ChildProfileSwitcher';
import SectionCard from '../components/SectionCard';
import { useActiveChild } from '../firebase/ActiveChildContext';
import { useFirebaseEmulators } from '../firebase/emulators';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { colors, spacing, type } from '../theme';
import { profileSections } from '../utils/profileDisplay';

export default function ChildProfileScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'ChildProfile'>>();
  const { state: profile, refresh } = useActiveChild();
  const questionnaire = profile.status === 'ready' ? profile.child.questionnaire : profile.status === 'legacy' ? profile.questionnaire : null;
  const questionnaireEmpty = profile.status === 'ready' && Object.keys(profile.child.questionnaire).length === 0;

  const openQuestionnaire = (mode: 'create' | 'edit') => navigation.navigate('Questionnaire', { mode });

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.content}>
          <Text style={styles.eyebrow}>CHILD PROFILE</Text>
          <Text accessibilityRole="header" style={styles.title}>Child Profile</Text>
          <ChildProfileSwitcher />
          {route.params?.updated && profile.status === 'ready' && (
            <View style={styles.successBox}><Text accessibilityRole="alert" style={styles.success}>Child profile saved. Your current answers are shown below.</Text></View>
          )}
          {profile.status === 'loading' && <View style={styles.status}><ActivityIndicator color={colors.primary} accessibilityLabel="Loading profile" /><Text style={styles.message}>Loading your child profile…</Text></View>}
          {profile.status === 'signedOut' && <Text accessibilityRole="alert" style={styles.message}>Please sign in to view your child profile.</Text>}
          {profile.status === 'error' && <SectionCard title="Unable to load profile"><Text accessibilityRole="alert" style={styles.message}>We could not load your child profile. Check your connection and try again.</Text><AppButton label="Retry loading" onPress={() => void refresh()} style={styles.action} /></SectionCard>}
          {profile.status === 'missing' && <SectionCard title="Start your child's profile"><Text style={styles.message}>Choose how you would like to begin.</Text><AppButton label="Complete questionnaire" onPress={() => openQuestionnaire('create')} style={styles.action} /><AppButton label="Upload a PDF" variant="secondary" disabled={!useFirebaseEmulators} onPress={() => navigation.navigate('Documents')} style={styles.action} />{!useFirebaseEmulators && <Text style={styles.message}>PDF upload is available in the local development environment.</Text>}</SectionCard>}
          {questionnaire && <>
            {profile.status === 'ready' && <AppButton label="Manage Documents" variant="secondary" onPress={() => navigation.navigate('Documents')} style={styles.action} />}
            <Text style={styles.intro}>{questionnaireEmpty ? 'Your profile is ready. Add questionnaire answers anytime, or manage documents to upload a PDF in the local development environment. Search documents in the Assistant finds passages from ready PDFs.' : 'Review the information saved to your account. You can update it at any time.'}</Text>
            {!questionnaireEmpty && profileSections(questionnaire).map(section => (
              <SectionCard key={section.title} title={section.title}>
                {section.answers.map(answer => <View key={answer.label} style={styles.answerRow}><Text style={styles.answerLabel}>{answer.label}</Text><Text style={styles.answerValue}>{answer.value}</Text></View>)}
              </SectionCard>
            ))}
            <AppButton label={questionnaireEmpty ? 'Add questionnaire answers' : 'Update Child Profile'} onPress={() => openQuestionnaire('edit')} style={styles.action} />
          </>}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  scroll: { flexGrow: 1, alignItems: 'center', paddingHorizontal: spacing.xl, paddingTop: spacing.xxl, paddingBottom: spacing.xxxl },
  content: { width: '100%', maxWidth: 760 },
  eyebrow: { ...type.small, fontWeight: '700', color: colors.primary, letterSpacing: 1.2, marginBottom: spacing.sm },
  title: { ...type.title, color: colors.text, marginBottom: spacing.sm },
  intro: { ...type.body, color: colors.muted, marginBottom: spacing.xl },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xl },
  message: { ...type.body, color: colors.muted },
  action: { alignSelf: 'flex-start', marginTop: spacing.xl },
  answerRow: { paddingVertical: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  answerLabel: { ...type.small, color: colors.muted, marginBottom: spacing.xs },
  answerValue: { ...type.body, color: colors.text },
  successBox: { backgroundColor: colors.successSoft, padding: spacing.md, borderRadius: 10, marginBottom: spacing.xl },
  success: { ...type.body, color: colors.success },
});
