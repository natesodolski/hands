import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { getAuth, onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Button, StyleSheet, Text, View } from 'react-native';

import { db, firebaseApp } from '../firebase/firebaseConfig';
import LoginScreen from '../screens/LoginScreen';
import QuestionnaireScreen from '../screens/QuestionnaireScreen';
import SignupScreen from '../screens/SignupScreen';
import { createOnboardingLoader, getAuthErrorMessage, type OnboardingState } from '../utils/onboarding';
import BottomTabs from './BottomTabs';

export type AuthStackParamList = {
  Login: undefined;
  Signup: undefined;
};

export type RootStackParamList = {
  Questionnaire: undefined;
  MainTabs: undefined;
};

const AuthStack = createNativeStackNavigator<AuthStackParamList>();
const AppStack = createNativeStackNavigator<RootStackParamList>();

function AuthNavigator() {
  return (
    <AuthStack.Navigator>
      <AuthStack.Screen name="Login" component={LoginScreen} options={{ headerShown: false }} />
      <AuthStack.Screen name="Signup" component={SignupScreen} options={{ title: 'Create account' }} />
    </AuthStack.Navigator>
  );
}

function AppNavigator({ hasQuestionnaire }: { hasQuestionnaire: boolean }) {
  return (
    <AppStack.Navigator initialRouteName={hasQuestionnaire ? 'MainTabs' : 'Questionnaire'}>
      <AppStack.Screen
        name="Questionnaire"
        component={QuestionnaireScreen}
        options={{ title: hasQuestionnaire ? 'Child profile' : 'Getting started' }}
      />
      <AppStack.Screen name="MainTabs" component={BottomTabs} options={{ headerShown: false }} />
    </AppStack.Navigator>
  );
}

export default function RootNavigator() {
  const [session, setSession] = useState<OnboardingState<User>>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');

  useEffect(() => {
    const auth = getAuth(firebaseApp);

    const loader = createOnboardingLoader<User>(async nextUser => {
      const snapshot = await getDoc(doc(db, 'users', nextUser.uid));
      return snapshot.data()?.questionnaire;
    }, setSession);
    const unsubscribe = onAuthStateChanged(auth, nextUser => {
      void loader.load(nextUser);
    });
    return () => {
      loader.dispose();
      unsubscribe();
    };
  }, [attempt]);

  if (session.status === 'loading') {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#0f4c75" />
      </View>
    );
  }

  if (session.status === 'error') {
    return (
      <View style={styles.loadingContainer}>
        <Text style={styles.error} accessibilityRole="alert">{session.message}</Text>
        <Button title="Retry" disabled={signingOut} onPress={() => {
          setSession({ status: 'loading' });
          setLogoutError('');
          setAttempt(value => value + 1);
        }} />
        <Button title={signingOut ? 'Signing out...' : 'Sign out'} disabled={signingOut} onPress={async () => {
          setSigningOut(true);
          setLogoutError('');
          try {
            await signOut(getAuth(firebaseApp));
          } catch (error) {
            setLogoutError(getAuthErrorMessage(error, 'logout'));
          } finally {
            setSigningOut(false);
          }
        }} />
        {!!logoutError && <Text style={styles.error} accessibilityRole="alert">{logoutError}</Text>}
      </View>
    );
  }

  return (
    <NavigationContainer>
      {session.status === 'ready' ? <AppNavigator key={session.user.uid} hasQuestionnaire={session.hasQuestionnaire} /> : <AuthNavigator />}
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#eaf6f6',
    padding: 24,
  },
  error: { color: '#a12828', marginBottom: 16, textAlign: 'center' },
});
