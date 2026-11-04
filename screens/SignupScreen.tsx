import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { createUserWithEmailAndPassword, getAuth } from 'firebase/auth';
import React, { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import AppButton from '../components/AppButton';
import AppInput from '../components/AppInput';
import AuthLayout from '../components/AuthLayout';
import { firebaseApp } from '../firebase/firebaseConfig';
import type { AuthStackParamList } from '../navigation/RootNavigator';
import { colors, spacing, type } from '../theme';
import { getAuthErrorMessage } from '../utils/onboarding';

export default function SignupScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<AuthStackParamList>>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);

  const handleSignup = async () => {
    if (submitting.current) return;
    if (!email.trim()) { setError('Enter an email address to create your account.'); return; }
    if (password.length < 6) { setError('Use a password with at least 6 characters.'); return; }
    submitting.current = true;
    setIsSubmitting(true);
    setError('');
    try {
      await createUserWithEmailAndPassword(getAuth(firebaseApp), email.trim(), password);
    } catch (authError) {
      setError(getAuthErrorMessage(authError, 'signup'));
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <AuthLayout title="Create your account" introduction="Start with a secure space for your notes and questions. You can add a child profile whenever you are ready.">
      <AppInput
        label="Email address"
        placeholder="name@example.com"
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
        autoCorrect={false}
        textContentType="username"
        value={email}
        onChangeText={value => { setEmail(value); setError(''); }}
      />
      <AppInput
        label="Password"
        hint="Use at least 6 characters."
        placeholder="Create a password"
        secureTextEntry={!showPassword}
        autoCapitalize="none"
        autoComplete="new-password"
        textContentType="newPassword"
        value={password}
        onChangeText={value => { setPassword(value); setError(''); }}
        rightActionLabel={showPassword ? 'Hide' : 'Show'}
        onRightAction={() => setShowPassword(value => !value)}
        returnKeyType="go"
        onSubmitEditing={() => void handleSignup()}
      />
      {!!error && <View style={styles.errorBox}><Text accessibilityRole="alert" style={styles.error}>{error}</Text></View>}
      <AppButton label="Create account" loading={isSubmitting} onPress={() => void handleSignup()} />
      <View style={styles.loginRow}>
        <Text style={styles.loginText}>Already have an account?</Text>
        <AppButton label="Log in" variant="text" onPress={() => navigation.navigate('Login')} />
      </View>
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  errorBox: { backgroundColor: colors.errorSoft, padding: spacing.md, borderRadius: 10, marginBottom: spacing.lg },
  error: { ...type.small, color: colors.error },
  loginRow: { alignItems: 'center', marginTop: spacing.xl },
  loginText: { ...type.small, color: colors.muted },
});
