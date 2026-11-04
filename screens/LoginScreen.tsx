import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import React, { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import AppButton from '../components/AppButton';
import AppInput from '../components/AppInput';
import AuthLayout from '../components/AuthLayout';
import { firebaseApp } from '../firebase/firebaseConfig';
import type { AuthStackParamList } from '../navigation/RootNavigator';
import { colors, spacing, type } from '../theme';
import { getAuthErrorMessage } from '../utils/onboarding';

export default function LoginScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<AuthStackParamList>>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);

  const handleLogin = async () => {
    if (submitting.current) return;
    if (!email.trim()) { setError('Enter your email address to log in.'); return; }
    if (!password) { setError('Enter your password to log in.'); return; }
    submitting.current = true;
    setIsSubmitting(true);
    setError('');
    try {
      await signInWithEmailAndPassword(getAuth(firebaseApp), email.trim(), password);
    } catch (authError) {
      setError(getAuthErrorMessage(authError, 'login'));
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <AuthLayout title="Welcome back" introduction="Sign in to keep your child profile and conversations together in one place.">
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
        placeholder="Enter your password"
        secureTextEntry={!showPassword}
        autoCapitalize="none"
        autoComplete="current-password"
        textContentType="password"
        value={password}
        onChangeText={value => { setPassword(value); setError(''); }}
        rightActionLabel={showPassword ? 'Hide' : 'Show'}
        onRightAction={() => setShowPassword(value => !value)}
        returnKeyType="go"
        onSubmitEditing={() => void handleLogin()}
      />
      {!!error && <View style={styles.errorBox}><Text accessibilityRole="alert" style={styles.error}>{error}</Text></View>}
      <AppButton label="Log in" loading={isSubmitting} onPress={() => void handleLogin()} />
      <View style={styles.signupRow}>
        <Text style={styles.signupText}>New to Hands?</Text>
        <AppButton label="Create an account" variant="text" onPress={() => navigation.navigate('Signup')} />
      </View>
    </AuthLayout>
  );
}

const styles = StyleSheet.create({
  errorBox: { backgroundColor: colors.errorSoft, padding: spacing.md, borderRadius: 10, marginBottom: spacing.lg },
  error: { ...type.small, color: colors.error },
  signupRow: { alignItems: 'center', marginTop: spacing.xl },
  signupText: { ...type.small, color: colors.muted },
});
