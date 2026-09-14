import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { getAuth, onAuthStateChanged, type User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { db, firebaseApp } from '../firebase/firebaseConfig';
import LoginScreen from '../screens/LoginScreen';
import QuestionnaireScreen from '../screens/QuestionnaireScreen';
import SignupScreen from '../screens/SignupScreen';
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
  const [user, setUser] = useState<User | null>(null);
  const [hasQuestionnaire, setHasQuestionnaire] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const auth = getAuth(firebaseApp);

    return onAuthStateChanged(auth, async nextUser => {
      setUser(nextUser);

      if (!nextUser) {
        setHasQuestionnaire(false);
        setIsLoading(false);
        return;
      }

      try {
        const snapshot = await getDoc(doc(db, 'users', nextUser.uid));
        setHasQuestionnaire(Boolean(snapshot.data()?.questionnaire));
      } catch (error) {
        console.error('Unable to check onboarding status:', error);
        setHasQuestionnaire(false);
      } finally {
        setIsLoading(false);
      }
    });
  }, []);

  if (isLoading) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#0f4c75" />
      </View>
    );
  }

  return (
    <NavigationContainer>
      {user ? <AppNavigator hasQuestionnaire={hasQuestionnaire} /> : <AuthNavigator />}
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#eaf6f6',
  },
});
