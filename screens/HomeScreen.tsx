import { getAuth, signOut } from 'firebase/auth';
import React from 'react';
import { Alert, Button, StyleSheet, Text, View } from 'react-native';

export default function HomeScreen() {
  const handleLogout = async () => {
    const auth = getAuth();
    try {
      await signOut(auth);
      Alert.alert('Signed out');
    } catch (error: any) {
      console.error('Logout failed:', error.message);
      Alert.alert('Logout failed', error.message);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Welcome to Hands</Text>
      <Text style={styles.subtitle}>You are now logged in 🎉</Text>
      <Button title="Logout" onPress={handleLogout} color="#e74c3c" />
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

