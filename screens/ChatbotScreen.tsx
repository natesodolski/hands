import { getAuth } from 'firebase/auth';
import { collection, doc, limitToLast, onSnapshot, orderBy, query, serverTimestamp, setDoc } from 'firebase/firestore';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { db } from '../firebase/firebaseConfig';
import { isConversationMessage, MAX_MESSAGE_CHARACTERS, mergeMessages, readChildProfile, type ChatMessage, type ChildProfile } from '../utils/chatContext';
import { runChatTurn, type ChatTurn } from '../utils/chatTurn';
import { ChatRequestError, getChatConfiguration, queryGPT } from '../utils/queryGPT';

export default function ChatbotScreen() {
  const [savedMessages, setSavedMessages] = useState<ChatMessage[]>([]);
  const [pendingMessages, setPendingMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [profile, setProfile] = useState<ChildProfile>({});
  const [profileReady, setProfileReady] = useState(false);
  const [historyReady, setHistoryReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [reload, setReload] = useState(0);
  const [failedTurn, setFailedTurn] = useState<ChatTurn | null>(null);
  const uid = getAuth().currentUser?.uid;
  const activeRequest = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const sessionUid = useRef(uid);
  const failedTurnRef = useRef<ChatTurn | null>(null);
  const confirmedIdsRef = useRef(new Set<string>());
  const list = useRef<FlatList<ChatMessage>>(null);

  useEffect(() => {
    mounted.current = true;
    setProfileReady(false);
    setHistoryReady(false);
    setLoadError(null);
    setSavedMessages([]);
    setProfile({});
    if (sessionUid.current !== uid) {
      sessionUid.current = uid;
      failedTurnRef.current = null;
      confirmedIdsRef.current.clear();
      setSendError(null);
      setFailedTurn(null);
      setPendingMessages([]);
      setInput('');
    }
    if (!uid) {
      setLoadError('Please sign in again to use the assistant.');
      return () => { mounted.current = false; };
    }

    const stopProfile = onSnapshot(doc(db, 'users', uid), snapshot => {
      setProfile(readChildProfile(snapshot.data()?.questionnaire));
      setProfileReady(true);
    }, () => {
      setProfileReady(false);
      setLoadError('Unable to load the child profile. Check your connection and retry.');
    });
    const messagesRef = collection(db, 'users', uid, 'conversations', 'default', 'messages');
    const stopMessages = onSnapshot(query(messagesRef, orderBy('timestamp', 'asc'), limitToLast(60)), { includeMetadataChanges: true }, snapshot => {
      const messages: ChatMessage[] = [];
      const confirmedIds = new Set<string>();
      for (const record of snapshot.docs) {
        const data = record.data({ serverTimestamps: 'estimate' });
        if (!record.metadata.hasPendingWrites) confirmedIds.add(record.id);
        if ((data.sender !== 'user' && data.sender !== 'bot') || typeof data.text !== 'string') continue;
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
      stopProfile();
      stopMessages();
    };
  }, [uid, reload]);

  const messages = mergeMessages(savedMessages, pendingMessages).filter(isConversationMessage);
  const ready = profileReady && historyReady && !loadError;
  const canSend = ready && !isSending && (!failedTurn || (failedTurn.userSaved && !failedTurn.assistant));

  const sendTurn = async (turn: ChatTurn) => {
    if (activeRequest.current || !uid || !ready) return;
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
    const stillHere = () => mounted.current && activeRequest.current === controller && getAuth().currentUser?.uid === uid;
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
            await setDoc(doc(db, 'users', uid, 'conversations', 'default', 'messages', message.id), {
              ...message,
              kind: 'chat',
              timestamp: serverTimestamp(),
            });
          } catch {
            throw new ChatRequestError(
              message.sender === 'bot'
                ? 'Your answer is shown, but could not be saved. Retry saving it before continuing.'
                : 'Your message could not be saved. Check your connection and retry.',
              'storage',
            );
          }
        },
        reply: (text, answers, history) => queryGPT(text, answers, history, { signal: controller.signal }),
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
    if (!text || !canSend || activeRequest.current || !uid) return;
    try {
      getChatConfiguration();
    } catch (error) {
      setSendError(error instanceof Error ? error.message : 'The assistant is not configured yet.');
      return;
    }
    const messagesRef = collection(db, 'users', uid, 'conversations', 'default', 'messages');
    const turn: ChatTurn = {
      user: { id: doc(messagesRef).id, sender: 'user', text, createdAt: Date.now(), kind: 'chat' },
      assistantId: doc(messagesRef).id,
      history: messages,
      profile,
    };
    setInput('');
    void sendTurn(turn);
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <FlatList
          ref={list}
          data={messages}
          keyExtractor={item => item.id}
          contentContainerStyle={styles.messageList}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
          renderItem={({ item }) => (
            <View style={[styles.messageContainer, item.sender === 'user' ? styles.userMessage : styles.botMessage]}>
              <Text style={styles.messageText} selectable>{item.text}</Text>
            </View>
          )}
          ListEmptyComponent={ready ? <Text style={styles.status}>Hi, I’m Hands Assistant. How can I support you and your child today?</Text> : null}
          ListFooterComponent={isSending ? <View style={styles.loading}><ActivityIndicator color="#0f4c75" /><Text style={styles.status}>Working on your message…</Text></View> : null}
        />
        {!ready && !loadError && <Text style={styles.status}>Loading your profile and conversation…</Text>}
        {loadError && (
          <View style={styles.errorBox}>
            <Text accessibilityRole="alert" style={styles.errorText}>{loadError}</Text>
            <TouchableOpacity accessibilityRole="button" disabled={isSending} onPress={() => setReload(value => value + 1)} style={styles.retryButton}>
              <Text style={styles.retryText}>Retry loading</Text>
            </TouchableOpacity>
          </View>
        )}
        {sendError && (
          <View style={styles.errorBox}>
            <Text accessibilityRole="alert" style={styles.errorText}>{sendError}</Text>
            {failedTurn && <TouchableOpacity accessibilityRole="button" disabled={!ready || isSending} onPress={() => void sendTurn(failedTurn)} style={styles.retryButton}>
              <Text style={styles.retryText}>{failedTurn.assistant ? 'Retry saving answer' : 'Retry message'}</Text>
            </TouchableOpacity>}
          </View>
        )}
        <View style={styles.inputContainer}>
          <TextInput
            style={styles.textInput}
            accessibilityLabel="Message Hands Assistant"
            placeholder="Type your message…"
            value={input}
            onChangeText={setInput}
            onSubmitEditing={handleSend}
            editable={canSend}
            maxLength={MAX_MESSAGE_CHARACTERS}
            returnKeyType="send"
          />
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Send message" disabled={!canSend || !input.trim()} onPress={handleSend} style={[styles.sendButton, (!canSend || !input.trim()) && styles.disabled]}>
            <Text style={styles.sendText}>Send</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  container: { flex: 1, backgroundColor: '#f6f8fa' },
  messageList: { padding: 16, paddingBottom: 24, flexGrow: 1 },
  messageContainer: { padding: 12, borderRadius: 12, marginVertical: 4, maxWidth: '85%' },
  userMessage: { alignSelf: 'flex-end', backgroundColor: '#cce5ff' },
  botMessage: { alignSelf: 'flex-start', backgroundColor: '#e8e8e8' },
  messageText: { fontSize: 16, lineHeight: 23 },
  status: { color: '#526570', padding: 12, fontSize: 15 },
  loading: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12 },
  errorBox: { backgroundColor: '#fff2ee', padding: 12 },
  errorText: { color: '#922d20', fontSize: 14 },
  retryButton: { paddingVertical: 12, alignSelf: 'flex-start' },
  retryText: { color: '#0f4c75', fontWeight: '600' },
  inputContainer: { flexDirection: 'row', padding: 12, backgroundColor: '#fff', borderTopWidth: 1, borderColor: '#ccc' },
  textInput: { flex: 1, fontSize: 16, padding: 8, backgroundColor: '#f1f1f1', borderRadius: 8 },
  sendButton: { marginLeft: 8, backgroundColor: '#0f4c75', paddingVertical: 10, paddingHorizontal: 16, borderRadius: 8, justifyContent: 'center' },
  sendText: { color: 'white', fontWeight: 'bold' },
  disabled: { opacity: 0.45 },
});
