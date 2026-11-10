import * as DocumentPicker from 'expo-document-picker';
import { getAuth } from 'firebase/auth';
import type { UploadTask } from 'firebase/storage';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppButton from '../components/AppButton';
import SectionCard from '../components/SectionCard';
import { useActiveChild } from '../firebase/ActiveChildContext';
import { firebaseApp } from '../firebase/firebaseConfig';
import { type Category, type DocumentRecord, deleteDocument, editDocument, listenDocuments, reconcile, uploadDocument } from '../firebase/documentService';
import { useFirebaseEmulators } from '../firebase/emulators';
import { colors, spacing, type } from '../theme';

const categories: Category[] = ['IEP', 'evaluation', 'therapy', 'medical', 'other'];

function message(error: unknown) {
  const text = error instanceof Error ? error.message : '';
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  if (text.includes('10 documents')) return 'This child already has 10 documents.';
  if (text.includes('10 MiB')) return 'Choose a PDF up to 10 MiB.';
  if (text.includes('disabled')) return 'Local document storage is disabled.';
  if (text.includes('cancelled') || code === 'storage/canceled') return 'Upload cancelled. Reselect the PDF to retry.';
  if (code === 'functions/unavailable' || code === 'functions/deadline-exceeded') return 'Cannot reach the local Functions emulator. Start npm run emulators and retry.';
  if (code === 'storage/retry-limit-exceeded' || code === 'storage/unknown') return 'Cannot reach the Storage emulator on port 9199. Check that all emulators are running.';
  if (code === 'functions/failed-precondition') return 'Local document storage is unavailable. Check the demo-hands emulator project and Storage port 9199.';
  if (code === 'functions/invalid-argument') return 'The upload request was rejected. Reload the app and select the PDF again.';
  if (code === 'functions/unauthenticated' || code === 'storage/unauthenticated') return 'Please sign in again before uploading.';
  if (code === 'functions/resource-exhausted') return 'This child already has 10 documents.';
  if (code === 'storage/unauthorized' || code === 'functions/permission-denied') return 'The emulator denied access to this child document. Sign in again and retry.';
  return 'The document operation failed. Check your connection and try again.';
}

function formatDate(value: DocumentRecord['createdAt']) {
  return value?.toDate ? value.toDate().toLocaleDateString() : 'Uploading';
}

export default function DocumentsScreen() {
  const { state } = useActiveChild();
  const uid = getAuth(firebaseApp).currentUser?.uid;
  const child = state.status === 'ready' ? state.child : null;
  const [items, setItems] = useState<DocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState('');
  const [consent, setConsent] = useState(false);
  const [category, setCategory] = useState<Category>('other');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const task = useRef<UploadTask | null>(null);
  const cancelled = useRef(false);

  useEffect(() => {
    setItems([]); setLoading(true); setError(''); setOffline(false);
    if (!child || !uid || !useFirebaseEmulators) { setLoading(false); return; }
    let live = true;
    const unsubscribe = listenDocuments(child.id, (next, fromCache) => {
      if (!live) return;
      setItems(next); setOffline(fromCache); setLoading(false);
    }, () => { if (live) { setError('Unable to load documents. Check your connection and reopen this screen.'); setLoading(false); } });
    void reconcile(child.id).catch(() => { if (live) setError('Unable to check interrupted uploads. Try again when connected.'); });
    return () => { live = false; unsubscribe(); };
  }, [child?.id, uid]);

  async function pickAndUpload(retryId?: string) {
    if (!child || !consent || busy) return;
    const selectedChildId = child.id;
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true, multiple: false });
      if (picked.canceled || !picked.assets?.[0]) return;
      setError(''); setBusy(true); setProgress(0); cancelled.current = false;
      await uploadDocument(selectedChildId, picked.assets[0], retryId ? items.find(item => item.id === retryId)?.category || category : category,
        retryId, setProgress, value => { task.current = value; if (cancelled.current) value.cancel(); }, () => cancelled.current);
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); task.current = null; }
  }

  function cancel() {
    cancelled.current = true;
    task.current?.cancel();
  }

  async function save(id: string, fields: { displayName?: string; category?: Category }) {
    if (!child) return;
    const childId = child.id;
    try { await editDocument(childId, id, fields); setEditing(null); setError(''); }
    catch (cause) { setError(message(cause)); }
  }

  function remove(id: string) {
    if (!child) return;
    const childId = child.id;
    const action = () => { void deleteDocument(childId, id).catch(cause => setError(message(cause))); };
    if (Platform.OS === 'web') {
      if (window.confirm('Delete this PDF and its document record?')) action();
    } else Alert.alert('Delete document?', 'This removes the PDF and its document record.', [
      { text: 'Keep', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: action },
    ]);
  }

  return <SafeAreaView style={styles.safe} edges={['bottom']}><ScrollView contentContainerStyle={styles.scroll}>
    <View style={styles.content}>
      <Text accessibilityRole="header" style={styles.title}>Manage Documents</Text>
      <Text style={styles.muted}>{child ? `Documents for ${child.displayName}` : 'Choose a child profile to manage documents.'}</Text>
      {!useFirebaseEmulators && <Text accessibilityRole="alert" style={styles.error}>Local document storage is disabled. Enable the Firebase emulators to use this screen.</Text>}
      {child && useFirebaseEmulators && <>
        <SectionCard title="Upload a PDF">
          <Text style={styles.body}>The PDF will be stored locally in the development emulator for {child.displayName}. It will not be sent to an AI provider or used by the chatbot in this phase. You can delete it here. Use only fictional test PDFs during development.</Text>
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: consent }} onPress={() => setConsent(!consent)} style={styles.checkbox}>
            <Text style={styles.body}>{consent ? '☑' : '□'} I understand and agree to this upload notice (version 1).</Text>
          </Pressable>
          <Text style={styles.label}>Category</Text>
          <View style={styles.choices}>{categories.map(value => <AppButton key={value} label={value} variant={category === value ? 'primary' : 'secondary'} onPress={() => setCategory(value)} style={styles.choice} />)}</View>
          <AppButton label="Select PDF" disabled={!consent || busy || offline} onPress={() => void pickAndUpload()} style={styles.action} />
          {busy && <View><Text accessibilityRole="alert" style={styles.body}>Uploading {Math.round(progress * 100)}%</Text><AppButton label="Cancel upload" variant="secondary" onPress={cancel} /></View>}
        </SectionCard>
        {loading && <View style={styles.row}><ActivityIndicator color={colors.primary} /><Text style={styles.muted}>Loading documents…</Text></View>}
        {offline && <Text accessibilityRole="alert" style={styles.error}>Offline. Showing cached documents; uploads and edits need a connection.</Text>}
        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        {!loading && items.length === 0 && <Text style={styles.muted}>No documents for this child yet.</Text>}
        {items.map(item => <SectionCard key={item.id} title={item.displayName}>
          <Text style={styles.muted}>{item.originalFilename} · {(item.sizeBytes / 1024 / 1024).toFixed(2)} MiB · {formatDate(item.createdAt)}</Text>
          <Text style={styles.body}>Status: {item.status}{item.errorMessage ? ` — ${item.errorMessage}` : ''}</Text>
          {editing === item.id ? <View>
            <TextInput accessibilityLabel="Display name" value={name} onChangeText={setName} style={styles.input} maxLength={120} />
            <AppButton label="Save name" onPress={() => void save(item.id, { displayName: name })} />
            <AppButton label="Cancel rename" variant="text" onPress={() => setEditing(null)} />
          </View> : <AppButton label="Rename" variant="secondary" onPress={() => { setEditing(item.id); setName(item.displayName); }} style={styles.action} />}
          <Text style={styles.label}>Category: {item.category}</Text>
          <View style={styles.choices}>{categories.map(value => <AppButton key={value} label={value} variant={item.category === value ? 'primary' : 'secondary'} onPress={() => void save(item.id, { category: value })} style={styles.choice} />)}</View>
          {item.status === 'failed' && <AppButton label="Retry with PDF" disabled={!consent || busy || offline} onPress={() => void pickAndUpload(item.id)} style={styles.action} />}
          <AppButton label="Delete document" variant="text" onPress={() => remove(item.id)} style={styles.action} />
        </SectionCard>)}
      </>}
    </View>
  </ScrollView></SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: { alignItems: 'center', padding: spacing.xl, paddingBottom: spacing.xxxl },
  content: { width: '100%', maxWidth: 760, gap: spacing.lg },
  title: { ...type.title, color: colors.text },
  body: { ...type.body, color: colors.text },
  muted: { ...type.body, color: colors.muted },
  label: { ...type.label, color: colors.text, marginTop: spacing.md },
  error: { ...type.body, color: colors.error, backgroundColor: colors.errorSoft, padding: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  checkbox: { paddingVertical: spacing.md },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  choice: { minWidth: 100 },
  action: { alignSelf: 'flex-start', marginTop: spacing.md },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: spacing.md, fontSize: 16, backgroundColor: colors.surface, marginVertical: spacing.md },
});
