import type { QuestionnaireDraft } from './onboarding';

export const emptyQuestionnaireDraft: QuestionnaireDraft = {
  childAge: '', height: '', weight: '', diagnosisAge: '', quirkyBehaviors: '', hygiene: '',
  hasSensoryIssues: null, sensoryDetails: '', verbal: null, verbalDetails: '',
  medication: null, medicationDetails: '', behavior: null, behaviorDetails: '',
  medicalIssues: null, medicalIssuesDetails: '', sleepingPatterns: '',
};

function text(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function answer(value: unknown, legacy: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof legacy === 'boolean') return legacy;
  const previous = text(legacy).trim();
  if (!previous) return null;
  return !/^No\b/i.test(previous);
}

function detail(value: unknown): string {
  const previous = text(value);
  if (/^(No .+ reported\.|.+ reported; details not provided\.)$/.test(previous)) return '';
  return previous;
}

export function draftFromQuestionnaire(value: unknown): QuestionnaireDraft {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...emptyQuestionnaireDraft };
  const source = value as Record<string, unknown>;
  const medical = text(source.medicalIssues);
  const otherMedical = medical.match(/(?:^|\n)Other medical information:\s*([\s\S]*)/i)?.[1] || '';
  const epilepsyFromText = /Epilepsy:\s*(Yes|No)\./i.exec(medical)?.[1];
  return {
    childAge: text(source.childAge),
    height: text(source.height),
    weight: text(source.weight),
    diagnosisAge: text(source.diagnosisAge),
    quirkyBehaviors: text(source.quirkyBehaviors),
    hygiene: text(source.hygiene),
    hasSensoryIssues: answer(source.hasSensoryIssues, source.sensoryDetails),
    sensoryDetails: detail(source.sensoryDetails),
    verbal: answer(source.hasCommunicationDifficulties, source.verbal),
    verbalDetails: detail(source.verbalDetails ?? source.verbal),
    medication: answer(source.takesMedication, source.medication),
    medicationDetails: detail(source.medicationDetails ?? source.medication),
    behavior: answer(source.hasRegulationDifficulties, source.behavior),
    behaviorDetails: detail(source.behaviorDetails ?? source.behavior),
    medicalIssues: typeof source.hasEpilepsy === 'boolean' ? source.hasEpilepsy :
      typeof source.epilepsy === 'boolean' ? source.epilepsy : epilepsyFromText ? epilepsyFromText.toLowerCase() === 'yes' : null,
    medicalIssuesDetails: text(source.medicalIssuesDetails ?? source.otherMedicalIssuesDetails) || otherMedical ||
      (medical && !/^Epilepsy:/i.test(medical) ? medical : ''),
    sleepingPatterns: text(source.sleepingPatterns),
  };
}
