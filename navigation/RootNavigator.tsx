import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { getAuth, onAuthStateChanged, signOut, type User } from 'firebase/auth';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import AppButton from '../components/AppButton';
import { ActiveChildProvider } from '../firebase/ActiveChildContext';
import { firebaseApp } from '../firebase/firebaseConfig';
import ChildProfileScreen from '../screens/ChildProfileScreen';
import DocumentsScreen from '../screens/DocumentsScreen';
import LoginScreen from '../screens/LoginScreen';
import QuestionnaireScreen from '../screens/QuestionnaireScreen';
import SignupScreen from '../screens/SignupScreen';
import { colors, spacing, type } from '../theme';
import { getAuthErrorMessage } from '../utils/onboarding';
import BottomTabs from './BottomTabs';

export type AuthStackParamList = {
  Login: undefined;
  Signup: undefined;
};

export type RootStackParamList = {
  MainTabs: undefined;
  ChildProfile: { updated?: boolean } | undefined;
  Documents: undefined;
  Questionnaire: { mode: 'create' | 'edit' };
};

type Session = { status: 'loading' } | { status: 'signedOut' } | { status: 'ready'; user: User } | { status: 'error'; message: string };

const AuthStack = createNativeStackNavigator<AuthStackParamList>();
const AppStack = createNativeStackNavigator<RootStackParamList>();

function AuthNavigator() {
  return (
    <AuthStack.Navigator screenOptions={{ headerTintColor: colors.primary, headerStyle: { backgroundColor: colors.background }, headerShadowVisible: false }}>
      <AuthStack.Screen name="Login" component={LoginScreen} options={{ headerShown: false }} />
      <AuthStack.Screen name="Signup" component={SignupScreen} options={{ title: 'Create account' }} />
    </AuthStack.Navigator>
  );
}

function AppNavigator({ uid }: { uid: string }) {
  return (
    <ActiveChildProvider uid={uid}>
    <AppStack.Navigator initialRouteName="MainTabs" screenOptions={{ headerTintColor: colors.primary, headerStyle: { backgroundColor: colors.background }, headerShadowVisible: false }}>
      <AppStack.Screen name="MainTabs" component={BottomTabs} options={{ headerShown: false }} />
      <AppStack.Screen name="ChildProfile" component={ChildProfileScreen} options={{ title: 'Child Profile' }} />
      <AppStack.Screen name="Documents" component={DocumentsScreen} options={{ title: 'Manage Documents' }} />
      <AppStack.Screen name="Questionnaire" component={QuestionnaireScreen} options={{ title: 'Child profile' }} />
    </AppStack.Navigator>
    </ActiveChildProvider>
  );
}

export default function RootNavigator() {
  const [session, setSession] = useState<Session>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');

  useEffect(() => {
    const auth = getAuth(firebaseApp);
    return onAuthStateChanged(
      auth,
      user => setSession(user ? { status: 'ready', user } : { status: 'signedOut' }),
      () => setSession({ status: 'error', message: 'We could not check your account. Check your connection and try again.' }),
    );
  }, [attempt]);

  if (session.status === 'loading') {
    return <View style={styles.center}><ActivityIndicator size="large" color={colors.primary} accessibilityLabel="Loading Hands" /></View>;
  }

  if (session.status === 'error') {
    return (
      <View style={styles.center}>
        <Text accessibilityRole="alert" style={styles.error}>{session.message}</Text>
        <AppButton label="Retry" onPress={() => { setSession({ status: 'loading' }); setLogoutError(''); setAttempt(value => value + 1); }} style={styles.action} />
        <AppButton label={signingOut ? 'Signing out…' : 'Sign out'} variant="text" disabled={signingOut} onPress={async () => {
          setSigningOut(true);
          setLogoutError('');
          try { await signOut(getAuth(firebaseApp)); }
          catch (error) { setLogoutError(getAuthErrorMessage(error, 'logout')); }
          finally { setSigningOut(false); }
        }} />
        {!!logoutError && <Text accessibilityRole="alert" style={styles.error}>{logoutError}</Text>}
      </View>
    );
  }

  return (
    <NavigationContainer>
      {session.status === 'ready' ? <AppNavigator key={session.user.uid} uid={session.user.uid} /> : <AuthNavigator />}
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background, padding: spacing.xl },
  error: { ...type.body, color: colors.error, textAlign: 'center', marginBottom: spacing.lg },
  action: { minWidth: 180, marginBottom: spacing.sm },
});
