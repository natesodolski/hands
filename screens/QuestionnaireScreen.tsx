import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { getAuth, signOut } from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import React, { useRef, useState } from 'react';
import { Button, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { db } from '../firebase/firebaseConfig';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { buildQuestionnaireData, getAuthErrorMessage } from '../utils/onboarding';

export default function QuestionnaireScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  const [childAge, setChildAge] = useState('');
  const [height, setHeight] = useState('');
  const [weight, setWeight] = useState('');
  const [diagnosisAge, setDiagnosisAge] = useState('');
  const [quirkyBehaviors, setQuirkyBehaviors] = useState('');
  const [hygiene, setHygiene] = useState('');
  const [hasSensoryIssues, setHasSensoryIssues] = useState<null | boolean>(null);
  const [sensoryDetails, setSensoryDetails] = useState('');
  const [verbal, setVerbal] = useState<null | boolean>(null);
  const [verbalDetails, setVerbalDetails] = useState('');
  const [medication, setMedication] = useState<null | boolean>(null);
  const [medicationDetails, setMedicationDetails] = useState('');
  const [behavior, setBehavior] = useState<null | boolean>(null);
  const [behaviorDetails, setBehaviorDetails] = useState('');
  const [medicalIssues, setMedicalIssues] = useState<null | boolean>(null);
  const [medicalIssuesDetails, setMedicalIssuesDetails] = useState('');
  const [sleepingPatterns, setSleepingPatterns] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const savingRef = useRef(false);
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const signingOutRef = useRef(false);

  const handleLogout = async () => {
    if (signingOutRef.current || savingRef.current) return;
    signingOutRef.current = true;
    setSigningOut(true);
    setLogoutError('');
    try {
      await signOut(getAuth());
      // RootNavigator observes the auth change and returns to Login.
    } catch (error) {
      setLogoutError(getAuthErrorMessage(error, 'logout'));
    } finally {
      signingOutRef.current = false;
      setSigningOut(false);
    }
  };

  const handleSubmit = async () => {
    if (savingRef.current || signingOutRef.current) return;
    const user = getAuth().currentUser;
    if (!user) {
      setSaveError('Please sign in again before saving the child profile.');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setSaveError('');
    const data = buildQuestionnaireData({ childAge, height, weight, diagnosisAge, quirkyBehaviors, hygiene, hasSensoryIssues, sensoryDetails, verbal, verbalDetails, medication, medicationDetails, behavior, behaviorDetails, medicalIssues, medicalIssuesDetails, sleepingPatterns });

    try {
      await setDoc(doc(db, 'users', user.uid), {
        questionnaire: { ...data, timestamp: new Date() },
      }, { merge: true });
      navigation.replace('MainTabs');
    } catch {
      setSaveError('Could not save the child profile. Check your connection and try again.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const YesNoButton = ({ value, onPress, label }: { value: boolean; onPress: () => void; label: string }) => (
    <TouchableOpacity
      style={[
        styles.choiceButton,
        value ? styles.choiceSelectedYes : styles.choiceNotSelected,
      ]}
      onPress={onPress}
    >
      <Text style={styles.choiceText}>{label}</Text>
    </TouchableOpacity>
  );
  
  return (
    <KeyboardAvoidingView 
      style={{ flex: 1 }} 
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <View style={styles.logoutRow}>
          <Button
            title={signingOut ? 'Signing out…' : 'Log out'}
            color="#0f4c75"
            disabled={saving || signingOut}
            onPress={handleLogout}
          />
        </View>
        {!!logoutError && <Text accessibilityRole="alert" style={styles.error}>{logoutError}</Text>}
        <Text style={styles.title}>Tell us a bit about your child</Text>

        <TextInput
          style={styles.input}
          placeholder="How old is your child?"
          value={childAge}
          onChangeText={setChildAge}
        />

        <Text style={styles.title}>What is your child&apos;s height and weight? (optional)</Text>
        <TextInput
          style={styles.input}
          placeholder="Height (e.g., 120 cm or 4 ft)"
          accessibilityLabel="Child's height, including units"
          value={height}
          onChangeText={setHeight}
        />
        <TextInput
          style={styles.input}
          placeholder="Weight (e.g., 25 kg or 55 lb)"
          accessibilityLabel="Child's weight, including units"
          value={weight}
          onChangeText={setWeight}
        />
        
        <TextInput
          style={styles.input}
          placeholder="At what age was your child diagnosed?"
          value={diagnosisAge}
          onChangeText={setDiagnosisAge}
        />

        <Text style={styles.title}>Does your child have sensory sensitivities?</Text>
        <View style={styles.choiceRow}>
          <YesNoButton
            value={hasSensoryIssues === true}
            onPress={() => setHasSensoryIssues(true)}
            label="Yes"
          />
          <YesNoButton
            value={hasSensoryIssues === false}
            onPress={() => setHasSensoryIssues(false)}
            label="No"
          />
        </View>
        {hasSensoryIssues && (
          <TextInput
            style={styles.input}
            placeholder="Please describe the sensitivities (e.g., sound, light, texture, etc.)"
            value={sensoryDetails}
            onChangeText={setSensoryDetails}
          />
        )}

        <Text style={styles.title}>Does your child have verbal communication difficulties?</Text>
        <View style={styles.choiceRow}>
          <YesNoButton
            value={verbal === true}
            onPress={() => setVerbal(true)}
            label="Yes"
          />
          <YesNoButton
            value={verbal === false}
            onPress={() => setVerbal(false)}
            label="No"
          />
        </View>
        {verbal && (
          <TextInput
            style={styles.input}
            placeholder="Describe your child's verbal challenges and how they communicate."
            value={verbalDetails}
            onChangeText={setVerbalDetails}
          />
        )}

        <Text style={styles.title}>Is your child on any medication?</Text>
        <View style={styles.choiceRow}>
          <YesNoButton
            value={medication === true}
            onPress={() => setMedication(true)}
            label="Yes"
          />
          <YesNoButton
            value={medication === false}
            onPress={() => setMedication(false)}
            label="No"
          />
        </View>
        {medication && (
          <TextInput
            style={styles.input}
            placeholder="If yes, please describe your child's medication."
            value={medicationDetails}
            onChangeText={setMedicationDetails}
          />
        )}

        <TextInput
          style={styles.input}
          placeholder="How are your child's sleeping patterns? Are they consistent?"
          value={sleepingPatterns}
          onChangeText={setSleepingPatterns}
        />

        <TextInput
          style={styles.input}
          placeholder="Any notable stims? Describe in detail."
          value={quirkyBehaviors}
          onChangeText={setQuirkyBehaviors}
        />

        <Text style={styles.title}>Does your child experience difficulties with emotional regulation or impulse control?</Text>
        <View style={styles.choiceRow}>
          <YesNoButton
            value={behavior === true}
            onPress={() => setBehavior(true)}
            label="Yes"
          />
          <YesNoButton
            value={behavior === false}
            onPress={() => setBehavior(false)}
            label="No"
          />
        </View>
        {behavior && (
          <TextInput
            style={styles.input}
            placeholder="If yes, please explain. Do they have episodes? Do they follow instructions?"
            value={behaviorDetails}
            onChangeText={setBehaviorDetails}
          />
        )}

        <Text style={styles.title}>Does your child have epilepsy?</Text>
        <View style={styles.choiceRow}>
          <YesNoButton
            value={medicalIssues === true}
            onPress={() => setMedicalIssues(true)}
            label="Yes"
          />
          <YesNoButton
            value={medicalIssues === false}
            onPress={() => setMedicalIssues(false)}
            label="No"
          />
        </View>
        <TextInput
          style={styles.input}
          placeholder="Are there any other medical issues your child has?"
          value={medicalIssuesDetails}
          onChangeText={setMedicalIssuesDetails}
        />

        <TextInput
          style={styles.input}
          placeholder="How is your child's hygiene? Any trouble with shower/deodorant?"
          value={hygiene}
          onChangeText={setHygiene}
        />

        {!!saveError && <Text accessibilityRole="alert" style={styles.error}>{saveError}</Text>}
        <Button title={saving ? 'Saving…' : 'Submit'} disabled={saving} onPress={handleSubmit} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, padding: 24, backgroundColor: '#f0f8ff' },
  logoutRow: { alignSelf: 'flex-end', marginBottom: 16 },
  title: { fontSize: 20, marginBottom: 16, fontWeight: 'bold' },
  input: {
    borderWidth: 1,
    borderColor: '#aaa',
    padding: 12,
    borderRadius: 6,
    marginBottom: 16,
    backgroundColor: '#fff',
  },
  choiceButton: {
    flex: 1,
    padding: 12,
    margin: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#aaa',
    alignItems: 'center',
    backgroundColor: '#f9f9f9',
  },
  choiceSelectedYes: {
    backgroundColor: '#4caf50',
    borderColor: '#388e3c',
  },
  choiceNotSelected: {
    backgroundColor: '#f9f9f9',
    borderColor: '#aaa',
  },
  choiceText: {
    color: '#222',
    fontWeight: 'bold',
  },
  error: { color: '#922d20', marginBottom: 12 },
  choiceRow: {
    flexDirection: 'row',
    marginBottom: 16,
  },
});
