import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { useActiveChild } from '../firebase/ActiveChildContext';
import { createNamedChildProfile, listChildProfiles, MAX_CHILD_PROFILE_NAME_LENGTH, renameChildProfile, type ChildProfile } from '../firebase/childProfiles';
import { colors, radius, spacing, type } from '../theme';
import AppButton from './AppButton';
import AppInput from './AppInput';
import SectionCard from './SectionCard';

type ProfileForm = { mode: 'create' } | { mode: 'rename'; childId: string };

function profileName(child: ChildProfile) {
  return child.displayName.trim() || 'Child profile';
}

export default function ChildProfileSwitcher() {
  const { state, selectChild, refresh } = useActiveChild();
  const active = state.status === 'ready' ? state.child : null;
  const [expanded, setExpanded] = useState(false);
  const [profiles, setProfiles] = useState<ChildProfile[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [switching, setSwitching] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState(false);
  const [form, setForm] = useState<ProfileForm | null>(null);
  const [name, setName] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const request = useRef(0);
  const selecting = useRef(false);
  const busy = !!switching || saving;

  useEffect(() => () => { request.current++; }, []);

  useEffect(() => {
    if (form?.mode === 'rename' && state.status === 'ready' && form.childId !== state.child.id && !saving) {
      setForm(null);
      setName('');
      setFormError('');
    }
  }, [form, state, saving]);

  const loadProfiles = async () => {
    if (selecting.current) return;
    const current = ++request.current;
    setExpanded(true);
    setStatus('loading');
    setSwitchError(false);
    setNotice('');
    try {
      const result = await listChildProfiles();
      if (current !== request.current) return;
      setProfiles(result);
      setStatus('ready');
    } catch {
      if (current === request.current) setStatus('error');
    }
  };

  const choose = async (childId: string) => {
    if (selecting.current || childId === active?.id) return;
    selecting.current = true;
    const current = ++request.current;
    setSwitching(childId);
    setSwitchError(false);
    try {
      await selectChild(childId);
      if (current === request.current) setExpanded(false);
    } catch {
      if (current === request.current) setSwitchError(true);
    } finally {
      selecting.current = false;
      if (current === request.current) setSwitching(null);
    }
  };

  const openForm = (mode: 'rename' | 'create') => {
    if (selecting.current || (mode === 'rename' && !active)) return;
    request.current++;
    setExpanded(false);
    setForm(mode === 'rename' ? { mode, childId: active!.id } : { mode });
    setName(mode === 'rename' ? active!.displayName : '');
    setFormError('');
    setNotice('');
  };

  const saveProfile = async () => {
    if (!form || selecting.current) return;
    const normalized = name.trim();
    if (!normalized || normalized.length > MAX_CHILD_PROFILE_NAME_LENGTH) {
      setFormError('Enter a profile name between 1 and 120 characters.');
      return;
    }
    selecting.current = true;
    const current = ++request.current;
    setSaving(true);
    setFormError('');
    try {
      if (form.mode === 'rename') await renameChildProfile(form.childId, normalized);
      else await createNamedChildProfile(normalized);
      if (current !== request.current) return;
      setForm(null);
      setProfiles([]);
      setNotice(form.mode === 'rename' ? 'Profile name saved.' : 'Profile created and selected. You can now add questionnaire answers or documents.');
      await refresh();
    } catch {
      if (current === request.current) setFormError(form.mode === 'rename'
        ? 'We could not save the profile name. Your name is still here. Try again.'
        : 'We could not create the profile. Your name is still here. Try again.');
    } finally {
      selecting.current = false;
      if (current === request.current) setSaving(false);
    }
  };

  if (state.status === 'signedOut' || state.status === 'legacy' || (state.status === 'loading' && !busy)) return null;

  return (
    <SectionCard title="Active child profile">
      <View style={styles.currentRow}>
        <Text style={styles.currentName}>{active ? profileName(active) : busy ? 'Updating profile...' : 'No profile selected'}</Text>
        <AppButton
          label={expanded ? 'Cancel' : 'Switch profile'}
          variant="secondary"
          disabled={busy || !!form}
          onPress={() => {
            if (selecting.current || form) return;
            if (expanded) { request.current++; setExpanded(false); }
            else void loadProfiles();
          }}
        />
      </View>
      {!form && <View style={styles.actions}>
        {active && <AppButton label="Rename profile" variant="text" disabled={busy} onPress={() => openForm('rename')} />}
        <AppButton label="Create new profile" variant="text" disabled={busy || (state.status !== 'ready' && state.status !== 'missing')} onPress={() => openForm('create')} />
      </View>}
      {form && <View style={styles.form}>
        <Text accessibilityRole="header" style={styles.name}>{form.mode === 'rename' ? 'Name the current profile' : 'Create a child profile'}</Text>
        {form.mode === 'create' && <Text style={styles.hint}>The new profile will be selected. You can add questionnaire answers or documents afterward.</Text>}
        <AppInput
          label="Profile name"
          hint="Use a name or nickname, up to 120 characters."
          placeholder="Enter a profile name"
          value={name}
          onChangeText={value => { setName(value); setFormError(''); }}
          maxLength={MAX_CHILD_PROFILE_NAME_LENGTH}
          editable={!saving}
          autoFocus
          onSubmitEditing={() => void saveProfile()}
          error={formError}
        />
        <View style={styles.actions}>
          <AppButton label={form.mode === 'rename' ? 'Save name' : 'Create profile'} loading={saving} disabled={saving} onPress={() => void saveProfile()} />
          <AppButton label="Cancel" variant="text" disabled={saving} onPress={() => { setForm(null); setName(''); setFormError(''); }} />
        </View>
      </View>}
      {!!notice && <Text accessibilityLiveRegion="polite" style={styles.success}>{notice}</Text>}
      {expanded && <View style={styles.choices}>
        <Text style={styles.hint}>Choose a saved child profile. The profile, documents, and Assistant conversation will follow your selection.</Text>
        {status === 'loading' && <ActivityIndicator color={colors.primary} accessibilityLabel="Loading child profiles" />}
        {status === 'error' && <View>
          <Text accessibilityRole="alert" style={styles.error}>We could not load your child profiles. Check your connection and try again.</Text>
          <AppButton label="Retry profiles" variant="text" onPress={() => void loadProfiles()} />
        </View>}
        {status === 'ready' && <View accessibilityRole="radiogroup" accessibilityLabel="Child profiles">
          {profiles.length === 0 && <Text style={styles.hint}>No saved child profiles are available.</Text>}
          {profiles.map(child => {
            const selected = child.id === active?.id;
            const duplicateName = profiles.some(other => other.id !== child.id && profileName(other) === profileName(child));
            const label = `${profileName(child)}${duplicateName ? ` (${child.id})` : ''}`;
            return <Pressable
              key={child.id}
              accessibilityRole="radio"
              accessibilityLabel={label}
              accessibilityState={{ checked: selected, disabled: !!switching, busy: switching === child.id }}
              disabled={!!switching}
              onPress={() => void choose(child.id)}
              style={({ pressed }) => [styles.option, selected && styles.selected, pressed && styles.pressed, !!switching && styles.disabled]}
            >
              <View style={styles.optionName}>
                <Text style={styles.name}>{profileName(child)}</Text>
                {duplicateName && <Text style={styles.hint}>Profile: {child.id}</Text>}
              </View>
              {switching === child.id ? <ActivityIndicator color={colors.primary} accessibilityLabel="Switching child profile" /> : selected && <Text style={styles.selectedLabel}>Selected</Text>}
            </Pressable>;
          })}
          {profiles.length === 1 && active?.id === profiles[0].id && <Text style={styles.hint}>This is the only saved child profile on this account.</Text>}
        </View>}
        {switchError && <Text accessibilityRole="alert" style={styles.error}>We could not switch profiles. Your current profile is still selected. Try again.</Text>}
      </View>}
    </SectionCard>
  );
}

const styles = StyleSheet.create({
  currentRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.md },
  currentName: { ...type.body, color: colors.text, flexShrink: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  form: { marginTop: spacing.lg, gap: spacing.sm },
  choices: { marginTop: spacing.lg, gap: spacing.md },
  hint: { ...type.small, color: colors.muted, marginBottom: spacing.sm },
  option: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, marginBottom: spacing.sm },
  selected: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  pressed: { backgroundColor: colors.surfaceSoft },
  optionName: { flex: 1 },
  name: { ...type.label, color: colors.text },
  selectedLabel: { ...type.small, color: colors.primary, fontWeight: '700' },
  disabled: { opacity: 0.55 },
  error: { ...type.small, color: colors.error },
  success: { ...type.small, color: colors.success, marginTop: spacing.md },
});
