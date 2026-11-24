// Shared constants + pure helper functions (no React in here)

/* ---------- Dates ---------- */

const pad = (n) => String(n).padStart(2, '0');

export function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function formatDate(dateStr) {
    if (!dateStr) return '';
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
    });
}

// Whole days from today until the date (negative = already passed)
export function daysUntil(dateStr) {
    if (!dateStr) return null;
    const [y, m, d] = dateStr.split('-').map(Number);
    const due = new Date(y, m - 1, d);
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((due - today) / 86400000);
}

/* ---------- Tasks ---------- */

export const isOverdue = (task) => !task.done && !!task.deadline && daysUntil(task.deadline) < 0;

// tone: done | overdue | soon | ok
export function deadlineInfo(task) {
    if (!task.deadline) return null;
    if (task.done) return { tone: 'done', label: `Due ${formatDate(task.deadline)}` };
    const n = daysUntil(task.deadline);
    if (n < 0) return { tone: 'overdue', label: `Overdue by ${-n} day${-n === 1 ? '' : 's'}` };
    if (n === 0) return { tone: 'soon', label: 'Due today' };
    if (n === 1) return { tone: 'soon', label: 'Due tomorrow' };
    if (n <= 3) return { tone: 'soon', label: `Due in ${n} days` };
    return { tone: 'ok', label: `Due ${formatDate(task.deadline)}` };
}

// Pending first, earliest deadline first, tasks without a deadline last, finished tasks at the bottom
export function sortTasks(tasks) {
    return [...tasks].sort((a, b) => {
        if (a.done !== b.done) return a.done ? 1 : -1;
        if (a.deadline && b.deadline && a.deadline !== b.deadline) return a.deadline < b.deadline ? -1 : 1;
        if (a.deadline !== b.deadline) return a.deadline ? -1 : 1;
        return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    });
}

export function filterTasks(tasks, filter) {
    switch (filter) {
        case 'pending':
            return tasks.filter((t) => !t.done);
        case 'overdue':
            return tasks.filter(isOverdue);
        case 'done':
            return tasks.filter((t) => t.done);
        default:
            return tasks;
    }
}

/* ---------- Stats ---------- */

export function personStats(user) {
    const tasks = user?.tasks ?? [];
    const done = tasks.filter((t) => t.done).length;
    return { total: tasks.length, done, pending: tasks.length - done, overdue: tasks.filter(isOverdue).length };
}

export function sumStats(list) {
    return list.reduce(
        (acc, s) => ({
            total: acc.total + s.total,
            done: acc.done + s.done,
            pending: acc.pending + s.pending,
            overdue: acc.overdue + s.overdue,
        }),
        { total: 0, done: 0, pending: 0, overdue: 0 },
    );
}

export const crewStats = (crew) => sumStats([personStats(crew.head), ...crew.members.map(personStats)]);

export const eventStats = (ev) => sumStats(Object.values(ev.crews).map(crewStats));

export const percent = (s) => (s.total === 0 ? 0 : Math.round((s.done / s.total) * 100));

/* ---------- Accounts ---------- */

// 'unset' | 'locked' | 'active'
export function accountStatus(user) {
    if (!user.hasPassword) return 'unset';
    if (user.locked) return 'locked';
    return 'active';
}

// owner = { crew, type: 'head' | 'member', index? }
export function resolveOwner(db, club, event, owner) {
    const crew = db[club]?.events[event]?.crews[owner.crew];
    if (!crew) return null;
    return owner.type === 'head' ? crew.head : crew.members[owner.index];
}

/* ---------- Roles (used by the home page + login form) ---------- */
export const ROLES = [
    { id: 'member', title: 'Member', icon: 'user', desc: 'See the tasks assigned to you and tick them off when done.', hint: 'Pick your club, event, crew and name, then enter your password.' },
    { id: 'head', title: 'Crew Head', icon: 'users', desc: 'Track your crew and hand out tasks to your members.', hint: 'Pick your club, event and crew, then enter your crew head password.' },
    { id: 'project_head', title: 'Event Head', icon: 'flag', desc: 'Run a whole event: crew heads, accounts and overall progress.', hint: 'Pick your club and event, then enter the username and password you were given.' },
    { id: 'exco', title: 'ExCo', icon: 'shield', desc: 'Create and manage your club’s events and projects.', hint: 'Pick your club and enter the ExCo password. First time? You can create one.' },
];

export const HOW_IT_WORKS = [
    { title: 'Choose your role', text: 'Tell us who you are: member, crew head, event head or ExCo.' },
    { title: 'Log in', text: 'Fill one short form: club, event, crew and your name, then your password.' },
    { title: 'Get things done', text: 'See your tasks, deadlines and progress. Tick tasks off as you finish them.' },
];

// The site admin is not one of the role cards on the home page (a small link in the footer opens it)
export const ADMIN_ROLE = {
    id: 'admin',
    title: 'Site admin',
    hint: 'Only for the person who manages the list of societies. Enter the site admin password.',
};

// "Rotaract Club of USJ" -> "RotaractClubofUSJ" (letters and numbers only, max 20): a starting point for the short key
export const suggestKey = (name) => name.replace(/[^A-Za-z0-9]/g, '').slice(0, 20);
