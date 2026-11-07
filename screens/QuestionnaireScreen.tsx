import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { getAuth } from 'firebase/auth';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import AppButton from '../components/AppButton';
import AppInput from '../components/AppInput';
import SectionCard from '../components/SectionCard';
import YesNoQuestion from '../components/YesNoQuestion';
import { useActiveChild } from '../firebase/ActiveChildContext';
import { createChildProfile, migrateLegacyQuestionnaire, updateChildQuestionnaire } from '../firebase/childProfiles';
import { firebaseApp } from '../firebase/firebaseConfig';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { colors, spacing, type } from '../theme';
import { buildQuestionnaireData, type QuestionnaireDraft } from '../utils/onboarding';
import { draftFromQuestionnaire, emptyQuestionnaireDraft } from '../utils/questionnaireDraft';

const steps = ['About your child', 'Communication and senses', 'Daily life', 'Health', 'Review'];

function ReviewRow({ label, value }: { label: string; value: string }) {
  return <View style={styles.reviewRow}><Text style={styles.reviewLabel}>{label}</Text><Text style={styles.reviewValue}>{value.trim() || 'Not provided'}</Text></View>;
}

function yesNo(value: boolean | null) { return value === null ? 'Not answered' : value ? 'Yes' : 'No'; }

export default function QuestionnaireScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'Questionnaire'>>();
  const editing = route.params?.mode === 'edit';
  const { state: childState, refresh } = useActiveChild();
  const uid = getAuth(firebaseApp).currentUser?.uid;
  const [draft, setDraft] = useState<QuestionnaireDraft>({ ...emptyQuestionnaireDraft });
  const [step, setStep] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const savingRef = useRef(false);
  const scrollRef = useRef<ScrollView>(null);

  useEffect(() => {
    if (!uid || childState.status === 'signedOut') { setLoadError('Please sign in again before editing the child profile.'); return; }
    if (childState.status === 'loading') return;
    if (childState.status === 'error') { setLoadError('We could not load the saved profile. Check your connection and retry before editing.'); return; }
    setLoadError('');
    if (editing && childState.status === 'missing') setLoadError('There is no saved child profile to update. Return to Child Profile to create one.');
    else if (!editing && childState.status !== 'missing') setLoadError('A child profile already exists. Return to Child Profile to update it.');
    else if (editing && childState.status === 'ready') setDraft(draftFromQuestionnaire(childState.child.questionnaire));
    else if (editing && childState.status === 'legacy') setDraft(draftFromQuestionnaire(childState.questionnaire));
  }, [uid, childState, editing]);

  useEffect(() => { scrollRef.current?.scrollTo({ y: 0, animated: false }); }, [step]);

  const update = (field: keyof QuestionnaireDraft, value: string | boolean | null) => {
    setDraft(previous => ({ ...previous, [field]: value }));
    setSaveError('');
  };

  const handleSubmit = async () => {
    if (savingRef.current) return;
    if (editing ? childState.status !== 'ready' && childState.status !== 'legacy' : childState.status !== 'missing') {
      setSaveError('Reload the child profile before saving.');
      return;
    }
    const user = getAuth(firebaseApp).currentUser;
    if (!user || user.uid !== uid) { setSaveError('Please sign in again before saving the child profile.'); return; }
    savingRef.current = true;
    setSaving(true);
    setSaveError('');
    try {
      const data = buildQuestionnaireData(draft);
      if (editing) {
        const childId = childState.status === 'ready' ? childState.child.id :
          childState.status === 'legacy' ? await migrateLegacyQuestionnaire() : null;
        if (!childId) throw new Error('Profile unavailable.');
        if (getAuth(firebaseApp).currentUser?.uid !== uid) throw new Error('Account changed.');
        await updateChildQuestionnaire(childId, data);
      } else {
        await createChildProfile(data);
      }
      if (getAuth(firebaseApp).currentUser?.uid !== uid) throw new Error('Account changed.');
      await refresh();
      navigation.popTo('ChildProfile', { updated: true });
    } catch {
      setSaveError('Could not save the child profile. Check your connection and try again. Your answers are still here.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const renderStep = () => {
    switch (step) {
      case 0: return (
        <SectionCard title="About your child">
          <AppInput label="Child's age" placeholder="Enter age" value={draft.childAge} onChangeText={value => update('childAge', value)} keyboardType="numeric" />
          <AppInput label="Height (optional)" placeholder="For example, 120 cm or 4 ft" value={draft.height} onChangeText={value => update('height', value)} />
          <AppInput label="Weight (optional)" placeholder="For example, 25 kg or 55 lb" value={draft.weight} onChangeText={value => update('weight', value)} />
          <AppInput label="Age at diagnosis, if applicable" placeholder="Enter age" value={draft.diagnosisAge} onChangeText={value => update('diagnosisAge', value)} keyboardType="numeric" />
        </SectionCard>
      );
      case 1: return (
        <SectionCard title="Communication and senses">
          <YesNoQuestion label="Does your child have sensory sensitivities?" value={draft.hasSensoryIssues} onChange={value => update('hasSensoryIssues', value)} />
          {draft.hasSensoryIssues && <AppInput label="Sensory details" hint="For example, sounds, lights, or textures." placeholder="What would be helpful to know?" value={draft.sensoryDetails} onChangeText={value => update('sensoryDetails', value)} multiline style={styles.longInput} />}
          <YesNoQuestion label="Does your child experience difficulties with spoken communication?" value={draft.verbal} onChange={value => update('verbal', value)} />
          {draft.verbal && <AppInput label="Communication details" placeholder="How does your child communicate?" value={draft.verbalDetails} onChangeText={value => update('verbalDetails', value)} multiline style={styles.longInput} />}
          <AppInput label="Stims or repetitive behaviors you would like us to know about" placeholder="Share what feels helpful" value={draft.quirkyBehaviors} onChangeText={value => update('quirkyBehaviors', value)} multiline style={styles.longInput} />
        </SectionCard>
      );
      case 2: return (
        <SectionCard title="Daily life">
          <AppInput label="Sleep patterns" placeholder="What are nights and rest like?" value={draft.sleepingPatterns} onChangeText={value => update('sleepingPatterns', value)} multiline style={styles.longInput} />
          <YesNoQuestion label="Does your child experience difficulties with emotional regulation or impulse control?" value={draft.behavior} onChange={value => update('behavior', value)} />
          {draft.behavior && <AppInput label="Regulation details" placeholder="What situations or supports would be helpful to know about?" value={draft.behaviorDetails} onChangeText={value => update('behaviorDetails', value)} multiline style={styles.longInput} />}
          <AppInput label="Hygiene and daily care" placeholder="Is there anything helpful to know?" value={draft.hygiene} onChangeText={value => update('hygiene', value)} multiline style={styles.longInput} />
        </SectionCard>
      );
      case 3: return (
        <SectionCard title="Health">
          <YesNoQuestion label="Does your child take medication?" value={draft.medication} onChange={value => update('medication', value)} />
          {draft.medication && <AppInput label="Medication details" placeholder="Share what feels relevant" value={draft.medicationDetails} onChangeText={value => update('medicationDetails', value)} multiline style={styles.longInput} />}
          <YesNoQuestion label="Does your child have epilepsy?" value={draft.medicalIssues} onChange={value => update('medicalIssues', value)} />
          <AppInput label="Other medical information" placeholder="Share any other information you would like us to know" value={draft.medicalIssuesDetails} onChangeText={value => update('medicalIssuesDetails', value)} multiline style={styles.longInput} />
        </SectionCard>
      );
      default: return (
        <>
          <SectionCard title="Review your answers">
            <Text style={styles.reviewIntro}>Check what you have shared. You can go back to make changes before saving.</Text>
            <ReviewRow label="Child's age" value={draft.childAge} />
            <ReviewRow label="Height" value={draft.height} />
            <ReviewRow label="Weight" value={draft.weight} />
            <ReviewRow label="Age at diagnosis" value={draft.diagnosisAge} />
            <ReviewRow label="Sensory sensitivities" value={yesNo(draft.hasSensoryIssues)} />
            {draft.hasSensoryIssues && <ReviewRow label="Sensory details" value={draft.sensoryDetails} />}
            <ReviewRow label="Spoken communication difficulties" value={yesNo(draft.verbal)} />
            {draft.verbal && <ReviewRow label="Communication details" value={draft.verbalDetails} />}
            <ReviewRow label="Stims or repetitive behaviors" value={draft.quirkyBehaviors} />
            <ReviewRow label="Sleep patterns" value={draft.sleepingPatterns} />
            <ReviewRow label="Regulation difficulties" value={yesNo(draft.behavior)} />
            {draft.behavior && <ReviewRow label="Regulation details" value={draft.behaviorDetails} />}
            <ReviewRow label="Hygiene and daily care" value={draft.hygiene} />
            <ReviewRow label="Takes medication" value={yesNo(draft.medication)} />
            {draft.medication && <ReviewRow label="Medication details" value={draft.medicationDetails} />}
            <ReviewRow label="Epilepsy" value={yesNo(draft.medicalIssues)} />
            <ReviewRow label="Other medical information" value={draft.medicalIssuesDetails} />
          </SectionCard>
        </>
      );
    }
  };

  if (childState.status === 'loading' || loadError) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['bottom']}>
        <View style={styles.center}>
          {childState.status === 'loading' ? <><ActivityIndicator size="large" color={colors.primary} /><Text style={styles.subtitle}>Loading your child profile…</Text></> : (
            <View style={styles.successCard}>
              <Text accessibilityRole="alert" style={styles.error}>{loadError}</Text>
              <AppButton label="Retry loading" onPress={() => void refresh()} style={styles.retryAction} />
              <AppButton label="Return home" variant="text" onPress={() => navigation.goBack()} />
            </View>
          )}
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView ref={scrollRef} contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.content}>
            <Text style={styles.eyebrow}>CHILD PROFILE</Text>
            <Text style={styles.title}>{editing ? 'Update your child profile' : 'Tell us about your child'}</Text>
            <Text style={styles.subtitle}>Share only what feels useful. Every question is optional, and you can update your answers later.</Text>
            <View accessibilityRole="progressbar" accessibilityLabel="Questionnaire progress" accessibilityValue={{ min: 1, max: steps.length, now: step + 1 }} style={styles.progressRow}>
              {steps.map((name, index) => <View key={name} style={[styles.progressSegment, index <= step && styles.progressComplete]} />)}
            </View>
            <Text style={styles.stepLabel}>Step {step + 1} of {steps.length} · {steps[step]}</Text>
            {renderStep()}
            {!!saveError && <View style={styles.errorBox}><Text accessibilityRole="alert" style={styles.error}>{saveError}</Text></View>}
            <View style={styles.actions}>
              {step > 0 && <AppButton label="Back" variant="secondary" disabled={saving} onPress={() => setStep(value => value - 1)} style={styles.action} />}
              <AppButton label={step === steps.length - 1 ? editing ? 'Save Profile Changes' : 'Save profile' : 'Continue'} loading={saving} onPress={() => step === steps.length - 1 ? void handleSubmit() : setStep(value => value + 1)} style={styles.action} />
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  scroll: { flexGrow: 1, alignItems: 'center', paddingHorizontal: spacing.xl, paddingTop: spacing.xxl, paddingBottom: spacing.xxxl },
  content: { width: '100%', maxWidth: 760 },
  eyebrow: { ...type.small, fontWeight: '700', color: colors.primary, letterSpacing: 1.2, marginBottom: spacing.sm },
  title: { ...type.title, color: colors.text, marginBottom: spacing.sm },
  subtitle: { ...type.body, color: colors.muted, marginBottom: spacing.xl },
  progressRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.sm },
  progressSegment: { flex: 1, height: 7, borderRadius: 7, backgroundColor: colors.border },
  progressComplete: { backgroundColor: colors.primary },
  stepLabel: { ...type.small, color: colors.muted, marginBottom: spacing.xl },
  longInput: { minHeight: 92, textAlignVertical: 'top' },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.md },
  action: { minWidth: 132 },
  reviewIntro: { ...type.body, color: colors.muted, marginBottom: spacing.lg },
  reviewRow: { paddingVertical: spacing.md, borderTopWidth: 1, borderTopColor: colors.border },
  reviewLabel: { ...type.small, color: colors.muted, marginBottom: spacing.xs },
  reviewValue: { ...type.body, color: colors.text },
  errorBox: { backgroundColor: colors.errorSoft, borderRadius: 10, padding: spacing.md, marginBottom: spacing.lg },
  error: { ...type.body, color: colors.error },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: spacing.xl },
  successCard: { width: '100%', maxWidth: 480, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 20, padding: spacing.xl },
  retryAction: { marginTop: spacing.xl },
});
