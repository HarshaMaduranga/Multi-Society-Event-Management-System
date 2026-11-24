import { useEffect, useId, useRef, useState } from 'react';
import { deadlineInfo, filterTasks, isOverdue } from './utils.js';

/* ------------------------------------------------------------------
   Modal – a real React form dialog (replaces the old innerHTML modals)
   - auto-focuses the first field
   - Enter submits, Esc closes
   - Tab is trapped inside the dialog
   - validation errors show inside the dialog (no extra "Error" popups)
   - onSubmit may return a string (or a Promise of one) => shown as an error and the dialog stays open
   - while an async onSubmit is running the buttons are disabled
------------------------------------------------------------------- */
export function Modal({
    title,
    message,
    fields = [],
    submitLabel = 'OK',
    cancelLabel = 'Cancel',
    showCancel = false,
    danger = false,
    onSubmit,
    onClose,
}) {
    const [values, setValues] = useState(() => {
        const initial = {};
        fields.forEach((f) => {
            initial[f.name] = f.defaultValue ?? (f.type === 'select' ? (f.options?.[0]?.value ?? '') : '');
        });
        return initial;
    });
    const [error, setError] = useState('');
    const [revealed, setRevealed] = useState({});
    const [busy, setBusy] = useState(false);
    const boxRef = useRef(null);
    const formRef = useRef(null);
    const uid = useId();

    useEffect(() => {
        const previous = document.activeElement;
        const box = boxRef.current;
        const first = box?.querySelector('input, select, textarea');
        (first || box?.querySelector('[data-autofocus]'))?.focus();
        return () => {
            if (previous && typeof previous.focus === 'function' && document.contains(previous)) previous.focus();
        };
    }, []);

    const handleKeyDown = (e) => {
        if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
            return;
        }
        if (e.key === 'Tab') {
            const items = boxRef.current?.querySelectorAll('button:not([disabled]), input, select, textarea');
            if (!items || items.length === 0) return;
            const first = items[0];
            const last = items[items.length - 1];
            if (e.shiftKey && document.activeElement === first) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault();
                first.focus();
            }
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (busy) return;
        for (const f of fields) {
            if (f.required && !String(values[f.name] ?? '').trim()) {
                setError(`${f.label} is required.`);
                formRef.current?.elements[f.name]?.focus();
                return;
            }
        }
        setBusy(true);
        let result;
        try {
            result = onSubmit ? await onSubmit(values) : undefined;
        } catch (err) {
            result = err?.message || 'Something went wrong. Please try again.';
        }
        setBusy(false);
        if (typeof result === 'string') {
            setError(result);
            return;
        }
        onClose();
    };

    const setValue = (name, value) => {
        setValues((v) => ({ ...v, [name]: value }));
        setError('');
    };

    return (
        <div
            className="modal-overlay"
            onKeyDown={handleKeyDown}
            onMouseDown={(e) => {
                // Only dismiss on backdrop click when there is nothing typed in
                if (e.target === e.currentTarget && fields.length === 0) onClose();
            }}
        >
            <div className="modal-box" role="dialog" aria-modal="true" aria-labelledby={`${uid}-title`} ref={boxRef}>
                <h3 id={`${uid}-title`}>{title}</h3>
                {message && <p className="modal-message">{message}</p>}
                <form ref={formRef} onSubmit={handleSubmit} noValidate>
                    {fields.map((f) => {
                        const id = `${uid}-${f.name}`;
                        return (
                            <div className="field" key={f.name}>
                                <label htmlFor={id}>{f.label}</label>
                                {f.type === 'select' ? (
                                    <select id={id} name={f.name} value={values[f.name]} onChange={(e) => setValue(f.name, e.target.value)}>
                                        {f.options.map((o) => (
                                            <option key={o.value} value={o.value}>
                                                {o.label}
                                            </option>
                                        ))}
                                    </select>
                                ) : f.type === 'password' ? (
                                    <div className="pw-wrap">
                                        <input
                                            id={id}
                                            name={f.name}
                                            type={revealed[f.name] ? 'text' : 'password'}
                                            value={values[f.name]}
                                            placeholder={f.placeholder}
                                            autoComplete={f.autoComplete || 'off'}
                                            onChange={(e) => setValue(f.name, e.target.value)}
                                        />
                                        <button
                                            type="button"
                                            className="pw-toggle"
                                            aria-pressed={!!revealed[f.name]}
                                            onClick={() => setRevealed((r) => ({ ...r, [f.name]: !r[f.name] }))}
                                        >
                                            {revealed[f.name] ? 'Hide' : 'Show'}
                                        </button>
                                    </div>
                                ) : (
                                    <input
                                        id={id}
                                        name={f.name}
                                        type={f.type || 'text'}
                                        value={values[f.name]}
                                        placeholder={f.placeholder}
                                        autoComplete="off"
                                        onChange={(e) => setValue(f.name, e.target.value)}
                                    />
                                )}
                                {f.hint && <small className="field-hint">{f.hint}</small>}
                            </div>
                        );
                    })}
                    {error && (
                        <div className="form-error" role="alert">
                            {error}
                        </div>
                    )}
                    <div className="modal-actions">
                        {showCancel && (
                            <button type="button" className="action-btn secondary" onClick={onClose} disabled={busy}>
                                {cancelLabel}
                            </button>
                        )}
                        <button type="submit" className={`action-btn${danger ? ' danger' : ''}`} data-autofocus disabled={busy}>
                            {busy ? 'Please wait…' : submitLabel}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}

/* ---------- Toasts (small non-blocking messages) ---------- */
export function ToastStack({ toasts, onDismiss }) {
    return (
        <div className="toast-stack" role="status" aria-live="polite">
            {toasts.map((t) => (
                <div key={t.id} className={`toast toast-${t.type}`}>
                    <span>{t.message}</span>
                    <button type="button" aria-label="Dismiss notification" onClick={() => onDismiss(t.id)}>
                        ×
                    </button>
                </div>
            ))}
        </div>
    );
}

/* ---------- Small building blocks ---------- */
export function ProgressBar({ value, label }) {
    return (
        <div className="progress-container" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-label={label}>
            <div className="progress-bar" style={{ width: `${value}%` }} />
        </div>
    );
}

export function StatusChip({ tone = 'neutral', children }) {
    return <span className={`chip chip-${tone}`}>{children}</span>;
}

export function Notice({ tone = 'info', children }) {
    return <div className={`notice notice-${tone}`}>{children}</div>;
}

export function StatTiles({ stats }) {
    const tiles = [
        { label: 'Total', value: stats.total, tone: 'neutral' },
        { label: 'Pending', value: stats.pending, tone: 'soon' },
        { label: 'Overdue', value: stats.overdue, tone: 'overdue' },
        { label: 'Done', value: stats.done, tone: 'done' },
    ];
    return (
        <div className="stat-tiles">
            {tiles.map((t) => (
                <div key={t.label} className={`stat-tile stat-${t.tone}`}>
                    <strong>{t.value}</strong>
                    <span>{t.label}</span>
                </div>
            ))}
        </div>
    );
}

export function Tabs({ tabs, value, onChange }) {
    return (
        <div className="tabs" role="tablist">
            {tabs.map((t) => (
                <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={value === t.id}
                    className={`tab${value === t.id ? ' active' : ''}`}
                    onClick={() => onChange(t.id)}
                >
                    {t.label}
                    {t.badge ? <span className="tab-badge">{t.badge}</span> : null}
                </button>
            ))}
        </div>
    );
}

export function FilterBar({ tasks, value, onChange }) {
    const counts = {
        all: tasks.length,
        pending: filterTasks(tasks, 'pending').length,
        overdue: tasks.filter(isOverdue).length,
        done: filterTasks(tasks, 'done').length,
    };
    const options = [
        ['all', 'All'],
        ['pending', 'Pending'],
        ['overdue', 'Overdue'],
        ['done', 'Done'],
    ];
    return (
        <div className="filter-bar" role="group" aria-label="Filter tasks">
            {options.map(([key, label]) => (
                <button
                    key={key}
                    type="button"
                    className={`filter-chip${value === key ? ' active' : ''}`}
                    aria-pressed={value === key}
                    onClick={() => onChange(key)}
                >
                    {label} <span>{counts[key]}</span>
                </button>
            ))}
        </div>
    );
}

/* One task row.
   - onToggle given  => big checkbox (the owner ticks it off)
   - no onToggle     => read-only Done / Pending badge (managers watching progress)
   - onDelete given  => delete button (the person who assigned it) */
export function TaskItem({ task, onToggle, onDelete }) {
    const info = deadlineInfo(task);
    const body = (
        <span className="task-info">
            <strong>{task.text}</strong>
            {info && <span className={`deadline deadline-${info.tone}`}>{info.label}</span>}
        </span>
    );
    return (
        <li className={`task-item${task.done ? ' is-done' : ''}${info?.tone === 'overdue' ? ' is-overdue' : ''}`}>
            {onToggle ? (
                <label className="task-check">
                    <input type="checkbox" checked={task.done} onChange={onToggle} />
                    {body}
                </label>
            ) : (
                <>
                    {body}
                    <StatusChip tone={task.done ? 'ok' : 'warn'}>{task.done ? 'Done' : 'Pending'}</StatusChip>
                </>
            )}
            {onDelete && (
                <button type="button" className="icon-btn" aria-label={`Delete task: ${task.text}`} onClick={onDelete}>
                    Delete
                </button>
            )}
        </li>
    );
}

/* ---------- Brand + icons + stepper ---------- */
export function BrandMark() {
    return (
        <svg className="brand-mark" viewBox="0 0 48 48" aria-hidden="true">
            <defs>
                <linearGradient id="bm-grad" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#4f46e5" />
                    <stop offset="1" stopColor="#14b8a6" />
                </linearGradient>
            </defs>
            <rect width="48" height="48" rx="14" fill="url(#bm-grad)" />
            <path d="M13 25l7 7 15-16" fill="none" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
    );
}

const ICON_PATHS = {
    user: <><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" /></>,
    users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6" /><circle cx="17.5" cy="9" r="2.5" /><path d="M17 14.2c2.8.2 4.5 2.1 4.5 4.8" /></>,
    flag: <><path d="M5 21V4" /><path d="M5 5c4-2 7 2 11 0v8c-4 2-7-2-11 0" /></>,
    shield: <><path d="M12 3l8 3v6c0 4.5-3.2 7.9-8 9-4.8-1.1-8-4.5-8-9V6z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></>,
};

export function Icon({ name }) {
    return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {ICON_PATHS[name]}
        </svg>
    );
}

// steps: array of labels, current: 0-based index of the active step
export function Stepper({ steps, current }) {
    return (
        <ol className="stepper" aria-label="Progress" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {steps.map((label, i) => (
                <li key={label} className={`stepper-item${i < current ? ' done' : ''}${i === current ? ' current' : ''}`} aria-current={i === current ? 'step' : undefined}>
                    <span className="stepper-dot">{i < current ? '✓' : i + 1}</span>
                    {label}
                    {i < steps.length - 1 && <span className="stepper-line" aria-hidden="true" />}
                </li>
            ))}
        </ol>
    );
}

export function PasswordField({ id, label, value, onChange, autoComplete = 'off', hint }) {
    const [shown, setShown] = useState(false);
    return (
        <div className="field">
            <label htmlFor={id}>{label}</label>
            <div className="pw-wrap">
                <input id={id} type={shown ? 'text' : 'password'} value={value} onChange={onChange} autoComplete={autoComplete} />
                <button type="button" className="pw-toggle" aria-pressed={shown} onClick={() => setShown((s) => !s)}>
                    {shown ? 'Hide' : 'Show'}
                </button>
            </div>
            {hint && <small className="field-hint">{hint}</small>}
        </div>
    );
}

/* ---------- Shown when the .env file with the Supabase keys is missing ---------- */
export function SetupScreen() {
    return (
        <main className="container setup-screen">
            <div className="setup-card">
                <BrandMark />
                <h1>
                    Club<span>Sync</span> needs a database
                </h1>
                <p>The app is not connected to Supabase yet. It only takes a few minutes:</p>
                <ol>
                    <li>
                        Create a free project at <strong>supabase.com</strong>.
                    </li>
                    <li>
                        Open <strong>SQL Editor</strong>, paste the whole file <code>supabase/schema.sql</code> and press <strong>Run</strong>.
                    </li>
                    <li>
                        Open <strong>Project Settings → API</strong> and copy the <em>Project URL</em> and the <em>anon public</em> key.
                    </li>
                    <li>
                        Copy <code>.env.example</code> to a new file called <code>.env</code> and paste the two values in.
                    </li>
                    <li>
                        Stop the app (Ctrl + C) and run <code>npm run dev</code> again.
                    </li>
                </ol>
            </div>
        </main>
    );
}

/* Society logo. Falls back to a coloured circle with the first letters when there is no picture. */
export function SocietyLogo({ name, src, className = '' }) {
    if (src) return <img src={src} alt="" className={className} />;
    const letters = name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0])
        .join('')
        .toUpperCase();
    return (
        <span className={`${className} logo-fallback`} aria-hidden="true">
            {letters || '?'}
        </span>
    );
}
