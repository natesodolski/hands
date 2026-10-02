import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { getAuth, signOut } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import AppButton from '../components/AppButton';
import SectionCard from '../components/SectionCard';
import { db, firebaseApp } from '../firebase/firebaseConfig';
import type { MainTabParamList } from '../navigation/BottomTabs';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { colors, spacing, type } from '../theme';
import { getAuthErrorMessage } from '../utils/onboarding';

type ProfileStatus = 'loading' | 'saved' | 'empty' | 'error';

export default function HomeScreen() {
  const navigation = useNavigation<BottomTabNavigationProp<MainTabParamList>>();
  const { width } = useWindowDimensions();
  const user = getAuth(firebaseApp).currentUser;
  const uid = user?.uid;
  const [profileStatus, setProfileStatus] = useState<ProfileStatus>('loading');
  const [reload, setReload] = useState(0);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const signingOut = useRef(false);

  useEffect(() => {
    if (!uid) { setProfileStatus('error'); return; }
    setProfileStatus('loading');
    return onSnapshot(doc(db, 'users', uid), snapshot => {
      const questionnaire = snapshot.data()?.questionnaire;
      setProfileStatus(questionnaire && typeof questionnaire === 'object' && !Array.isArray(questionnaire) ? 'saved' : 'empty');
    }, () => setProfileStatus('error'));
  }, [uid, reload]);

  const openQuestionnaire = () => navigation.getParent<NativeStackNavigationProp<RootStackParamList>>()?.navigate('Questionnaire');

  const handleLogout = async () => {
    if (signingOut.current) return;
    signingOut.current = true;
    setIsSigningOut(true);
    setLogoutError('');
    try { await signOut(getAuth(firebaseApp)); }
    catch (authError) { setLogoutError(getAuthErrorMessage(authError, 'logout')); }
    finally { signingOut.current = false; setIsSigningOut(false); }
  };

  const displayName = user?.displayName?.trim();
  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.content}>
          <View style={styles.header}>
            <Text style={styles.eyebrow}>HANDS · HOME</Text>
            <Text style={styles.title}>{displayName ? `Welcome, ${displayName}` : 'Welcome to Hands'}</Text>
            <Text style={styles.intro}>A calm place to keep helpful context and find support when you need it.</Text>
          </View>

          <View style={[styles.cardRow, width >= 760 && styles.cardRowWide]}>
            <SectionCard title="Child profile" style={styles.featureCard}>
              {profileStatus === 'loading' && <View style={styles.statusRow}><ActivityIndicator color={colors.primary} /><Text style={styles.statusText}>Checking your saved profile…</Text></View>}
              {profileStatus === 'saved' && <View style={styles.statusBadge}><Text style={styles.statusBadgeText}>Saved to your account</Text></View>}
              {profileStatus === 'empty' && <Text style={styles.cardText}>You have not added a child profile yet. You can use the Assistant now and add details whenever you are ready.</Text>}
              {profileStatus === 'saved' && <Text style={styles.cardText}>Review or update the information you have shared. You can change it at any time.</Text>}
              {profileStatus === 'error' && (
                <View style={styles.errorBox}>
                  <Text accessibilityRole="alert" style={styles.error}>We could not check your profile. Check your connection and try again.</Text>
                  <AppButton label="Retry status" variant="text" onPress={() => setReload(value => value + 1)} />
                </View>
              )}
              <AppButton label={profileStatus === 'saved' ? 'Update child profile' : 'Open child profile'} onPress={openQuestionnaire} style={styles.cardAction} />
            </SectionCard>

            <SectionCard title="Hands Assistant" style={styles.featureCard}>
              <Text style={styles.cardText}>Ask a question, explore a practical idea, or pick up an earlier conversation.</Text>
              <AppButton label="Open Assistant" variant="secondary" onPress={() => navigation.navigate('Assistant')} style={styles.cardAction} />
            </SectionCard>
          </View>

          <SectionCard title="About your information">
            <Text style={styles.cardText}>When you send a message to Hands Assistant, your saved child profile and recent conversation are sent to the AI service to help shape its reply. Hands offers general support, not medical advice.</Text>
          </SectionCard>

          <View style={styles.accountRow}>
            <Text style={styles.accountLabel}>Account</Text>
            <AppButton label={isSigningOut ? 'Signing out…' : 'Sign out'} variant="text" disabled={isSigningOut} onPress={() => void handleLogout()} />
          </View>
          {!!logoutError && <Text accessibilityRole="alert" style={styles.error}>{logoutError}</Text>}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  scroll: { flexGrow: 1, alignItems: 'center', paddingHorizontal: spacing.xl, paddingTop: spacing.xxl, paddingBottom: spacing.xxl },
  content: { width: '100%', maxWidth: 900 },
  header: { marginBottom: spacing.xxl },
  eyebrow: { ...type.small, fontWeight: '700', color: colors.primary, letterSpacing: 1.2, marginBottom: spacing.sm },
  title: { ...type.hero, color: colors.text, marginBottom: spacing.sm },
  intro: { ...type.body, color: colors.muted, maxWidth: 640 },
  cardRow: { width: '100%' },
  cardRowWide: { flexDirection: 'row', gap: spacing.lg },
  featureCard: { flex: 1 },
  cardText: { ...type.body, color: colors.muted },
  cardAction: { alignSelf: 'flex-start', marginTop: spacing.xl },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  statusText: { ...type.small, color: colors.muted },
  statusBadge: { alignSelf: 'flex-start', backgroundColor: colors.successSoft, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: 10, marginBottom: spacing.md },
  statusBadgeText: { ...type.small, color: colors.success, fontWeight: '700' },
  errorBox: { backgroundColor: colors.errorSoft, borderRadius: 10, padding: spacing.md },
  error: { ...type.small, color: colors.error },
  accountRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: spacing.sm },
  accountLabel: { ...type.label, color: colors.muted },
});
