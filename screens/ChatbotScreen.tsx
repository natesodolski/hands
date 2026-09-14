import { getAuth } from 'firebase/auth';
import { addDoc, collection, doc, getDoc, onSnapshot, orderBy, query, serverTimestamp } from 'firebase/firestore';
import React, { useEffect, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { db } from '../firebase/firebaseConfig';
import { queryGPT } from '../utils/queryGPT';

type Message = {
  id: string;
  sender: 'user' | 'bot';
  text: string;
};

export default function ChatbotScreen() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [userAnswers, setUserAnswers] = useState<any>(null);

  const saveMessage = async (text: string, sender: 'user' | 'bot') => {
    try {
      const auth = getAuth();
      const user = auth.currentUser;
      if (!user) return;

      const messagesRef = collection(
        db,
        'users',
        user.uid,
        'conversations',
        'default',
        'messages'
      );

      await addDoc(messagesRef, {
        sender,
        text,
        timestamp: serverTimestamp(),
      });
    } catch (err) {
      console.error('Error saving message:', err);
    }
  };

  useEffect(() => {
    const loadAnswers = async () => {
      const auth = getAuth();
      const user = auth.currentUser;
      if (!user) return;

      try {
        const userRef = doc(db, 'users', user.uid);
        const snapshot = await getDoc(userRef);
        if (snapshot.exists()) {
          const data = snapshot.data();
          const answers = data?.questionnaire || null;
          setUserAnswers(answers);

          const welcomeText = answers?.childAge
            ? `Welcome back! I remember your child is ${answers.childAge} years old. How can I support you today?`
            : 'Hi! I’m here to support you. How can I help today?';

          const welcomeMsg: Message = {
            id: 'welcome',
            sender: 'bot',
            text: welcomeText,
          };

          setMessages([welcomeMsg]);
          saveMessage(welcomeMsg.text, 'bot');
        }
      } catch (err: any) {
        console.error('Error fetching user data:', err.message);
      }
    };

    const loadMessages = () => {
      const auth = getAuth();
      const user = auth.currentUser;
      if (!user) return;

      const messagesRef = collection(db, 'users', user.uid, 'conversations', 'default', 'messages');
      const q = query(messagesRef, orderBy('timestamp', 'asc'));

      onSnapshot(q, snapshot => {
        const msgs: Message[] = [];
        snapshot.forEach(doc => {
          const data = doc.data();
          msgs.push({
            id: doc.id,
            sender: data.sender,
            text: data.text,
          });
        });
        setMessages(msgs);
      });
    };

    loadAnswers();
    loadMessages();
  }, []);

  const handleSend = async () => {
    const trimmed = input.trim();
    if (!trimmed) return;

    const userMessage: Message = {
      id: Date.now().toString(),
      sender: 'user',
      text: trimmed,
    };
    setMessages(prev => [...prev, userMessage]);
    saveMessage(userMessage.text, 'user');
    setInput('');

    const typingMessage: Message = {
      id: 'typing',
      sender: 'bot',
      text: 'Thinking...',
    };
    setMessages(prev => [...prev, typingMessage]);

    try {
      const replyText = await queryGPT(userMessage.text, userAnswers);

      setMessages(prev => prev.filter(msg => msg.id !== 'typing'));

      const botMessage: Message = {
        id: Date.now().toString() + '_bot',
        sender: 'bot',
        text: replyText,
      };
      setMessages(prev => [...prev, botMessage]);
      saveMessage(botMessage.text, 'bot');
    } catch {
      setMessages(prev => prev.filter(msg => msg.id !== 'typing'));
      const errMessage: Message = {
        id: Date.now().toString() + '_error',
        sender: 'bot',
        text: 'Something went wrong. Please try again.',
      };
      setMessages(prev => [...prev, errMessage]);
      saveMessage(errMessage.text, 'bot');
    }
  };

  const renderItem = ({ item }: { item: Message }) => (
    <View
      style={[
        styles.messageContainer,
        item.sender === 'user' ? styles.userMessage : styles.botMessage,
      ]}
    >
      <Text style={styles.messageText}>{item.text}</Text>
    </View>
  );

  return (
    <SafeAreaView style={{ flex: 1 }}>
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.select({ ios: 'padding', android: undefined })}
      >
        <FlatList
          data={messages}
          renderItem={renderItem}
          keyExtractor={item => item.id}
          contentContainerStyle={styles.messageList}
        />
        <View style={styles.inputContainer}>
          <TextInput
            style={styles.textInput}
            placeholder="Type your message..."
            value={input}
            onChangeText={setInput}
            onSubmitEditing={handleSend}
            returnKeyType="send"
          />
          <TouchableOpacity onPress={handleSend} style={styles.sendButton}>
            <Text style={styles.sendText}>Send</Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f6f8fa',
  },
  messageList: {
    padding: 16,
    paddingBottom: 120,
  },
  messageContainer: {
    padding: 12,
    borderRadius: 12,
    marginVertical: 4,
    maxWidth: '80%',
  },
  userMessage: {
    alignSelf: 'flex-end',
    backgroundColor: '#cce5ff',
  },
  botMessage: {
    alignSelf: 'flex-start',
    backgroundColor: '#e8e8e8',
  },
  messageText: {
    fontSize: 16,
  },
  inputContainer: {
    flexDirection: 'row',
    padding: 12,
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderColor: '#ccc',
  },
  textInput: {
    flex: 1,
    fontSize: 16,
    padding: 8,
    backgroundColor: '#f1f1f1',
    borderRadius: 8,
  },
  sendButton: {
    marginLeft: 8,
    backgroundColor: '#0f4c75',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 8,
    justifyContent: 'center',
  },
  sendText: {
    color: 'white',
    fontWeight: 'bold',
  },
});
