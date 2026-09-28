import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { createUserWithEmailAndPassword, getAuth } from 'firebase/auth';
import React, { useRef, useState } from 'react';
import { Button, StyleSheet, Text, TextInput, View } from 'react-native';
import { firebaseApp } from '../firebase/firebaseConfig';
import type { AuthStackParamList } from '../navigation/RootNavigator';
import { getAuthErrorMessage } from '../utils/onboarding';

export default function SignupScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<AuthStackParamList>>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);

  const handleSignup = async () => {
    if (submitting.current) return;
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    submitting.current = true;
    setIsSubmitting(true);
    setError('');
    try {
      const auth = getAuth(firebaseApp);
      await createUserWithEmailAndPassword(auth, email.trim(), password);
    } catch (authError) {
      setError(getAuthErrorMessage(authError, 'signup'));
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Create an Account</Text>
      <TextInput
        style={styles.input}
        placeholder="Email"
        autoCapitalize="none"
        keyboardType="email-address"
        value={email}
        onChangeText={setEmail}
      />
      <TextInput
        style={styles.input}
        placeholder="Password"
        secureTextEntry
        value={password}
        onChangeText={setPassword}
      />
      {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      <Button title={isSubmitting ? 'Creating account…' : 'Sign Up'} disabled={isSubmitting} onPress={handleSignup} />
      <Text style={styles.link} onPress={() => navigation.navigate('Login')}>
        Already have an account? Log in
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: '#f6f8fa' },
  title: { fontSize: 24, fontWeight: 'bold', marginBottom: 24, textAlign: 'center', color: '#0f4c75' },
  input: {
    height: 48,
    borderColor: '#3282b8',
    borderWidth: 1,
    borderRadius: 6,
    marginBottom: 16,
    paddingHorizontal: 12,
    backgroundColor: '#fff',
  },
  link: {
    marginTop: 16,
    color: '#1e90ff',
    textAlign: 'center',
    textDecorationLine: 'underline',
  },
  error: { color: '#922d20', marginBottom: 12 },
});
