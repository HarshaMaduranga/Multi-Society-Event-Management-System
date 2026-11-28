import { useEffect, useRef, useState } from 'react';

const QUICK = ['How do I log in?', 'What events are there?', 'What can an Event Head do?'];

export default function ChatWidget({ token }) {
    const [open, setOpen] = useState(false);
    const [messages, setMessages] = useState([]); // {role:'user'|'model', text, error?}
    const [input, setInput] = useState('');
    const [busy, setBusy] = useState(false);
    const listRef = useRef(null);
    const inputRef = useRef(null);

    useEffect(() => {
        if (open) inputRef.current?.focus();
    }, [open]);

    useEffect(() => {
        const el = listRef.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [messages, busy, open]);

    const send = async (raw) => {
        const text = raw.trim();
        if (!text || busy) return;
        const history = messages.filter((m) => !m.error).map(({ role, text: t }) => ({ role, text: t }));
        setMessages((m) => [...m, { role: 'user', text }]);
        setInput('');
        setBusy(true);
        try {
            const res = await fetch('/api/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ message: text, history, token }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'The assistant is not available right now.');
            setMessages((m) => [...m, { role: 'model', text: data.reply }]);
        } catch (err) {
            setMessages((m) => [...m, { role: 'model', text: err.message || 'Something went wrong.', error: true }]);
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="chat-root">
            {open && (
                <section className="chat-panel" role="dialog" aria-label="SocietySync assistant">
                    <header className="chat-head">
                        <strong>SocietySync Assistant</strong>
                        <button type="button" className="chat-close" onClick={() => setOpen(false)} aria-label="Close assistant">
                            ×
                        </button>
                    </header>
                    <div className="chat-list" ref={listRef} aria-live="polite">
                        {messages.length === 0 && (
                            <div className="chat-empty">
                                <p>Hi! Ask me about societies, events, crews or how to use the site.</p>
                                <div className="chat-quick">
                                    {QUICK.map((q) => (
                                        <button type="button" key={q} onClick={() => send(q)}>
                                            {q}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                        {messages.map((m, i) => (
                            <div key={i} className={`chat-msg ${m.role === 'user' ? 'me' : 'bot'}${m.error ? ' err' : ''}`}>
                                {m.text}
                            </div>
                        ))}
                        {busy && <div className="chat-msg bot typing">Thinking…</div>}
                    </div>
                    <form
                        className="chat-form"
                        onSubmit={(e) => {
                            e.preventDefault();
                            send(input);
                        }}
                    >
                        <input
                            ref={inputRef}
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            maxLength={500}
                            placeholder="Type your question…"
                            aria-label="Your question"
                        />
                        <button type="submit" disabled={busy || !input.trim()}>
                            Send
                        </button>
                    </form>
                    <p className="chat-note">AI assistant. It can make mistakes, so please double-check important details.</p>
                </section>
            )}
            <button type="button" className="chat-fab" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
                {open ? 'Close' : 'Ask AI'}
            </button>
        </div>
    );
}
