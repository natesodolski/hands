import { getAuth, signOut } from 'firebase/auth';
import React, { useRef, useState } from 'react';
import { Button, StyleSheet, Text, View } from 'react-native';
import { getAuthErrorMessage } from '../utils/onboarding';

export default function HomeScreen() {
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [error, setError] = useState('');
  const signingOut = useRef(false);
  const handleLogout = async () => {
    if (signingOut.current) return;
    signingOut.current = true;
    setIsSigningOut(true);
    setError('');
    const auth = getAuth();
    try {
      await signOut(auth);
    } catch (authError) {
      setError(getAuthErrorMessage(authError, 'logout'));
    } finally {
      signingOut.current = false;
      setIsSigningOut(false);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Welcome to Hands</Text>
      <Text style={styles.subtitle}>You are signed in.</Text>
      {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      <Button title={isSigningOut ? 'Signing out…' : 'Logout'} disabled={isSigningOut} onPress={handleLogout} color="#e74c3c" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f6f8fa',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  title: {
    fontSize: 26,
    fontWeight: 'bold',
    color: '#0f4c75',
    marginBottom: 10,
  },
  subtitle: {
    fontSize: 16,
    color: '#3282b8',
    marginBottom: 30,
  },
  error: { color: '#922d20', marginBottom: 12 },
  chatButton: {
    backgroundColor: '#0f4c75',
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 6,
  },
  chatButtonText: {
    color: '#fff',
    fontWeight: 'bold',
},
});

