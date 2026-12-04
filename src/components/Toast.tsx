import { useEffect, useState } from 'react';

type Listener = (message: string) => void;
const listeners = new Set<Listener>();

export function toast(message: string): void {
  listeners.forEach((listener) => listener(message));
}

export function Toaster() {
  const [messages, setMessages] = useState<{ id: number; text: string }[]>([]);

  useEffect(() => {
    const listener: Listener = (text) => {
      const id = Date.now() + Math.random();
      setMessages((current) => [...current, { id, text }]);
      window.setTimeout(() => {
        setMessages((current) => current.filter((message) => message.id !== id));
      }, 3600);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  return (
    <div className="toast-wrap" aria-live="polite">
      {messages.map((message) => (
        <div key={message.id} className="toast">
          {message.text}
        </div>
      ))}
    </div>
  );
}
