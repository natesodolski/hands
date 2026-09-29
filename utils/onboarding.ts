export type QuestionnaireDraft = {
  childAge: string;
  height: string;
  weight: string;
  diagnosisAge: string;
  quirkyBehaviors: string;
  hygiene: string;
  hasSensoryIssues: boolean | null;
  sensoryDetails: string;
  verbal: boolean | null;
  verbalDetails: string;
  medication: boolean | null;
  medicationDetails: string;
  behavior: boolean | null;
  behaviorDetails: string;
  medicalIssues: boolean | null;
  medicalIssuesDetails: string;
  sleepingPatterns: string;
};

function describeAnswer(answer: boolean | null, details: string, yes: string, no: string) {
  if (answer === null) return null;
  return answer ? details.trim() || yes : no;
}

export function buildQuestionnaireData(draft: QuestionnaireDraft) {
  const medicalDetails = draft.medicalIssuesDetails.trim();
  const epilepsy = draft.medicalIssues === null ? '' : `Epilepsy: ${draft.medicalIssues ? 'Yes' : 'No'}.`;
  return {
    childAge: draft.childAge.trim(),
    height: draft.height.trim(),
    weight: draft.weight.trim(),
    diagnosisAge: draft.diagnosisAge.trim(),
    quirkyBehaviors: draft.quirkyBehaviors.trim(),
    hygiene: draft.hygiene.trim(),
    sleepingPatterns: draft.sleepingPatterns.trim(),
    hasSensoryIssues: draft.hasSensoryIssues,
    hasCommunicationDifficulties: draft.verbal,
    takesMedication: draft.medication,
    hasRegulationDifficulties: draft.behavior,
    hasEpilepsy: draft.medicalIssues,
    sensoryDetails: describeAnswer(draft.hasSensoryIssues, draft.sensoryDetails, 'Sensory sensitivities reported; details not provided.', 'No sensory sensitivities reported.'),
    verbal: describeAnswer(draft.verbal, draft.verbalDetails, 'Verbal communication difficulties reported; details not provided.', 'No verbal communication difficulties reported.'),
    medication: describeAnswer(draft.medication, draft.medicationDetails, 'Medication reported; details not provided.', 'No medication reported.'),
    behavior: describeAnswer(draft.behavior, draft.behaviorDetails, 'Emotional regulation or impulse control difficulties reported; details not provided.', 'No emotional regulation or impulse control difficulties reported.'),
    medicalIssues: [epilepsy, medicalDetails ? `Other medical information: ${medicalDetails}` : ''].filter(Boolean).join('\n') || null,
  };
}

type SessionUser = { uid: string };
export type OnboardingState<TUser extends SessionUser> =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'ready'; user: TUser; hasQuestionnaire: boolean }
  | { status: 'error'; user: TUser; message: string };

// Only the latest authenticated session may choose the app's initial route.
export function createOnboardingLoader<TUser extends SessionUser>(
  readQuestionnaire: (user: TUser) => Promise<unknown>,
  onChange: (state: OnboardingState<TUser>) => void,
) {
  let requestId = 0;
  let disposed = false;
  return {
    async load(user: TUser | null) {
      if (disposed) return;
      const currentRequest = ++requestId;
      if (!user) {
        onChange({ status: 'signedOut' });
        return;
      }
      onChange({ status: 'loading' });
      try {
        const questionnaire = await readQuestionnaire(user);
        if (disposed || requestId !== currentRequest) return;
        onChange({
          status: 'ready',
          user,
          hasQuestionnaire: !!questionnaire && typeof questionnaire === 'object' && !Array.isArray(questionnaire),
        });
      } catch {
        if (disposed || requestId !== currentRequest) return;
        onChange({ status: 'error', user, message: 'We could not load your child profile. Check your connection and try again.' });
      }
    },
    dispose() {
      disposed = true;
      requestId++;
    },
  };
}

export function getAuthErrorMessage(error: unknown, action: 'login' | 'signup' | 'logout') {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  switch (code) {
    case 'auth/invalid-email': return 'Enter a valid email address.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found': return 'The email or password is incorrect.';
    case 'auth/email-already-in-use': return 'An account already exists with this email. Please log in.';
    case 'auth/weak-password': return 'Use a password with at least 6 characters.';
    case 'auth/network-request-failed': return 'Check your connection and try again.';
    case 'auth/too-many-requests': return 'Too many attempts. Please wait a little and try again.';
    case 'auth/user-disabled': return 'This account has been disabled.';
    default: return action === 'signup' ? 'Unable to create your account. Please try again.' : action === 'logout' ? 'Unable to sign out. Please try again.' : 'Unable to log in. Please try again.';
  }
}
