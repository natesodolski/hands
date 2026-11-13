import type { ChatMessage } from './chatContext';

export type ChatTurn = {
  user: ChatMessage;
  assistantId: string;
  assistant?: ChatMessage;
  userSaved?: boolean;
  assistantSaved?: boolean;
  running?: boolean;
};

type TurnDependencies = {
  save: (message: ChatMessage) => Promise<void>;
  reply: (messageId: string) => Promise<string>;
  onChange: () => void;
  signal: AbortSignal;
};

export function withCancellation<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener('abort', abort);
      reject(new Error('Request cancelled.'));
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

// Keep the user message ID between retries. The callable saves the assistant reply.
export async function runChatTurn(turn: ChatTurn, dependencies: TurnDependencies) {
  if (turn.running) return;
  turn.running = true;
  const checkActive = () => {
    if (dependencies.signal.aborted) throw new Error('Request cancelled.');
  };
  try {
    checkActive();
    if (!turn.userSaved) {
      await withCancellation(dependencies.save(turn.user), dependencies.signal);
      checkActive();
      turn.userSaved = true;
    }
    if (!turn.assistant) {
      const text = await withCancellation(dependencies.reply(turn.user.id), dependencies.signal);
      checkActive();
      turn.assistant = { id: turn.assistantId, sender: 'bot', text, createdAt: Math.max(Date.now(), turn.user.createdAt + 1), kind: 'chat' };
      dependencies.onChange();
    }
    turn.assistantSaved = true;
  } finally {
    turn.running = false;
  }
}
