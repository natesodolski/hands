import { getAuth } from 'firebase/auth';
import { doc, limitToLast, onSnapshot, orderBy, query, serverTimestamp, setDoc } from 'firebase/firestore';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, TouchableOpacity, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useActiveChild } from '../firebase/ActiveChildContext';
import { messageRef, messagesRef } from '../firebase/childProfiles';
import { colors, radius, spacing, type } from '../theme';
import { isConversationMessage, MAX_MESSAGE_CHARACTERS, mergeMessages, type ChatMessage } from '../utils/chatContext';
import { runChatTurn, type ChatTurn } from '../utils/chatTurn';
import { ChatRequestError, queryGPT } from '../utils/queryGPT';

export default function ChatbotScreen() {
  const [savedMessages, setSavedMessages] = useState<ChatMessage[]>([]);
  const [pendingMessages, setPendingMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [searchDocuments, setSearchDocuments] = useState(false);
  const [historyReady, setHistoryReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [reload, setReload] = useState(0);
  const [failedTurn, setFailedTurn] = useState<ChatTurn | null>(null);
  const uid = getAuth().currentUser?.uid;
  const { state: childState, refresh } = useActiveChild();
  const childId = childState.status === 'ready' ? childState.child.id : null;
  const activeChildIdRef = useRef(childId);
  activeChildIdRef.current = childId;
  const activeRequest = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const sessionKey = useRef(`${uid}:${childId}`);
  const failedTurnRef = useRef<ChatTurn | null>(null);
  const confirmedIdsRef = useRef(new Set<string>());
  const list = useRef<FlatList<ChatMessage>>(null);
  const composer = useRef<TextInput>(null);
  const nearBottom = useRef(true);

  useEffect(() => {
    mounted.current = true;
    setHistoryReady(false);
    setLoadError(null);
    setSavedMessages([]);
    if (sessionKey.current !== `${uid}:${childId}`) {
      sessionKey.current = `${uid}:${childId}`;
      failedTurnRef.current = null;
      confirmedIdsRef.current.clear();
      setSendError(null);
      setFailedTurn(null);
      setPendingMessages([]);
      setInput('');
      setSearchDocuments(false);
      setIsSending(false);
    }
    if (!uid) {
      setLoadError('Please sign in again to use the assistant.');
      return () => { mounted.current = false; };
    }
    if (!childId) {
      if (childState.status === 'missing') setLoadError('Complete your child profile before using the assistant.');
      if (childState.status === 'legacy') setLoadError('Unable to prepare the child profile for the assistant. Retry loading.');
      if (childState.status === 'error') setLoadError('Unable to load the child profile. Check your connection and retry.');
      return () => { mounted.current = false; };
    }
    const stopMessages = onSnapshot(query(messagesRef(childId), orderBy('timestamp', 'asc'), limitToLast(60)), { includeMetadataChanges: true }, snapshot => {
      const messages: ChatMessage[] = [];
      const confirmedIds = new Set<string>();
      for (const record of snapshot.docs) {
        const data = record.data({ serverTimestamps: 'estimate' });
        if (data.childId !== childId || (data.sender !== 'user' && data.sender !== 'bot') || typeof data.text !== 'string') continue;
        if (!record.metadata.hasPendingWrites) confirmedIds.add(record.id);
        messages.push({
          id: record.id,
          sender: data.sender,
          text: data.text,
          createdAt: typeof data.createdAt === 'number' ? data.createdAt : (data.timestamp?.toMillis?.() ?? 0),
          kind: data.kind === 'chat' || data.kind === 'notice' ? data.kind : undefined,
        });
      }
      confirmedIdsRef.current = confirmedIds;
      const unresolved = failedTurnRef.current;
      if (unresolved) {
        if (confirmedIds.has(unresolved.user.id)) unresolved.userSaved = true;
        if (confirmedIds.has(unresolved.assistantId)) {
          unresolved.assistantSaved = true;
          failedTurnRef.current = null;
          setFailedTurn(null);
          setSendError(null);
        } else {
          setFailedTurn({ ...unresolved });
        }
      }
      setSavedMessages(messages);
      setPendingMessages(previous => previous.filter(message => !confirmedIds.has(message.id)));
      setHistoryReady(true);
    }, () => {
      setHistoryReady(false);
      setLoadError('Unable to load conversation history. Check your connection and retry.');
    });
    return () => {
      mounted.current = false;
      activeRequest.current?.abort();
      activeRequest.current = null;
      stopMessages();
    };
  }, [uid, childId, childState.status, reload]);

  const messages = mergeMessages(savedMessages, pendingMessages).filter(isConversationMessage);
  const ready = !!childId && historyReady && !loadError;
  const canSend = ready && !isSending && !failedTurn;

  const sendTurn = async (turn: ChatTurn) => {
    if (activeRequest.current || !uid || !childId || !ready) return;
    const controller = new AbortController();
    activeRequest.current = controller;
    setIsSending(true);
    setSendError(null);
    setFailedTurn(null);
    failedTurnRef.current = null;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 60000);
    const stillHere = () => mounted.current && activeRequest.current === controller && getAuth().currentUser?.uid === uid && activeChildIdRef.current === childId;
    const publish = () => {
      if (stillHere()) setPendingMessages(previous => mergeMessages(previous, [turn.user, ...(turn.assistant ? [turn.assistant] : [])]));
    };
    publish();
    try {
      await runChatTurn(turn, {
        signal: controller.signal,
        onChange: publish,
        save: async message => {
          if (!stillHere() || controller.signal.aborted) throw new Error('Session ended.');
          try {
            await setDoc(messageRef(childId, message.id), {
              ...message,
              childId,
              kind: 'chat',
              timestamp: serverTimestamp(),
            });
          } catch {
            throw new ChatRequestError(
              'Your message could not be saved. Check your connection and retry.',
              'storage',
            );
          }
        },
        reply: messageId => queryGPT(childId, messageId, { signal: controller.signal }),
      });
    } catch (error) {
      if (stillHere()) {
        if (!turn.assistant || !confirmedIdsRef.current.has(turn.assistantId)) {
          if (confirmedIdsRef.current.has(turn.user.id)) turn.userSaved = true;
          failedTurnRef.current = turn;
          setFailedTurn({ ...turn });
          setSendError(timedOut
            ? 'Sending or saving took too long. Check your connection and retry.'
            : error instanceof ChatRequestError ? error.message : 'Unable to send your message. Please try again.');
        }
      }
    } finally {
      clearTimeout(timer);
      if (stillHere()) {
        activeRequest.current = null;
        setIsSending(false);
      }
    }
  };

  const handleSend = () => {
    const text = input.trim();
    if (!text || !canSend || activeRequest.current || !uid || !childId) return;
    const collectionRef = messagesRef(childId);
    const messageId = doc(collectionRef).id;
    const turn: ChatTurn = {
      user: { id: messageId, sender: 'user', text, createdAt: Date.now(), kind: 'chat', ...(searchDocuments ? { searchDocuments: true } : {}) },
      assistantId: `reply_${messageId}`,
    };
    setInput('');
    void sendTurn(turn);
  };

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    nearBottom.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 100;
  };

  const examples = [
    'What might help with a noisy place?',
    'How can I prepare for a change in routine?',
    'What can I ask at our next support meeting?',
  ];

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}>
          <View style={styles.headerInner}>
            <Text accessibilityRole="header" style={styles.title}>Hands Assistant</Text>
            <Text style={styles.subtitle}>A place to think through your next step.</Text>
          </View>
        </View>
        <FlatList
          ref={list}
          data={messages}
          keyExtractor={item => item.id}
          contentContainerStyle={styles.messageList}
          keyboardShouldPersistTaps="handled"
          onScroll={handleScroll}
          scrollEventThrottle={100}
          onContentSizeChange={() => { if (nearBottom.current) list.current?.scrollToEnd({ animated: false }); }}
          renderItem={({ item }) => (
            <View style={[styles.messageContainer, item.sender === 'user' ? styles.userMessage : styles.botMessage]}>
              <Text style={styles.senderLabel}>{item.sender === 'user' ? 'You' : 'Hands Assistant'}</Text>
              <Text style={styles.messageText} selectable>{item.text}</Text>
            </View>
          )}
          ListEmptyComponent={ready ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>Where would you like to start?</Text>
              <Text style={styles.emptyText}>Ask about a situation on your mind, or use one of these examples to begin.</Text>
              {examples.map(question => (
                <TouchableOpacity key={question} accessibilityRole="button" accessibilityLabel={`Use example: ${question}`} onPress={() => { setInput(question); composer.current?.focus(); }} style={styles.exampleButton}>
                  <Text style={styles.exampleText}>{question}</Text>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}
          ListFooterComponent={isSending ? <View style={styles.loading}><ActivityIndicator color={colors.primary} /><Text style={styles.status}>Hands Assistant is working on your reply…</Text></View> : null}
        />
        {!ready && !loadError && <Text style={styles.status}>Loading your profile and conversation…</Text>}
        {loadError && (
          <View style={styles.errorBox}>
            <Text accessibilityRole="alert" style={styles.errorText}>{loadError}</Text>
            <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: isSending }} disabled={isSending} onPress={() => { void refresh(); setReload(value => value + 1); }} style={styles.retryButton}>
              <Text style={styles.retryText}>Retry loading</Text>
            </TouchableOpacity>
          </View>
        )}
        {sendError && (
          <View style={styles.errorBox}>
            <Text accessibilityRole="alert" style={styles.errorText}>{sendError}</Text>
            {failedTurn && <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: !ready || isSending }} disabled={!ready || isSending} onPress={() => void sendTurn(failedTurn)} style={styles.retryButton}>
              <Text style={styles.retryText}>{failedTurn.assistant ? 'Retry saving answer' : 'Retry message'}</Text>
            </TouchableOpacity>}
          </View>
        )}
        <View style={styles.composerArea}>
          <View style={styles.composerInner}>
            <Text style={styles.composerLabel}>Your message</Text>
            <TouchableOpacity accessibilityRole="checkbox" accessibilityLabel="Search documents" accessibilityState={{ checked: searchDocuments, disabled: !canSend }} disabled={!canSend} onPress={() => setSearchDocuments(value => !value)} style={styles.retryButton}>
              <Text style={styles.retryText}>{searchDocuments ? '☑' : '☐'} Search documents</Text>
            </TouchableOpacity>
            <View style={styles.inputContainer}>
              <TextInput
                ref={composer}
                style={styles.textInput}
                accessibilityLabel="Message Hands Assistant"
                placeholder="Write a message…"
                placeholderTextColor={colors.muted}
                value={input}
                onChangeText={setInput}
                onSubmitEditing={handleSend}
                editable={canSend}
                maxLength={MAX_MESSAGE_CHARACTERS}
                returnKeyType="send"
              />
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Send message" accessibilityState={{ disabled: !canSend || !input.trim(), busy: isSending }} disabled={!canSend || !input.trim()} onPress={handleSend} style={[styles.sendButton, (!canSend || !input.trim()) && styles.disabled]}>
                <Text style={styles.sendText}>Send</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  container: { flex: 1 },
  header: { backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.border, alignItems: 'center', paddingHorizontal: spacing.xl, paddingVertical: spacing.lg },
  headerInner: { width: '100%', maxWidth: 900 },
  title: { ...type.heading, color: colors.text },
  subtitle: { ...type.small, color: colors.muted, marginTop: spacing.xs },
  messageList: { width: '100%', maxWidth: 900, alignSelf: 'center', padding: spacing.lg, paddingBottom: spacing.xl, flexGrow: 1 },
  messageContainer: { padding: spacing.lg, borderRadius: radius.md, marginVertical: spacing.xs, maxWidth: '86%' },
  userMessage: { alignSelf: 'flex-end', backgroundColor: colors.primarySoft, borderBottomRightRadius: spacing.xs },
  botMessage: { alignSelf: 'flex-start', backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderBottomLeftRadius: spacing.xs },
  senderLabel: { ...type.small, color: colors.primary, fontWeight: '700', marginBottom: spacing.xs },
  messageText: { ...type.body, color: colors.text },
  status: { ...type.small, color: colors.muted, padding: spacing.md },
  loading: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, alignSelf: 'center', width: '100%', maxWidth: 900 },
  emptyCard: { alignSelf: 'center', width: '100%', maxWidth: 540, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg, padding: spacing.xl, marginTop: spacing.xxl },
  emptyTitle: { ...type.heading, color: colors.text, marginBottom: spacing.sm },
  emptyText: { ...type.body, color: colors.muted, marginBottom: spacing.lg },
  exampleButton: { minHeight: 48, justifyContent: 'center', backgroundColor: colors.surfaceSoft, borderRadius: radius.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, marginTop: spacing.sm },
  exampleText: { ...type.small, color: colors.primary, fontWeight: '600' },
  errorBox: { backgroundColor: colors.errorSoft, padding: spacing.md, alignSelf: 'center', width: '100%', maxWidth: 900 },
  errorText: { ...type.small, color: colors.error },
  retryButton: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start', paddingHorizontal: spacing.sm },
  retryText: { ...type.label, color: colors.primary },
  composerArea: { backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border, alignItems: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
  composerInner: { width: '100%', maxWidth: 900 },
  composerLabel: { ...type.small, fontWeight: '700', color: colors.text, marginBottom: spacing.sm },
  inputContainer: { flexDirection: 'row', alignItems: 'center' },
  textInput: { flex: 1, minHeight: 48, ...type.body, color: colors.text, paddingHorizontal: spacing.lg, backgroundColor: colors.background, borderColor: colors.border, borderWidth: 1, borderRadius: radius.sm },
  sendButton: { marginLeft: spacing.sm, minHeight: 48, minWidth: 70, backgroundColor: colors.primary, paddingHorizontal: spacing.lg, borderRadius: radius.sm, justifyContent: 'center', alignItems: 'center' },
  sendText: { ...type.label, color: colors.surface },
  disabled: { opacity: 0.5 },
});
