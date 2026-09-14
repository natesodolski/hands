import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { getAuth } from 'firebase/auth';
import { doc, setDoc } from 'firebase/firestore';
import React, { useState } from 'react';
import { Alert, Button, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { db } from '../firebase/firebaseConfig';
import type { RootStackParamList } from '../navigation/RootNavigator';

export default function QuestionnaireScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  const [childAge, setChildAge] = useState('');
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

  const handleSubmit = async () => {
    const user = getAuth().currentUser;
    
    if (!user) {
      Alert.alert('Error', 'User not logged in');
      return;
    }

    const data = {
      childAge,
      sensoryDetails: hasSensoryIssues ? sensoryDetails : null,
      diagnosisAge,
      quirkyBehaviors,
      hygiene,
      medicalIssues: medicalIssues ? medicalIssuesDetails : null,
      verbal: verbal ? verbalDetails : null,
      sleepingPatterns,
      behavior: behavior ? behaviorDetails : null,
      medication: medication ? medicationDetails : null,
      timestamp: new Date(),
    };

    try {
      await setDoc(doc(db, 'users', user.uid), {
        questionnaire: data,
      }); 
      Alert.alert('Thank you!', 'Your info has been saved.');
      navigation.replace('MainTabs'); 
    } catch (err: any) {
      console.error('Error saving questionnaire:', err.message);
      Alert.alert('Save failed', err.message);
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
        <Text style={styles.title}>Tell us a bit about your child</Text>

        <TextInput
          style={styles.input}
          placeholder="How old is your child?"
          value={childAge}
          onChangeText={setChildAge}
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
        {medicalIssues === false && (
          <TextInput
            style={styles.input}
            placeholder="Are there any other medical issues your child has?"
            value={medicalIssuesDetails}
            onChangeText={setMedicalIssuesDetails}
          />
        )}

        <TextInput
          style={styles.input}
          placeholder="How is your child's hygiene? Any trouble with shower/deodorant?"
          value={hygiene}
          onChangeText={setHygiene}
        />

        <Button title="Submit" onPress={handleSubmit} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, padding: 24, backgroundColor: '#f0f8ff' },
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
  choiceRow: {
    flexDirection: 'row',
    marginBottom: 16,
  },
});
