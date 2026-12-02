// Chat panel for online games (S5-01, F17).
// Players and spectators share one room log; history arrives with the join
// ack and live messages via chat:message. Text is rendered as plain text only:
// React escapes it by default — never use dangerouslySetInnerHTML here
// (invariant #10), so markup in a message stays inert.
import { CHAT_MAX_LEN, type ChatMessage, type Role } from '@chess350/core';
import { useEffect, useRef, useState, type FormEvent } from 'react';

export interface ChatPanelProps {
  messages: ChatMessage[];
  /** Our own role, to tag our messages "you". Null while joining. */
  ownRole: Role | null;
  /** True while disconnected (moves and chat both wait for the socket). */
  disabled: boolean;
  onSend: (text: string) => void;
}

function senderLabel(from: Role, ownRole: Role | null): string {
  const name = from === 'spectator' ? 'Spectator' : from === 'white' ? 'White' : 'Black';
  return ownRole !== null && from === ownRole ? `${name} (you)` : name;
}

export function ChatPanel({ messages, ownRole, disabled, onSend }: ChatPanelProps) {
  const [draft, setDraft] = useState('');
  const logRef = useRef<HTMLOListElement>(null);
  const prevLength = useRef(0);
  const prevHeight = useRef(0);

  // Stick to the bottom for new arrivals — unless the user has scrolled up to
  // read history, in which case leave them alone. A fresh (re)join always
  // starts at the latest message. Comparing against the *previous* height
  // keeps rapid bursts stuck instead of stranding them mid-list.
  useEffect(() => {
    const log = logRef.current;
    const wasEmpty = prevLength.current === 0;
    prevLength.current = messages.length;
    if (!log || messages.length === 0) return;
    const wasAtBottom = prevHeight.current - log.scrollTop - log.clientHeight < 48;
    prevHeight.current = log.scrollHeight;
    if (wasEmpty || wasAtBottom) log.scrollTop = log.scrollHeight;
  }, [messages.length]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || disabled) return;
    onSend(text);
    setDraft('');
  };

  return (
    <section aria-label="Chat" className="chat">
      <ol ref={logRef} className="chat-log" data-testid="chat-log" aria-live="polite">
        {messages.length === 0 && <li className="muted small">No messages yet. Say hello!</li>}
        {messages.map((m) => {
          const own = ownRole !== null && m.from === ownRole;
          return (
            <li key={m.id} className={own ? 'chat-message own' : 'chat-message'}>
              <span className="chat-bubble">
                <span className="chat-sender">{senderLabel(m.from, ownRole)}</span>{' '}
                <span>{m.text}</span>
              </span>
            </li>
          );
        })}
      </ol>
      <form className="chat-form" onSubmit={submit}>
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={disabled ? 'Reconnecting…' : 'Message everyone'}
          aria-label="Chat message"
          maxLength={CHAT_MAX_LEN}
          disabled={disabled}
          autoComplete="off"
        />
        <button type="submit" className="secondary" disabled={disabled || draft.trim() === ''}>
          Send
        </button>
      </form>
    </section>
  );
}
