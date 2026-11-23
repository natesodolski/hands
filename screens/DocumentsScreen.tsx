import * as DocumentPicker from 'expo-document-picker';
import type { DocumentPickerAsset } from 'expo-document-picker';
import { getAuth } from 'firebase/auth';
import type { UploadTask } from 'firebase/storage';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppButton from '../components/AppButton';
import SectionCard from '../components/SectionCard';
import { useActiveChild } from '../firebase/ActiveChildContext';
import { createChildProfile } from '../firebase/childProfiles';
import { firebaseApp } from '../firebase/firebaseConfig';
import { type UploadPolicy, uploadNotice } from '../firebase/documentConsent';
import { type Category, type DocumentRecord, deleteDocument, editDocument, getUploadPolicy, listenDocuments, reconcile, uploadDocument, validatePickedPdf } from '../firebase/documentService';
import { useFirebaseEmulators } from '../firebase/emulators';
import { colors, spacing, type } from '../theme';

const categories: Category[] = ['IEP', 'evaluation', 'therapy', 'medical', 'other'];

function message(error: unknown) {
  const value = error instanceof Error ? error.message : '';
  const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  if (value.includes('10 documents')) return 'This child already has 10 documents.';
  if (value.includes('10 MiB')) return 'Choose a PDF up to 10 MiB.';
  if (value.includes('disabled')) return 'Local document storage is disabled.';
  if (value.includes('cancelled') || code === 'storage/canceled') return 'Upload cancelled. Reselect the PDF to retry.';
  if (code === 'functions/unavailable' || code === 'functions/deadline-exceeded') return 'Cannot reach the local Functions emulator. Start npm run emulators and retry.';
  if (code === 'storage/retry-limit-exceeded' || code === 'storage/unknown') return 'Cannot reach the Storage emulator on port 9199.';
  if (code === 'functions/failed-precondition') return 'Local document storage is unavailable. Check the demo-hands emulators.';
  if (code === 'functions/unauthenticated' || code === 'storage/unauthenticated') return 'Please sign in again.';
  if (code === 'functions/resource-exhausted') return 'This child already has 10 documents.';
  return 'The document operation is pending or failed. Check your connection and retry.';
}

function formatDate(value: DocumentRecord['createdAt']) {
  return value?.toDate ? value.toDate().toLocaleDateString() : 'Uploading';
}

export default function DocumentsScreen() {
  const { state, refresh } = useActiveChild();
  const uid = getAuth(firebaseApp).currentUser?.uid;
  const child = state.status === 'ready' ? state.child : null;
  const [items, setItems] = useState<DocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState('');
  const [policy, setPolicy] = useState<UploadPolicy | null>(null);
  const [selected, setSelected] = useState<{ asset: DocumentPickerAsset; retryId?: string } | null>(null);
  const [startingProfile, setStartingProfile] = useState(false);
  const [consent, setConsent] = useState(false);
  const [category, setCategory] = useState<Category>('other');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const task = useRef<UploadTask | null>(null);
  const cancelled = useRef(false);
  const pendingFirstPdf = useRef<DocumentPickerAsset | null>(null);
  const startingProfileRef = useRef(false);

  useEffect(() => {
    setItems([]); setLoading(true); setError(''); setOffline(false);
    setPolicy(null); setSelected(child && pendingFirstPdf.current ? { asset: pendingFirstPdf.current } : null); setConsent(false);
    if (child) pendingFirstPdf.current = null;
    if (!child || !uid || !useFirebaseEmulators) { setLoading(false); return; }
    let live = true;
    const unsubscribe = listenDocuments(child.id, (next, fromCache) => {
      if (!live) return;
      setItems(next); setOffline(fromCache); setLoading(false);
    }, () => { if (live) { setError('Unable to load documents. Check your connection and reopen this screen.'); setLoading(false); } });
    void reconcile(child.id).catch(() => { if (live) setError('Unable to check interrupted uploads. Try again when connected.'); });
    void getUploadPolicy(child.id).then(value => { if (live) setPolicy(value); })
      .catch(() => { if (live) setError('Upload consent is unavailable. Check the local emulators and reopen this screen.'); });
    return () => { live = false; unsubscribe(); };
  }, [child?.id, uid]);

  async function pickFirstPdf() {
    if (state.status !== 'missing' || !uid || !useFirebaseEmulators || startingProfileRef.current) return;
    startingProfileRef.current = true;
    setStartingProfile(true);
    setError('');
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true, multiple: false });
      if (picked.canceled || !picked.assets?.[0]) return;
      const asset = picked.assets[0];
      validatePickedPdf(asset);
      if (getAuth(firebaseApp).currentUser?.uid !== uid) throw new Error('Account changed.');
      await createChildProfile({});
      pendingFirstPdf.current = asset;
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error && cause.message.includes('10 MiB')
        ? 'Choose a PDF up to 10 MiB.'
        : 'Could not start the PDF upload. Check your connection and try again.');
    } finally {
      startingProfileRef.current = false;
      setStartingProfile(false);
    }
  }

  async function pick(retryId?: string) {
    if (!child || !policy || busy || selected) return;
    try {
      const picked = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true, multiple: false });
      if (picked.canceled || !picked.assets?.[0]) return;
      setSelected({ asset: picked.assets[0], retryId }); setConsent(false); setError('');
    } catch (cause) { setError(message(cause)); }
  }

  async function confirmUpload() {
    if (!child || !selected || !consent || !policy || busy) return;
    const current = selected;
    setBusy(true); setProgress(0); cancelled.current = false;
    try {
      await uploadDocument(child.id, current.asset,
        current.retryId ? items.find(item => item.id === current.retryId)?.category || category : category,
        current.retryId, policy, consent, setProgress,
        value => { task.current = value; if (cancelled.current) value.cancel(); }, () => cancelled.current);
      setError('');
    } catch (cause) { setError(message(cause)); }
    finally { setBusy(false); task.current = null; setSelected(null); setConsent(false); }
  }

  function cancelUpload() { cancelled.current = true; task.current?.cancel(); }

  async function save(id: string, fields: { displayName?: string; category?: Category }) {
    if (!child) return;
    try { await editDocument(child.id, id, fields); setEditing(null); setError(''); }
    catch (cause) { setError(message(cause)); }
  }

  async function runDelete(childId: string, id: string) {
    setDeleting(id); setError('');
    try {
      const status = await deleteDocument(childId, id);
      if (status === 'pending') setError('Deletion pending. Cleanup will retry; you can also retry here.');
    } catch (cause) { setError(message(cause)); }
    finally { setDeleting(null); }
  }

  function remove(item: DocumentRecord) {
    if (!child || deleting) return;
    const childId = child.id;
    const prompt = `Delete ${item.originalFilename}? This removes its stored PDF, metadata, and document-derived records. ` +
      'Cleanup may take time. Existing chat messages that quote it and emulator exports remain separate.';
    const action = () => { void runDelete(childId, item.id); };
    if (Platform.OS === 'web') {
      if (window.confirm(prompt)) action();
    } else Alert.alert('Delete document?', prompt, [
      { text: 'Keep', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: action },
    ]);
  }

  return <SafeAreaView style={styles.safe} edges={['bottom']}><ScrollView contentContainerStyle={styles.scroll}>
    <View style={styles.content}>
      <Text accessibilityRole="header" style={styles.title}>Manage Documents</Text>
      <Text style={styles.muted}>{child ? `Documents for ${child.displayName}` : state.status === 'missing' ? 'Select a PDF to begin your child profile.' : 'Choose a child profile to manage documents.'}</Text>
      {!useFirebaseEmulators && <Text accessibilityRole="alert" style={styles.error}>Local document storage is disabled. Enable the Firebase emulators to use this screen.</Text>}
      {state.status === 'missing' && useFirebaseEmulators && <SectionCard title="Start with a PDF"><Text style={styles.body}>Choose a PDF to start your child's profile. You will review the upload notice before anything is uploaded.</Text><AppButton label="Select PDF" loading={startingProfile} onPress={() => void pickFirstPdf()} style={styles.action} /></SectionCard>}
      {state.status === 'error' && <AppButton label="Retry loading profile" onPress={() => void refresh()} style={styles.action} />}
      {!child && !!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {child && useFirebaseEmulators && <>
        <SectionCard title="Upload a PDF">
          <Text style={styles.body}>Choose a PDF to review its upload notice.</Text>
          <Text style={styles.label}>Category</Text>
          <View style={styles.choices}>{categories.map(value => <AppButton key={value} label={value} variant={category === value ? 'primary' : 'secondary'} onPress={() => setCategory(value)} style={styles.choice} />)}</View>
          <AppButton label="Select PDF" disabled={!policy || busy || offline || !!selected} onPress={() => void pick()} style={styles.action} />
          {selected && policy && <View>
            <Text accessibilityRole="header" style={styles.label}>Review this upload</Text>
            <Text style={styles.body}>{uploadNotice(selected.asset.name, child.displayName, policy)}</Text>
            <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: consent }} onPress={() => setConsent(!consent)} style={styles.checkbox}>
              <Text style={styles.body}>{consent ? '☑' : '□'} I acknowledge this upload notice (version {policy.consentVersion}).</Text>
            </Pressable>
            <AppButton label="Upload this PDF" disabled={!consent || busy || offline} onPress={() => void confirmUpload()} style={styles.action} />
            <AppButton label="Cancel" variant="secondary" disabled={busy} onPress={() => { setSelected(null); setConsent(false); }} style={styles.action} />
          </View>}
          {busy && <View><Text accessibilityRole="alert" style={styles.body}>Uploading {Math.round(progress * 100)}%</Text><AppButton label="Cancel upload" variant="secondary" onPress={cancelUpload} /></View>}
        </SectionCard>
        {loading && <View style={styles.row}><ActivityIndicator color={colors.primary} /><Text style={styles.muted}>Loading documents…</Text></View>}
        {offline && <Text accessibilityRole="alert" style={styles.error}>Offline. Showing cached documents; uploads and edits need a connection.</Text>}
        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        {!loading && items.length === 0 && <Text style={styles.muted}>No documents for this child yet.</Text>}
        {items.map(item => <SectionCard key={item.id} title={item.displayName}>
          <Text style={styles.muted}>{item.originalFilename} · {(item.sizeBytes / 1024 / 1024).toFixed(2)} MiB · {formatDate(item.createdAt)}</Text>
          <Text style={styles.body}>Status: {item.status === 'deleting' ? 'Deletion pending' : item.status === 'needs-ocr' ? 'Needs OCR' : item.status}{item.errorMessage ? ` — ${item.errorMessage}` : ''}</Text>
          {item.status !== 'deleting' && <>
            {editing === item.id ? <View>
              <TextInput accessibilityLabel="Display name" value={name} onChangeText={setName} style={styles.input} maxLength={120} />
              <AppButton label="Save name" onPress={() => void save(item.id, { displayName: name })} />
              <AppButton label="Cancel rename" variant="text" onPress={() => setEditing(null)} />
            </View> : <AppButton label="Rename" variant="secondary" onPress={() => { setEditing(item.id); setName(item.displayName); }} style={styles.action} />}
            <Text style={styles.label}>Category: {item.category}</Text>
            <View style={styles.choices}>{categories.map(value => <AppButton key={value} label={item.category === value ? `${value} selected` : value} variant={item.category === value ? 'primary' : 'secondary'} onPress={() => void save(item.id, { category: value })} style={styles.choice} />)}</View>
            {item.status === 'failed' && <AppButton label="Retry with PDF" disabled={!policy || busy || offline || !!selected} onPress={() => void pick(item.id)} style={styles.action} />}
            <AppButton label="Delete document" variant="text" disabled={!!deleting || offline} onPress={() => remove(item)} style={styles.action} />
          </>}
          {item.status === 'deleting' && <AppButton label={deleting === item.id ? 'Deleting…' : 'Retry deletion'}
            disabled={!!deleting || offline} onPress={() => { void runDelete(child.id, item.id); }} style={styles.action} />}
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
