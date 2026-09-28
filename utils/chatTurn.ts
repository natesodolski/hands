import type { ChatMessage, ChildProfile } from './chatContext';

export type ChatTurn = {
  user: ChatMessage;
  assistantId: string;
  assistant?: ChatMessage;
  history: ChatMessage[];
  profile: ChildProfile;
  userSaved?: boolean;
  assistantSaved?: boolean;
  running?: boolean;
};

type TurnDependencies = {
  save: (message: ChatMessage) => Promise<void>;
  reply: (text: string, profile: ChildProfile, history: ChatMessage[]) => Promise<string>;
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

// Keep the turn between retries. Stable document IDs make writes idempotent.
// If only saving the answer fails, retry saving it without another AI call.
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
      const text = await withCancellation(dependencies.reply(turn.user.text, turn.profile, turn.history), dependencies.signal);
      checkActive();
      turn.assistant = { id: turn.assistantId, sender: 'bot', text, createdAt: Math.max(Date.now(), turn.user.createdAt + 1), kind: 'chat' };
      dependencies.onChange();
    }
    if (!turn.assistantSaved) {
      await withCancellation(dependencies.save(turn.assistant), dependencies.signal);
      checkActive();
      turn.assistantSaved = true;
    }
  } finally {
    turn.running = false;
  }
}
