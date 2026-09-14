import { getAuth } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';

import { db } from '../firebase/firebaseConfig';

export async function getUserQuestionnaire() {
  const user = getAuth().currentUser;
  if (!user) return null;

  const snapshot = await getDoc(doc(db, 'users', user.uid));
  if (snapshot.exists()) {
    return snapshot.data().questionnaire;
  }
  return null;
}

export async function queryGPT(userMessage: string, userAnswers: any): Promise<string> {
  // Development only: client-side environment variables are embedded in the app.
  // Replace this direct request with a server-side endpoint before production.
  const openAIAPIKey = process.env.EXPO_PUBLIC_OPENAI_API_KEY;

  if (!openAIAPIKey) {
    throw new Error('Missing EXPO_PUBLIC_OPENAI_API_KEY');
  }

  const context = `
You are a supportive assistant for a parent of an autistic child.
Use the following background info to personalize responses:

- Child's age: ${userAnswers?.childAge || 'unknown'}
- Diagnosis age: ${userAnswers?.diagnosisAge || 'unknown'}
- Challenges: ${userAnswers?.challenges || 'not provided'}
- Goals: ${userAnswers?.goals || 'not provided'}

User says: "${userMessage}"
  `.trim();

  const body = {
    model: 'gpt-4o',
    messages: [
      {
        role: 'system',
        content: 'You are a compassionate autism support assistant that helps parents of autistic children with difficulties.',
      },
      { role: 'user', content: context },
    ],
    temperature: 0.7,
  };

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${openAIAPIKey}`,
    },
    body: JSON.stringify(body),
  });

  const json = await response.json();
  const reply = json?.choices?.[0]?.message?.content;

  return reply || 'Sorry, something went wrong.';
}
