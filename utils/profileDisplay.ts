import { draftFromQuestionnaire } from './questionnaireDraft';
import type { QuestionnaireDraft } from './onboarding';

export type ProfileAnswer = { label: string; value: string };
export type ProfileSection = { title: string; answers: ProfileAnswer[] };

export function isQuestionnaire(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function profileSections(value: Record<string, unknown>): ProfileSection[] {
  const draft = draftFromQuestionnaire(value);
  const text = (field: keyof QuestionnaireDraft, rawField: string = field): string => {
    const raw = value[rawField];
    const answer = Array.isArray(raw)
      ? raw.filter(item => typeof item === 'string' || typeof item === 'number').map(String).join(', ')
      : draft[field];
    return typeof answer === 'string' && answer.trim() ? answer.trim() : 'Not provided';
  };
  const yesNo = (answer: boolean | null) => answer === null ? 'Not provided' : answer ? 'Yes' : 'No';

  return [
    { title: 'Basic information', answers: [
      { label: "Child's age", value: text('childAge') },
      { label: 'Height', value: text('height') },
      { label: 'Weight', value: text('weight') },
    ] },
    { title: 'Diagnosis', answers: [
      { label: 'Age at diagnosis', value: text('diagnosisAge') },
    ] },
    { title: 'Communication', answers: [
      { label: 'Spoken communication difficulties', value: yesNo(draft.verbal) },
      { label: 'Communication details', value: text('verbalDetails', 'verbal') },
    ] },
    { title: 'Sensory needs', answers: [
      { label: 'Sensory sensitivities', value: yesNo(draft.hasSensoryIssues) },
      { label: 'Sensory details', value: text('sensoryDetails') },
    ] },
    { title: 'Sleep', answers: [
      { label: 'Sleep patterns', value: text('sleepingPatterns') },
    ] },
    { title: 'Medication', answers: [
      { label: 'Takes medication', value: yesNo(draft.medication) },
      { label: 'Medication details', value: text('medicationDetails', 'medication') },
    ] },
    { title: 'Behaviors and stimming', answers: [
      { label: 'Stims or repetitive behaviors', value: text('quirkyBehaviors') },
    ] },
    { title: 'Emotional regulation', answers: [
      { label: 'Regulation difficulties', value: yesNo(draft.behavior) },
      { label: 'Regulation details', value: text('behaviorDetails', 'behavior') },
    ] },
    { title: 'Medical concerns', answers: [
      { label: 'Epilepsy', value: yesNo(draft.medicalIssues) },
      { label: 'Other medical information', value: text('medicalIssuesDetails', 'medicalIssues') },
    ] },
    { title: 'Hygiene and daily living', answers: [
      { label: 'Hygiene and daily care', value: text('hygiene') },
    ] },
  ];
}
