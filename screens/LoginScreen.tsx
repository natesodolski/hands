import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import React, { useEffect, useState } from 'react';
import { Alert, Button, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { firebaseApp } from '../firebase/firebaseConfig';
import type { AuthStackParamList } from '../navigation/RootNavigator';

export default function LoginScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<AuthStackParamList>>();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    console.log('LoginScreen mounted');
  }, []);

  const handleLogin = async () => {
    console.log('Login button pressed');
    const auth = getAuth(firebaseApp);

    try {
      const result = await signInWithEmailAndPassword(auth, email, password);
      console.log('Login successful:', result.user.email);
      Alert.alert('Welcome', result.user.email ?? 'User');
      // RootNavigator reacts to the Firebase session and opens the correct flow.
    } catch (err: any) {
      console.error('Login failed:', err.message);
      Alert.alert('Login failed', err.message);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Login to Hands</Text>
      <TextInput
        style={styles.input}
        placeholder="Email"
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
        autoCorrect={false}
        textContentType="username"
        value={email}
        onChangeText={setEmail}
      />
      <TextInput
        style={styles.input}
        placeholder="Password"
        secureTextEntry
        autoCapitalize="none"
        textContentType="password"
        value={password}
        onChangeText={setPassword}
      />

      <Button title="Log In" onPress={handleLogin} />

      {/* Spacer */}
      <View style={{ height: 24 }} />

      {/* Create Account Button (larger tap target) */}
      <TouchableOpacity
        style={styles.createButton}
        onPress={() => navigation.navigate('Signup')}
      >
        <Text style={styles.createButtonText}>Create Account</Text>
      </TouchableOpacity>

    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#eaf6f6',
    justifyContent: 'center',
    padding: 24,
  },
  title: {
    fontSize: 24,
    marginBottom: 24,
    fontWeight: 'bold',
    textAlign: 'center',
    color: '#0f4c75',
  },
  input: {
    height: 48,
    borderColor: '#3282b8',
    borderWidth: 1,
    borderRadius: 6,
    marginBottom: 16,
    paddingHorizontal: 12,
    backgroundColor: '#fff',
  },
  createButton: {
    backgroundColor: '#0f4c75',
    borderRadius: 6,
    paddingVertical: 12,
    paddingHorizontal: 16,
    alignSelf: 'center',
    minWidth: 180,
  },
  createButtonText: {
    color: '#fff',
    fontWeight: 'bold',
    textAlign: 'center',
  },
  link: {
    marginTop: 16,
    color: '#1e90ff',
    textAlign: 'center',
    textDecorationLine: 'underline',
  },
});


