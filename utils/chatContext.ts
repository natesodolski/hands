export type ChatMessage = {
  id: string;
  sender: 'user' | 'bot';
  text: string;
  createdAt: number;
  kind?: 'chat' | 'notice';
  searchDocuments?: boolean;
};

export const MAX_MESSAGE_CHARACTERS = 4000;

// Older versions persisted UI greetings and failures without a message kind.
export function isConversationMessage(message: ChatMessage): boolean {
  if (!message.text.trim() || message.kind === 'notice') return false;
  if (message.sender === 'user' || message.kind === 'chat') return true;
  return ![
    'Thinking...',
    'Something went wrong. Please try again.',
    'Sorry, something went wrong.',
    'Hi! I’m here to support you. How can I help today?',
  ].includes(message.text) &&
    !/^Welcome back! I remember your child is .* years old\. How can I support you today\?$/.test(message.text);
}

export function mergeMessages(saved: ChatMessage[], pending: ChatMessage[]): ChatMessage[] {
  const byId = new Map(pending.map(message => [message.id, message]));
  for (const message of saved) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}
