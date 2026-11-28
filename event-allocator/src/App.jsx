import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import './index.css';
import * as api from './api.js';
import {
    BrandMark,
    FilterBar,
    Icon,
    Modal,
    Notice,
    PasswordField,
    ProgressBar,
    SetupScreen,
    SocietyLogo,
    StatTiles,
    StatusChip,
    Stepper,
    Tabs,
    TaskItem,
    ToastStack,
} from './components.jsx';
import ChatWidget from './ChatWidget.jsx';
import { fileToLogoDataUrl } from './image.js';
import {
    ADMIN_ROLE,
    HOW_IT_WORKS,
    ROLES,
    accountStatus,
    crewStats,
    eventStats,
    filterTasks,
    percent,
    personStats,
    resolveOwner,
    sortTasks,
    suggestKey,
    todayStr,
} from './utils.js';

const EMPTY_CONTEXT = {
    club: null,
    event: null,
    crew: null,
    userType: null, // 'project_head' | 'head' | 'member'
    memberId: null, // the logged-in member's id (null for crew head / event head)
    isEventHeadLoggedIn: false,
    isExCo: false,
    role: null, // chosen on the home page: 'member' | 'head' | 'project_head' | 'exco'
    token: null, // login session token from the database (null = not logged in)
};

const EMPTY_LOGIN = { club: '', event: '', crew: '', member: '', user: '', pass: '', confirm: '' };

const HOME_ENTRY = { viewId: 'view-home', name: 'Home', context: EMPTY_CONTEXT };

const EMPTY_ADMIN_FORM = { mode: null, key: '', name: '', exco: '', image: null, keyTouched: false, error: '', busy: false };

const EMPTY_SNAPSHOT = { societies: [], settings: [], events: [], crews: [], members: [], tasks: [] };

const REFRESH_EVERY_MS = 15000;

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// Runs a database call and returns [result, errorMessage] instead of throwing
async function attempt(fn) {
    try {
        return [await fn(), null];
    } catch (e) {
        return [null, e.message];
    }
}

export default function App() {
    // No .env file yet -> explain how to connect the database instead of showing a broken app
    return api.isConfigured ? <SocietySyncApp /> : <SetupScreen />;
}

function SocietySyncApp() {
    const [db, setDb] = useState(() => api.buildTree(EMPTY_SNAPSHOT));
    const [dbStatus, setDbStatus] = useState('loading'); // 'loading' | 'ready' | 'error'
    const [dbError, setDbError] = useState('');
    const [nav, setNav] = useState({ stack: [HOME_ENTRY], pos: 0 });
    const [dialog, setDialog] = useState(null);
    const [toasts, setToasts] = useState([]);

    // view-level UI state (reset whenever the view changes)
    const [taskForm, setTaskForm] = useState({ desc: '', deadline: '', assignee: '' });
    const [taskFormError, setTaskFormError] = useState('');
    const [taskBusy, setTaskBusy] = useState(false);
    const [filter, setFilter] = useState('all');
    const [dashTab, setDashTab] = useState('tasks');
    const [eventSearch, setEventSearch] = useState('');
    const [login, setLogin] = useState(EMPTY_LOGIN);
    const [loginError, setLoginError] = useState('');
    const [loginBusy, setLoginBusy] = useState(false);
    const [societies, setSocieties] = useState([]); // [{key, name, hasImage, updatedAt}]
    const [logos, setLogos] = useState({}); // { key: image } – loaded separately, only when a society changed
    const [adminForm, setAdminForm] = useState(EMPTY_ADMIN_FORM);

    const navRef = useRef(nav);
    const dbRef = useRef(db);
    const dialogSeq = useRef(0);
    const toastSeq = useRef(0);
    const refreshSeq = useRef(0);
    const logosSig = useRef('');
    const descRef = useRef(null);

    const ctx = nav.stack[nav.pos].context;
    const currentEntry = nav.stack[nav.pos];
    const currentViewId = currentEntry.viewId;
    const { club, event, crew, token } = ctx;

    const clubData = club ? db[club] : null;
    const eventData = clubData && event ? (clubData.events[event] ?? null) : null;
    const crewData = eventData && crew ? (eventData.crews[crew] ?? null) : null;
    // position of the logged-in member inside the crew (found by id, so it stays right if the list changes)
    const userIndex = crewData && ctx.memberId ? crewData.members.findIndex((m) => m.id === ctx.memberId) : -1;

    useEffect(() => {
        dbRef.current = db;
    }, [db]);

    /* ---------------- toasts & dialogs ---------------- */
    const dismissToast = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);

    const showToast = useCallback(
        (message, type = 'success') => {
            const id = ++toastSeq.current;
            setToasts((t) => [...t.slice(-2), { id, message, type }]);
            setTimeout(() => dismissToast(id), 4000);
        },
        [dismissToast],
    );

    const openDialog = (config) => setDialog({ ...config, id: ++dialogSeq.current });
    const closeDialog = (id) => setDialog((d) => (d && d.id === id ? null : d));
    const showMessage = (title, message) => openDialog({ title, message });
    // onConfirm may be async and may return an error message (shown in the dialog)
    const confirmAction = ({ title, message, confirmLabel = 'Delete', onConfirm }) =>
        openDialog({
            title,
            message,
            showCancel: true,
            danger: true,
            submitLabel: confirmLabel,
            onSubmit: () => onConfirm(),
        });

    /* ---------------- navigation (works with the browser Back button) ---------------- */
    const commitNav = useCallback((next) => {
        navRef.current = next;
        setNav(next);
    }, []);

    const goHome = useCallback(() => {
        const pos = navRef.current.pos;
        if (pos > 0) window.history.go(-pos);
    }, []);

    /* ---------------- loading data from the database ---------------- */
    // Fetches the latest data. When someone is logged in, their session token is sent
    // so the database also returns the task details they are allowed to see.
    const refresh = useCallback(async () => {
        const seq = ++refreshSeq.current;
        const cur = navRef.current;
        const sessionToken = cur.stack[cur.pos].context.token ?? null;
        try {
            const { tree, societies: list, me } = await api.fetchSnapshot(sessionToken);
            if (seq !== refreshSeq.current) return; // a newer request already answered
            if (sessionToken && !me) {
                showToast('Your session has expired. Please log in again.', 'info');
                goHome();
                return;
            }
            setDb(tree);
            setSocieties(list);
            setDbStatus('ready');
            setDbError('');
            // logos are big, so they are only downloaded again when a society was added / changed
            const sig = list.map((s) => `${s.key}:${s.updatedAt}`).join('|');
            if (sig !== logosSig.current) {
                logosSig.current = sig;
                api.fetchLogos().then(
                    (l) => {
                        if (logosSig.current === sig) setLogos(l ?? {});
                    },
                    () => {
                        if (logosSig.current === sig) logosSig.current = ''; // try again on the next refresh
                    },
                );
            }
        } catch (e) {
            if (seq !== refreshSeq.current) return;
            setDbError(e.message);
            setDbStatus((s) => (s === 'ready' ? s : 'error'));
        }
    }, [showToast, goHome]);

    // load on start and whenever someone logs in / out
    useEffect(() => {
        refresh();
    }, [ctx.token, refresh]);

    // keep the screen fresh when other people make changes
    useEffect(() => {
        const tick = () => {
            if (!document.hidden) refresh();
        };
        const timer = setInterval(tick, REFRESH_EVERY_MS);
        document.addEventListener('visibilitychange', tick);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', tick);
        };
    }, [refresh]);

    const resetViewState = useCallback(() => {
        setTaskForm({ desc: '', deadline: '', assignee: '' });
        setTaskFormError('');
        setFilter('all');
        setDashTab('tasks');
        setEventSearch('');
        setLogin(EMPTY_LOGIN);
        setLoginError('');
        setAdminForm(EMPTY_ADMIN_FORM);
        setDialog(null);
    }, []);

    useEffect(() => {
        window.history.replaceState({ idx: 0 }, '');
        const onPop = (e) => {
            const idx = e.state?.idx ?? 0;
            const cur = navRef.current;
            if (idx > cur.pos) {
                // "Forward" would resurrect a logged-in screen – step back instead
                window.history.go(cur.pos - idx);
                return;
            }
            if (idx === cur.pos) return;
            // leaving a logged-in screen ends that login session in the database
            const leaving = cur.stack[cur.pos].context.token;
            const arriving = cur.stack[idx].context.token;
            if (leaving && leaving !== arriving) api.logoutSession(leaving).catch(() => {});
            commitNav({ stack: cur.stack.slice(0, idx + 1), pos: idx });
            resetViewState();
        };
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, [commitNav, resetViewState]);

    const navigateTo = (viewId, name, contextUpdate = {}) => {
        const cur = navRef.current;
        const context = { ...cur.stack[cur.pos].context, ...contextUpdate };
        window.history.pushState({ idx: cur.pos + 1 }, '');
        commitNav({
            stack: [...cur.stack.slice(0, cur.pos + 1), { viewId, name, context }],
            pos: cur.pos + 1,
        });
        resetViewState();
    };

    // change the context of the current screen without navigating (e.g. ExCo login)
    const updateContext = (patch) => {
        const cur = navRef.current;
        commitNav({
            ...cur,
            stack: cur.stack.map((entry, i) =>
                i === cur.pos ? { ...entry, context: { ...entry.context, ...patch } } : entry,
            ),
        });
    };

    const goBack = () => {
        if (nav.pos > 0) window.history.back();
    };
    const jumpTo = (index) => {
        const delta = index - nav.pos;
        if (delta < 0) window.history.go(delta);
    };

    // page title, scroll to top and focus the heading on every view change
    useEffect(() => {
        document.title = `${currentEntry.name} · SocietySync`;
        window.scrollTo({ top: 0 });
        document.querySelector('[data-view-heading]')?.focus({ preventScroll: true });
    }, [currentEntry.name, currentViewId, nav.pos]);

    /* ---------------- who is logged in ---------------- */
    const societyName = (key) => societies.find((s) => s.key === key)?.name ?? key;
    const loggedInLabel = (() => {
        if (ctx.userType === 'admin') return 'Site admin';
        if (ctx.userType === 'project_head') return 'Event Head';
        if (ctx.userType === 'head' && crewData) return crewData.head.name;
        if (ctx.userType === 'member' && crewData) return crewData.members[userIndex]?.name;
        if (ctx.isExCo && club) return `${societyName(club)} ExCo`;
        return null;
    })();

    const logout = () => {
        if (ctx.userType === 'admin') {
            goHome(); // back to the start page; this also ends the admin session
        } else if (ctx.userType) {
            goBack(); // leaving the dashboard also ends the session in the database
        } else if (ctx.isExCo) {
            if (token) api.logoutSession(token).catch(() => {});
            updateContext({ isExCo: false, token: null });
        }
        showToast('You have been logged out.', 'info');
    };

    /* ---------------- selections ---------------- */
    const selectClub = (key) => navigateTo('view-events', societyName(key), { club: key, event: null, crew: null });
    const selectEvent = (evt) => navigateTo('view-crews', evt, { event: evt, crew: null, isExCo: false, token: null });
    const selectCrew = (c) => navigateTo('view-members', `${c} Crew`, { crew: c });

    // Runs a database action for a dialog or button. Returns an error message (the dialog then
    // stays open and shows it) or undefined on success. Refreshes the data afterwards.
    const runAction = async (fn, successMessage, tone = 'success') => {
        const [, err] = await attempt(fn);
        if (err) return err;
        await refresh();
        if (successMessage) showToast(successMessage, tone);
        return undefined;
    };

    /* ---------------- ExCo ---------------- */
    const openExCoLogin = () => {
        const clubName = societyName(club);
        if (!dbRef.current[club]?.hasExcoPassword) {
            showMessage('ExCo access is not set up', `The site admin has not given ${clubName} an ExCo password yet. Please ask the site admin.`);
            return;
        }
        openDialog({
            title: 'ExCo login',
            message: `Enter the ExCo password for ${clubName}. (It is given by the site admin.)`,
            fields: [{ name: 'pass', label: 'ExCo password', type: 'password', required: true }],
            submitLabel: 'Log in',
            showCancel: true,
            onSubmit: async (v) => {
                const [res, err] = await attempt(() => api.excoLogin(club, v.pass));
                if (err) return err;
                if (!res.ok) return res.error;
                updateContext({ isExCo: true, token: res.token });
                showToast('Logged in as ExCo.');
                return undefined;
            },
        });
    };

    const openCreateProject = () => {
        openDialog({
            title: 'Create a new project',
            message: 'Schedule a new project / event and set up its Event Head account.',
            fields: [
                { name: 'name', label: 'Project / event name', required: true, placeholder: 'e.g. Annual Tech Symposium' },
                { name: 'user', label: 'Event Head username', required: true },
                { name: 'pass', label: 'Event Head password', type: 'password', required: true, autoComplete: 'new-password', hint: 'At least 4 characters.' },
            ],
            submitLabel: 'Create project',
            showCancel: true,
            onSubmit: (v) => runAction(() => api.createEvent(token, v.name, v.user, v.pass), `Project "${v.name.trim()}" created.`),
        });
    };

    const deleteEvent = (evt) => {
        const eventId = clubData.events[evt].id;
        confirmAction({
            title: 'Delete project?',
            message: `"${evt}" and all of its crews, members and tasks will be permanently removed.`,
            confirmLabel: 'Delete project',
            onConfirm: () => runAction(() => api.deleteEvent(token, eventId), `Project "${evt}" deleted.`, 'info'),
        });
    };

    /* ---------------- logins ---------------- */
    const loginAsEventHead = () => {
        const eventId = eventData.id;
        openDialog({
            title: 'Event Head login',
            message: `Log in to manage "${event}".`,
            fields: [
                { name: 'user', label: 'Username', required: true },
                { name: 'pass', label: 'Password', type: 'password', required: true },
            ],
            submitLabel: 'Log in',
            showCancel: true,
            onSubmit: async (v) => {
                const [res, err] = await attempt(() => api.eventHeadLogin(eventId, v.user.trim(), v.pass));
                if (err) return err;
                if (!res.ok) return res.error;
                navigateTo('view-tasks', 'Event Head Dashboard', {
                    userType: 'project_head',
                    memberId: null,
                    isEventHeadLoggedIn: true,
                    token: res.token,
                });
                return undefined;
            },
        });
    };

    /* ---------------- role-based login form ---------------- */
    const startRole = (roleId) => {
        const role = ROLES.find((r) => r.id === roleId);
        navigateTo('view-login', `Log in · ${role.title}`, { role: roleId });
    };

    const setLoginField = (name, value) => {
        setLogin((f) => {
            const next = { ...f, [name]: value };
            if (name === 'club') Object.assign(next, { event: '', crew: '', member: '' });
            if (name === 'event') Object.assign(next, { crew: '', member: '' });
            if (name === 'crew') next.member = '';
            return next;
        });
        setLoginError('');
    };

    const submitLogin = async (e) => {
        e.preventDefault();
        if (loginBusy) return;
        const id = ctx.role;
        const f = login;
        const tree = dbRef.current;
        const fail = (msg) => setLoginError(msg);

        if (id === 'admin') {
            if (!f.pass) return fail('Please enter the site admin password.');
            setLoginBusy(true);
            const [res, err] = await attempt(() => api.adminLogin(f.pass));
            setLoginBusy(false);
            if (err) return fail(err);
            if (!res.ok) return fail(res.error);
            showToast('Logged in as site admin.');
            navigateTo('view-admin', 'Societies', { club: null, event: null, crew: null, userType: 'admin', memberId: null, isEventHeadLoggedIn: false, isExCo: false, token: res.token });
            return;
        }

        if (!f.club) return fail('Please choose your club.');
        if (!tree[f.club]) return fail('This society no longer exists. Please choose again.');

        if (id === 'exco') {
            if (!tree[f.club].hasExcoPassword) return fail('The site admin has not set an ExCo password for this society yet. Please ask the site admin.');
            if (!f.pass) return fail('Please enter the ExCo password.');
            setLoginBusy(true);
            const [res, err] = await attempt(() => api.excoLogin(f.club, f.pass));
            setLoginBusy(false);
            if (err) return fail(err);
            if (!res.ok) {
                refresh();
                return fail(res.error);
            }
            showToast('Logged in as ExCo.');
            navigateTo('view-events', societyName(f.club), {
                club: f.club,
                event: null,
                crew: null,
                userType: null,
                memberId: null,
                isEventHeadLoggedIn: false,
                isExCo: true,
                token: res.token,
            });
            return;
        }

        if (!f.event) return fail('Please choose your event.');
        const evObj = tree[f.club]?.events[f.event];
        if (!evObj) return fail('This event no longer exists. Please choose again.');

        if (id === 'project_head') {
            if (!f.user.trim()) return fail('Please enter your username.');
            if (!f.pass) return fail('Please enter your password.');
            setLoginBusy(true);
            const [res, err] = await attempt(() => api.eventHeadLogin(evObj.id, f.user.trim(), f.pass));
            setLoginBusy(false);
            if (err) return fail(err);
            if (!res.ok) return fail(res.error);
            navigateTo('view-tasks', 'Event Head Dashboard', {
                club: f.club,
                event: f.event,
                crew: null,
                userType: 'project_head',
                memberId: null,
                isEventHeadLoggedIn: true,
                isExCo: false,
                token: res.token,
            });
            return;
        }

        if (!f.crew) return fail('Please choose your crew.');
        const crewObj = evObj.crews[f.crew];
        if (!crewObj) return fail('This crew no longer exists. Please choose again.');
        let member = null;
        if (id === 'member') {
            if (f.member === '') return fail('Please choose your name.');
            member = crewObj.members[Number(f.member)];
            if (!member) return fail('That member no longer exists. Please choose again.');
        }
        if (!f.pass) return fail('Please enter your password.');
        setLoginBusy(true);
        const [res, err] = await attempt(() => api.personLogin(crewObj.id, member?.id ?? null, f.pass));
        setLoginBusy(false);
        if (err) return fail(err);
        if (!res.ok) {
            refresh(); // picks up a newly locked account
            return fail(res.error);
        }
        navigateTo('view-tasks', id === 'head' ? `${f.crew} Crew Head Dashboard` : `${res.name} Dashboard`, {
            club: f.club,
            event: f.event,
            crew: f.crew,
            userType: id,
            memberId: member?.id ?? null,
            isEventHeadLoggedIn: false,
            isExCo: false,
            token: res.token,
        });
    };

    // Opened by clicking a person card in the crew list. type: 'head' | 'member'
    const loginPerson = (type, index = null) => {
        const user = type === 'head' ? crewData.head : crewData.members[index];
        const crewId = crewData.id;
        const memberId = type === 'head' ? null : user.id;
        if (!user.hasPassword) {
            showMessage('Account not set up yet', 'The Event Head has not created a password for this account. Please ask the Event Head to set it up.');
            return;
        }
        if (user.locked) {
            showMessage('Account locked', 'This account was locked after 3 wrong passwords. Ask the Event Head to unlock it (Event Head Dashboard → Team & Accounts).');
            return;
        }
        openDialog({
            title: `Log in: ${user.name}`,
            message: 'Enter your password to continue.',
            fields: [{ name: 'pass', label: 'Password', type: 'password', required: true }],
            submitLabel: 'Log in',
            showCancel: true,
            onSubmit: async (v) => {
                const [res, err] = await attempt(() => api.personLogin(crewId, memberId, v.pass));
                if (err) return err;
                if (!res.ok) {
                    refresh();
                    return res.error;
                }
                navigateTo('view-tasks', type === 'head' ? `${crew} Crew Head Dashboard` : `${res.name} Dashboard`, {
                    userType: type,
                    memberId,
                    isEventHeadLoggedIn: false,
                    token: res.token,
                });
                return undefined;
            },
        });
    };

    /* ---------------- Event Head: team & accounts ---------------- */
    const passwordFields = (label = 'Password') => [
        { name: 'pass', label, type: 'password', required: true, autoComplete: 'new-password', hint: 'At least 4 characters.' },
        { name: 'confirm', label: 'Confirm password', type: 'password', required: true, autoComplete: 'new-password' },
    ];
    const checkPasswords = (v) => {
        if (v.pass.length < 4) return 'Password must be at least 4 characters.';
        if (v.pass !== v.confirm) return 'The two passwords do not match.';
        return null;
    };

    // ids the database needs for an owner = { crew, type: 'head' | 'member', index }
    const ownerIds = (owner) => {
        const cw = eventData.crews[owner.crew];
        return { crewId: cw.id, memberId: owner.type === 'member' ? (cw.members[owner.index]?.id ?? null) : null };
    };

    const openSetHead = (crewName) => {
        const cw = eventData.crews[crewName];
        const head = cw.head;
        const currentName = head.name.includes('(Not Assigned)') ? '' : head.name.replace(`${crewName} Head: `, '');
        openDialog({
            title: `${crewName} Crew Head`,
            message: head.hasPassword ? 'Change the crew head name or password.' : 'Set up the crew head account.',
            fields: [{ name: 'name', label: 'Crew head name', required: true, defaultValue: currentName }, ...passwordFields('Password')],
            submitLabel: 'Save',
            showCancel: true,
            onSubmit: (v) => {
                const problem = checkPasswords(v);
                if (problem) return problem;
                return runAction(() => api.setHead(token, cw.id, v.name, v.pass), `${crewName} crew head saved.`);
            },
        });
    };

    const openAddMember = (crewName) => {
        const cw = eventData.crews[crewName];
        openDialog({
            title: `Add member to ${crewName} Crew`,
            fields: [{ name: 'name', label: 'Member name', required: true }, ...passwordFields('Password')],
            submitLabel: 'Add member',
            showCancel: true,
            onSubmit: (v) => {
                const problem = checkPasswords(v);
                if (problem) return problem;
                return runAction(() => api.addMember(token, cw.id, v.name, v.pass), `${v.name.trim()} added to ${crewName} Crew.`);
            },
        });
    };

    const openResetPassword = (owner) => {
        const user = resolveOwner(db, club, event, owner);
        const { crewId, memberId } = ownerIds(owner);
        openDialog({
            title: `Reset password: ${user.name}`,
            message: 'The account will also be unlocked.',
            fields: passwordFields('New password'),
            submitLabel: 'Reset password',
            showCancel: true,
            onSubmit: (v) => {
                const problem = checkPasswords(v);
                if (problem) return problem;
                return runAction(() => api.resetPassword(token, crewId, memberId, v.pass), `Password reset for ${user.name}.`);
            },
        });
    };

    const unlockAccount = async (owner) => {
        const user = resolveOwner(db, club, event, owner);
        const { crewId, memberId } = ownerIds(owner);
        const err = await runAction(() => api.unlockAccount(token, crewId, memberId), `${user.name} unlocked.`);
        if (err) showToast(err, 'error');
    };

    const removeMember = (crewName, index) => {
        const member = eventData.crews[crewName].members[index];
        confirmAction({
            title: 'Remove member?',
            message: `${member.name} and all of their tasks will be removed from ${crewName} Crew.`,
            confirmLabel: 'Remove',
            onConfirm: () => runAction(() => api.removeMember(token, member.id), `${member.name} removed.`, 'info'),
        });
    };

    /* ---------------- tasks ---------------- */
    const submitTask = async (e) => {
        e.preventDefault();
        if (taskBusy) return;
        const isEH = ctx.userType === 'project_head';
        const desc = taskForm.desc.trim();
        if (!desc) {
            setTaskFormError('Please describe the task.');
            descRef.current?.focus();
            return;
        }
        if (taskForm.assignee === '') {
            setTaskFormError(isEH ? 'Please choose a crew head.' : 'Please choose a member.');
            return;
        }
        if (taskForm.deadline && taskForm.deadline < todayStr()) {
            setTaskFormError('The deadline cannot be in the past.');
            return;
        }
        const owner = isEH ? { crew: taskForm.assignee, type: 'head' } : { crew, type: 'member', index: Number(taskForm.assignee) };
        const target = resolveOwner(db, club, event, owner);
        const { crewId, memberId } = ownerIds(owner);
        setTaskBusy(true);
        const err = await runAction(() => api.addTask(token, crewId, memberId, desc, taskForm.deadline), `Task assigned to ${target.name}.`);
        setTaskBusy(false);
        if (err) {
            setTaskFormError(err);
            return;
        }
        // keep the assignee selected so several tasks can be added quickly
        setTaskForm((f) => ({ ...f, desc: '', deadline: '' }));
        setTaskFormError('');
        descRef.current?.focus();
    };

    // The tick appears instantly; the database confirms in the background
    const toggleTask = async (owner, taskId) => {
        const task = resolveOwner(dbRef.current, club, event, owner)?.tasks.find((t) => t.id === taskId);
        if (!task) return;
        setDb((prev) => {
            const next = structuredClone(prev);
            const t = resolveOwner(next, club, event, owner)?.tasks.find((x) => x.id === taskId);
            if (t) t.done = !t.done;
            return next;
        });
        const [, err] = await attempt(() => api.toggleTask(token, taskId));
        if (err) showToast(err, 'error');
        else showToast(task.done ? 'Task reopened.' : 'Task marked as done.', task.done ? 'info' : 'success');
        refresh();
    };

    const deleteTask = (owner, task) =>
        confirmAction({
            title: 'Delete task?',
            message: `"${task.text}" will be removed.`,
            onConfirm: () => runAction(() => api.deleteTask(token, task.id), 'Task deleted.', 'info'),
        });

    /* ======================= RENDER HELPERS ======================= */

    const heading = (text, hint) => (
        <div className="view-heading">
            <h2 tabIndex={-1} data-view-heading>
                {text}
            </h2>
            {hint && <p className="page-hint">{hint}</p>}
        </div>
    );

    const renderTaskForm = (isEH) => {
        const today = todayStr();
        const options = isEH
            ? Object.keys(eventData.crews).map((c) => ({
                  value: c,
                  label: `${c} Crew Head${eventData.crews[c].head.hasPassword ? '' : ' (not set up yet)'}`,
              }))
            : crewData.members.map((m, i) => ({ value: String(i), label: m.name }));
        return (
            <form className="add-task-form" onSubmit={submitTask} noValidate>
                <div className="field grow">
                    <label htmlFor="task-desc">Task description</label>
                    <input
                        id="task-desc"
                        ref={descRef}
                        type="text"
                        placeholder="What needs to be done?"
                        value={taskForm.desc}
                        onChange={(e) => {
                            setTaskForm({ ...taskForm, desc: e.target.value });
                            setTaskFormError('');
                        }}
                    />
                </div>
                <div className="field">
                    <label htmlFor="task-deadline">Deadline (optional)</label>
                    <input
                        id="task-deadline"
                        type="date"
                        min={today}
                        value={taskForm.deadline}
                        onChange={(e) => {
                            setTaskForm({ ...taskForm, deadline: e.target.value });
                            setTaskFormError('');
                        }}
                    />
                </div>
                <div className="field">
                    <label htmlFor="task-assignee">Assign to</label>
                    <select
                        id="task-assignee"
                        value={taskForm.assignee}
                        onChange={(e) => {
                            setTaskForm({ ...taskForm, assignee: e.target.value });
                            setTaskFormError('');
                        }}
                    >
                        <option value="">{isEH ? 'Select crew head…' : 'Select member…'}</option>
                        {options.map((o) => (
                            <option key={o.value} value={o.value}>
                                {o.label}
                            </option>
                        ))}
                    </select>
                </div>
                <button type="submit" className="action-btn" disabled={taskBusy}>
                    {taskBusy ? 'Saving…' : 'Assign task'}
                </button>
                {taskFormError && (
                    <div className="form-error full" role="alert">
                        {taskFormError}
                    </div>
                )}
            </form>
        );
    };

    const renderOwnTasks = (owner) => {
        const user = resolveOwner(db, club, event, owner);
        const stats = personStats(user);
        const sorted = sortTasks(user.tasks);
        const visible = filterTasks(sorted, filter);
        let banner;
        if (stats.total === 0) banner = <Notice tone="info">You have no tasks yet. New tasks will appear here.</Notice>;
        else if (stats.pending === 0) banner = <Notice tone="success">All caught up — every task is done.</Notice>;
        else
            banner = (
                <Notice tone={stats.overdue > 0 ? 'danger' : 'warn'}>
                    You have <strong>{plural(stats.pending, 'pending task')}</strong>
                    {stats.overdue > 0 && (
                        <>
                            , <strong>{stats.overdue} overdue</strong>
                        </>
                    )}
                    .
                </Notice>
            );
        return (
            <>
                {banner}
                {stats.total > 0 && (
                    <div className="progress-line">
                        <ProgressBar value={percent(stats)} label="Your progress" />
                        <span className="progress-text">
                            {stats.done} of {stats.total} done ({percent(stats)}%)
                        </span>
                    </div>
                )}
                {stats.total > 0 && <FilterBar tasks={user.tasks} value={filter} onChange={setFilter} />}
                <ul className="task-list">
                    {visible.map((t) => (
                        <TaskItem key={t.id} task={t} onToggle={() => toggleTask(owner, t.id)} />
                    ))}
                </ul>
                {stats.total > 0 && visible.length === 0 && <p className="empty">No tasks match this filter.</p>}
            </>
        );
    };

    const accountChip = (user) => {
        const s = accountStatus(user);
        if (s === 'locked') return <StatusChip tone="danger">Locked</StatusChip>;
        if (s === 'unset') return <StatusChip tone="neutral">Not set up</StatusChip>;
        return <StatusChip tone="ok">Active</StatusChip>;
    };

    /* ======================= VIEWS ======================= */

    const renderHome = () => (
        <div className="view">
            <section className="hero hero-banner" aria-label="Welcome">
                <div className="hero-banner-text">
                    <h2 tabIndex={-1} data-view-heading>
                        Welcome to SocietySync
                    </h2>
                    <p>One platform. Every society. Every event.</p>
                    <button type="button" className="action-btn" onClick={() => document.getElementById('choose-role')?.scrollIntoView({ behavior: 'smooth' })}>
                        Get started
                    </button>
                </div>
            </section>

            <section id="choose-role">
                <h3 className="section-title center">Who are you?</h3>
                <p className="page-hint">Pick your role to log in. We will only ask for what that role needs.</p>
                <div className="role-grid">
                    {ROLES.map((r) => (
                        <button key={r.id} type="button" className="role-card" onClick={() => startRole(r.id)}>
                            <span className="role-icon">
                                <Icon name={r.icon} />
                            </span>
                            <h3>{r.title}</h3>
                            <p>{r.desc}</p>
                            <span className="role-go">
                                Continue <span>→</span>
                            </span>
                        </button>
                    ))}
                </div>
            </section>

            <section id="how-it-works">
                <h3 className="section-title center">How it works</h3>
                <div className="steps">
                    {HOW_IT_WORKS.map((st, i) => (
                        <div key={st.title} className="step-card">
                            <div className="step-num">{i + 1}</div>
                            <h4>{st.title}</h4>
                            <p>{st.text}</p>
                        </div>
                    ))}
                </div>
            </section>

            <section>
                <h3 className="section-title center">Just looking around?</h3>
                <p className="page-hint">Open a club to see its events and progress without logging in.</p>
                <div className="grid">
                    {societies.length === 0 && <p className="page-hint">No societies have been added yet. The site admin can add them from the link at the bottom of the page.</p>}
                    {societies.map((s) => {
                        const key = s.key;
                        const count = Object.keys(db[key]?.events ?? {}).length;
                        return (
                            <button key={key} type="button" className="card" onClick={() => selectClub(key)}>
                                <div className="club-card-content">
                                    <SocietyLogo name={s.name} src={logos[key]} className="club-card-img" />
                                    <h3>{s.name}</h3>
                                    <span className="card-meta">{count === 0 ? 'No events yet' : plural(count, 'event')}</span>
                                </div>
                            </button>
                        );
                    })}
                </div>
            </section>
        </div>
    );

    const renderLogin = () => {
        const role = ctx.role === 'admin' ? ADMIN_ROLE : (ROLES.find((r) => r.id === ctx.role) ?? ROLES[0]);
        const id = role.id;
        const f = login;
        const clubDb = f.club ? db[f.club] : null;
        const eventNames = clubDb ? Object.keys(clubDb.events) : [];
        const ev = clubDb && f.event ? clubDb.events[f.event] : null;
        const crewObj = ev && f.crew ? ev.crews[f.crew] : null;
        const needsEvent = id !== 'exco' && id !== 'admin';
        const needsCrew = id === 'head' || id === 'member';
        const excoNotSetUp = id === 'exco' && !!clubDb && !clubDb.hasExcoPassword;
        const onChange = (name) => (e) => setLoginField(name, e.target.value);

        return (
            <div className="view">
                <div className="login-card">
                    <Stepper steps={['Choose role', 'Enter details', 'Open dashboard']} current={1} />
                    {heading(`Log in as ${role.title}`, role.hint)}
                    <form onSubmit={submitLogin} noValidate>
                        {id !== 'admin' && (
                        <div className="field">
                            <label htmlFor="lg-club">Club</label>
                            <select id="lg-club" value={f.club} onChange={onChange('club')}>
                                <option value="">Select your club…</option>
                                {societies.map((s) => (
                                    <option key={s.key} value={s.key}>
                                        {s.name}
                                    </option>
                                ))}
                            </select>
                        </div>
                        )}

                        {needsEvent && (
                            <div className="field">
                                <label htmlFor="lg-event">Event</label>
                                <select id="lg-event" value={f.event} onChange={onChange('event')} disabled={!f.club}>
                                    <option value="">{f.club ? 'Select the event…' : 'Choose a club first'}</option>
                                    {eventNames.map((n) => (
                                        <option key={n} value={n}>
                                            {n}
                                        </option>
                                    ))}
                                </select>
                                {f.club && eventNames.length === 0 && <small className="field-hint">This club has no events yet. Ask your ExCo to create one.</small>}
                            </div>
                        )}

                        {needsCrew && (
                            <div className="field">
                                <label htmlFor="lg-crew">Crew</label>
                                <select id="lg-crew" value={f.crew} onChange={onChange('crew')} disabled={!ev}>
                                    <option value="">{ev ? 'Select your crew…' : 'Choose an event first'}</option>
                                    {ev && Object.keys(ev.crews).map((c) => (
                                        <option key={c} value={c}>
                                            {c} Crew
                                        </option>
                                    ))}
                                </select>
                            </div>
                        )}

                        {id === 'head' && crewObj && <p className="info-line">{crewObj.head.hasPassword ? `Crew head: ${crewObj.head.name}` : 'The Event Head has not set up this crew head account yet.'}</p>}

                        {id === 'member' && (
                            <div className="field">
                                <label htmlFor="lg-member">Your name</label>
                                <select id="lg-member" value={f.member} onChange={onChange('member')} disabled={!crewObj}>
                                    <option value="">{crewObj ? 'Select your name…' : 'Choose a crew first'}</option>
                                    {crewObj && crewObj.members.map((m, i) => (
                                        <option key={`${m.name}-${i}`} value={i}>
                                            {m.name}
                                            {m.locked ? ' (locked)' : ''}
                                        </option>
                                    ))}
                                </select>
                                {crewObj && crewObj.members.length === 0 && <small className="field-hint">No members in this crew yet. Ask your Event Head to add you.</small>}
                            </div>
                        )}

                        {id === 'project_head' && (
                            <div className="field">
                                <label htmlFor="lg-user">Username</label>
                                <input id="lg-user" type="text" value={f.user} onChange={onChange('user')} autoComplete="off" />
                            </div>
                        )}

                        {excoNotSetUp && <p className="info-line">The site admin has not set an ExCo password for this society yet. Please ask the site admin.</p>}

                        <PasswordField
                            id="lg-pass"
                            label={id === 'exco' ? 'ExCo password (from the site admin)' : 'Password'}
                            value={f.pass}
                            onChange={onChange('pass')}
                            autoComplete="off"
                        />

                        {loginError && (
                            <div className="form-error" role="alert" key={loginError}>
                                {loginError}
                            </div>
                        )}

                        <button type="submit" className="action-btn" disabled={loginBusy}>
                            {loginBusy ? 'Please wait…' : 'Log in'}
                        </button>
                    </form>
                    <p className="login-help">
                        {id === 'member' || id === 'head' ? 'Forgot your password? Ask your Event Head to reset it. ' : id === 'project_head' ? 'Your username and password were set by your club ExCo. ' : ''}
                        Wrong role?{' '}
                        <button type="button" onClick={goBack}>
                            Choose again
                        </button>
                    </p>
                </div>
            </div>
        );
    };


    /* ---------------- site admin: manage societies ---------------- */
    const startAdmin = () => navigateTo('view-login', 'Log in · Site admin', { role: 'admin' });

    const openAddSociety = () => setAdminForm({ ...EMPTY_ADMIN_FORM, mode: 'add' });
    const openEditSociety = (s) => setAdminForm({ ...EMPTY_ADMIN_FORM, mode: 'edit', key: s.key, name: s.name });
    const closeAdminForm = () => setAdminForm(EMPTY_ADMIN_FORM);

    const onAdminName = (value) =>
        setAdminForm((f) => ({
            ...f,
            name: value,
            key: f.mode === 'add' && !f.keyTouched ? suggestKey(value) : f.key,
            error: '',
        }));

    const onLogoPicked = async (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        try {
            const image = await fileToLogoDataUrl(file);
            setAdminForm((f) => ({ ...f, image, error: '' }));
        } catch (err) {
            setAdminForm((f) => ({ ...f, error: err.message }));
        }
    };

    const submitAdminForm = async (e) => {
        e.preventDefault();
        const f = adminForm;
        if (f.busy) return;
        const name = f.name.trim();
        const fail = (error) => setAdminForm((x) => ({ ...x, error }));
        if (name.length < 2) return fail('Please enter the society name (at least 2 letters).');
        if (f.mode === 'add' && f.exco.length < 4) return fail('Please give the ExCo a password (at least 4 characters).');
        if (f.mode === 'add' && !/^[A-Za-z0-9]{2,20}$/.test(f.key)) {
            return fail('The short code must be 2–20 letters or numbers only (no spaces).');
        }
        setAdminForm((x) => ({ ...x, busy: true, error: '' }));
        const [, err] = await attempt(() =>
            f.mode === 'add' ? api.addSociety(token, f.key, name, f.image, f.exco) : api.updateSociety(token, f.key, name, f.image),
        );
        if (err) {
            setAdminForm((x) => ({ ...x, busy: false, error: err }));
            return;
        }
        await refresh();
        showToast(f.mode === 'add' ? `${name} was added.` : `${name} was updated.`);
        setAdminForm(EMPTY_ADMIN_FORM);
    };

    const removeSociety = (s) => {
        const events = db[s.key] ? Object.keys(db[s.key].events).length : 0;
        confirmAction({
            title: `Delete ${s.name}?`,
            message: events
                ? `This also permanently deletes its ${plural(events, 'event')} with all crews, members and tasks, and its ExCo login. This cannot be undone.`
                : 'This society has no events. This cannot be undone.',
            confirmLabel: 'Delete society',
            onConfirm: () => runAction(() => api.deleteSociety(token, s.key), `${s.name} was deleted.`, 'info'),
        });
    };

    const removeExcoAccess = (s) =>
        confirmAction({
            title: `Remove ExCo access for ${s.name}?`,
            message: 'The current ExCo will be logged out and can not log in again until you set a new ExCo password.',
            confirmLabel: 'Remove access',
            onConfirm: () => runAction(() => api.resetExcoPassword(token, s.key), 'ExCo access was removed.'),
        });

    const setExco = (s) =>
        openDialog({
            title: db[s.key]?.hasExcoPassword ? `Change ExCo password for ${s.name}` : `Set ExCo password for ${s.name}`,
            message: 'Give this password to the ExCo of this society. Anyone logged in as that ExCo is logged out.',
            fields: [{ name: 'pass', label: 'New ExCo password', type: 'text', required: true, autoComplete: 'off', hint: 'At least 4 characters.' }],
            submitLabel: 'Save password',
            showCancel: true,
            onSubmit: async (v) => {
                if (v.pass.length < 4) return 'Password must be at least 4 characters.';
                return runAction(() => api.setExcoPassword(token, s.key, v.pass), 'ExCo password saved.');
            },
        });

    const renderAdmin = () => {
        const f = adminForm;
        const editing = f.mode === 'edit';
        const previewSrc = typeof f.image === 'string' && f.image ? f.image : f.image === null && editing ? logos[f.key] : '';
        return (
            <div className="view">
                {heading('Societies', 'Add, edit or remove the societies that appear on the home page.')}

                {f.mode ? (
                    <form className="admin-form" onSubmit={submitAdminForm} noValidate>
                        <h3>{editing ? 'Edit society' : 'Add a new society'}</h3>
                        <div className="field">
                            <label htmlFor="ad-name">Society name</label>
                            <input id="ad-name" type="text" value={f.name} maxLength={60} onChange={(e) => onAdminName(e.target.value)} autoComplete="off" />
                        </div>
                        <div className="field">
                            <label htmlFor="ad-key">Short code</label>
                            <input
                                id="ad-key"
                                type="text"
                                value={f.key}
                                maxLength={20}
                                disabled={editing}
                                onChange={(e) => setAdminForm((x) => ({ ...x, key: e.target.value.replace(/[^A-Za-z0-9]/g, ''), keyTouched: true, error: '' }))}
                                autoComplete="off"
                            />
                            <small className="field-hint">{editing ? 'The short code can not be changed.' : 'Letters and numbers only, e.g. IEEE. Used internally – can not be changed later.'}</small>
                        </div>
                        {!editing && (
                            <div className="field">
                                <label htmlFor="ad-exco">ExCo password</label>
                                <input id="ad-exco" type="text" value={f.exco} onChange={(e) => setAdminForm((x) => ({ ...x, exco: e.target.value, error: '' }))} autoComplete="off" />
                                <small className="field-hint">At least 4 characters. Give this to the society's ExCo – they use it to log in and create projects. You can change it later.</small>
                            </div>
                        )}
                        <div className="field">
                            <span className="field-label">Logo (optional)</span>
                            <div className="logo-picker">
                                <SocietyLogo name={f.name || '?'} src={previewSrc} className="logo-preview" />
                                <div className="logo-picker-actions">
                                    <button type="button" className="action-btn small secondary" onClick={() => document.getElementById('ad-logo')?.click()}>
                                        {previewSrc ? 'Change logo' : 'Choose picture'}
                                    </button>
                                    <input id="ad-logo" className="visually-hidden" type="file" accept="image/png,image/jpeg,image/webp" onChange={onLogoPicked} />
                                    {previewSrc && (
                                        <button type="button" className="action-btn small secondary" onClick={() => setAdminForm((x) => ({ ...x, image: editing ? '' : null }))}>
                                            Remove
                                        </button>
                                    )}
                                </div>
                            </div>
                            <small className="field-hint">PNG or JPEG. It is shrunk to a small square automatically.</small>
                        </div>
                        {f.error && (
                            <div className="form-error" role="alert" key={f.error}>
                                {f.error}
                            </div>
                        )}
                        <div className="admin-form-actions">
                            <button type="submit" className="action-btn" disabled={f.busy}>
                                {f.busy ? 'Saving…' : editing ? 'Save changes' : 'Add society'}
                            </button>
                            <button type="button" className="action-btn secondary" onClick={closeAdminForm} disabled={f.busy}>
                                Cancel
                            </button>
                        </div>
                    </form>
                ) : (
                    <div className="center-row">
                        <button type="button" className="action-btn" onClick={openAddSociety}>
                            + Add society
                        </button>
                    </div>
                )}

                {societies.length === 0 ? (
                    <p className="page-hint">No societies yet. Add the first one above.</p>
                ) : (
                    <ul className="society-list">
                        {societies.map((s) => {
                            const d = db[s.key];
                            const events = d ? Object.keys(d.events).length : 0;
                            return (
                                <li key={s.key} className="society-row">
                                    <SocietyLogo name={s.name} src={logos[s.key]} className="society-row-logo" />
                                    <div className="society-row-info">
                                        <strong>{s.name}</strong>
                                        <span className="card-meta">
                                            {s.key} · {events === 0 ? 'No events' : plural(events, 'event')} · {d?.hasExcoPassword ? 'ExCo password set' : 'No ExCo password'}
                                        </span>
                                    </div>
                                    <div className="society-row-actions">
                                        <button type="button" className="action-btn small secondary" onClick={() => openEditSociety(s)}>
                                            Edit
                                        </button>
                                        <button type="button" className="action-btn small secondary" onClick={() => setExco(s)}>
                                            {d?.hasExcoPassword ? 'Change ExCo password' : 'Set ExCo password'}
                                        </button>
                                        {d?.hasExcoPassword && (
                                            <button type="button" className="action-btn small secondary" onClick={() => removeExcoAccess(s)}>
                                                Remove ExCo access
                                            </button>
                                        )}
                                        <button type="button" className="action-btn small danger" onClick={() => removeSociety(s)}>
                                            Delete
                                        </button>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>
        );
    };

    const renderEvents = () => {
        const allEvents = Object.keys(clubData.events);
        const query = eventSearch.trim().toLowerCase();
        const events = allEvents.filter((e) => e.toLowerCase().includes(query));
        return (
            <div className="view">
                <div className="club-header-banner">
                    <SocietyLogo name={societyName(club)} src={logos[club]} className="club-banner-logo" />
                    <div>
                        <h2 tabIndex={-1} data-view-heading style={{ margin: 0 }}>
                            {societyName(club)}
                        </h2>
                        <p className="card-meta" style={{ margin: '4px 0 0', textAlign: 'center' }}>
                            Pick an event to see its progress. ExCo members can log in below to create projects.
                        </p>
                    </div>
                </div>

                {ctx.isExCo ? (
                    <Notice tone="info">
                        <div className="notice-row">
                            <span>
                                <strong>ExCo mode.</strong> You can create and delete projects for this club.
                            </span>
                            <button type="button" className="action-btn" onClick={openCreateProject}>
                                + New project
                            </button>
                        </div>
                    </Notice>
                ) : (
                    <div className="center-row">
                        <button type="button" className="action-btn" onClick={openExCoLogin}>
                            ExCo login / Create project
                        </button>
                    </div>
                )}

                {allEvents.length > 3 && (
                    <div className="search-row">
                        <input type="search" placeholder="Search events…" aria-label="Search events" value={eventSearch} onChange={(e) => setEventSearch(e.target.value)} />
                    </div>
                )}

                {allEvents.length === 0 ? (
                    <div className="empty-state">
                        <p>No events have been created for this club yet.</p>
                        <p className="card-meta">{ctx.isExCo ? 'Use “+ New project” above to create the first one.' : 'Log in as ExCo to create the first project.'}</p>
                    </div>
                ) : events.length === 0 ? (
                    <p className="empty">No events match “{eventSearch}”.</p>
                ) : (
                    <div className="grid">
                        {events.map((evt) => {
                            const stats = eventStats(clubData.events[evt]);
                            return (
                                <div key={evt} className="card-wrap">
                                    <button type="button" className="card" onClick={() => selectEvent(evt)}>
                                        <h3>{evt}</h3>
                                        <ProgressBar value={percent(stats)} label={`${evt} progress`} />
                                        <span className="progress-text">
                                            {stats.total === 0 ? 'No tasks yet' : `${stats.done}/${stats.total} tasks done (${percent(stats)}%)`}
                                        </span>
                                        <span className="card-cta">Open dashboard →</span>
                                    </button>
                                    {ctx.isExCo && (
                                        <button type="button" className="card-delete" aria-label={`Delete project ${evt}`} onClick={() => deleteEvent(evt)}>
                                            Delete
                                        </button>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        );
    };

    const renderCrews = () => {
        const overall = eventStats(eventData);
        return (
            <div className="view">
                {heading(`${event} – Crews`, 'Pick a crew to log in as its head or a member, or log in as Event Head to manage the whole event.')}
                <div className="summary-card">
                    <div>
                        <strong>Overall progress: {percent(overall)}%</strong>
                        <span className="progress-text">
                            {overall.done} of {overall.total} tasks done
                            {overall.overdue > 0 && ` · ${overall.overdue} overdue`}
                        </span>
                    </div>
                    <ProgressBar value={percent(overall)} label="Overall project progress" />
                </div>
                <div className="center-row">
                    <button type="button" className="action-btn" onClick={loginAsEventHead}>
                        Login as Event Head
                    </button>
                </div>
                <div className="grid">
                    {Object.keys(eventData.crews).map((c) => {
                        const cd = eventData.crews[c];
                        const s = crewStats(cd);
                        return (
                            <button key={c} type="button" className="card" onClick={() => selectCrew(c)}>
                                <h3>{c} Crew</h3>
                                <span className="card-meta">
                                    {cd.head.hasPassword ? cd.head.name : 'Head not assigned'} · {plural(cd.members.length, 'member')}
                                </span>
                                <ProgressBar value={percent(s)} label={`${c} crew progress`} />
                                <span className="progress-text">
                                    {s.total === 0 ? 'No tasks yet' : `${s.done}/${s.total} tasks done (${percent(s)}%)`}
                                    {s.overdue > 0 && ` · ${s.overdue} overdue`}
                                </span>
                            </button>
                        );
                    })}
                </div>
            </div>
        );
    };

    const renderMembers = () => {
        const people = [{ type: 'head', index: null, user: crewData.head, isHead: true }, ...crewData.members.map((m, i) => ({ type: 'member', index: i, user: m }))];
        return (
            <div className="view">
                {heading(`${crew} Crew`, 'Select your name to log in and see your tasks.')}
                <div className="grid">
                    {people.map((p) => {
                        const s = personStats(p.user);
                        const status = accountStatus(p.user);
                        return (
                            <button
                                key={p.isHead ? 'head' : p.index}
                                type="button"
                                className={`card person-card${status !== 'active' ? ' is-inactive' : ''}`}
                                onClick={() => loginPerson(p.type, p.index)}
                            >
                                <h3>{p.user.name}</h3>
                                {p.isHead && <span className="card-meta">Crew Head</span>}
                                {accountChip(p.user)}
                                <ProgressBar value={percent(s)} label={`${p.user.name} progress`} />
                                <span className="progress-text">{s.total === 0 ? 'No tasks yet' : `${s.done}/${s.total} tasks done`}</span>
                                {status === 'active' && <span className="card-cta">Log in →</span>}
                            </button>
                        );
                    })}
                </div>
                {crewData.members.length === 0 && <p className="empty">No members yet. The Event Head can add members from the Event Head Dashboard.</p>}
            </div>
        );
    };

    const renderEventHead = () => {
        const stats = eventStats(eventData);
        const entries = [];
        Object.keys(eventData.crews).forEach((c) => {
            sortTasks(eventData.crews[c].head.tasks).forEach((t) => entries.push({ crew: c, task: t }));
        });
        const allHeadTasks = entries.map((e) => e.task);
        const shown = filterTasks(allHeadTasks, filter);
        const shownIds = new Set(shown.map((t) => t.id));
        const pendingHeadTasks = allHeadTasks.filter((t) => !t.done).length;

        return (
            <div className="view">
                {heading('Event Head Dashboard', `Managing “${event}”. Assign tasks to crew heads and manage team accounts.`)}
                <Tabs
                    tabs={[
                        { id: 'tasks', label: 'Tasks', badge: pendingHeadTasks },
                        { id: 'team', label: 'Team & Accounts' },
                    ]}
                    value={dashTab}
                    onChange={setDashTab}
                />

                {dashTab === 'tasks' ? (
                    <>
                        <StatTiles stats={stats} />
                        <h3 className="section-title">Assign a task to a crew head</h3>
                        {renderTaskForm(true)}
                        <h3 className="section-title">Tasks assigned to crew heads</h3>
                        {allHeadTasks.length === 0 ? (
                            <p className="empty">No tasks assigned to crew heads yet. Use the form above to add the first one.</p>
                        ) : (
                            <>
                                <FilterBar tasks={allHeadTasks} value={filter} onChange={setFilter} />
                                {Object.keys(eventData.crews).map((c) => {
                                    const rows = entries.filter((e) => e.crew === c && shownIds.has(e.task.id));
                                    if (rows.length === 0) return null;
                                    return (
                                        <Fragment key={c}>
                                            <h4 className="group-title">
                                                {c} Crew Head <span>{eventData.crews[c].head.hasPassword ? `– ${eventData.crews[c].head.name}` : '(not set up)'}</span>
                                            </h4>
                                            <ul className="task-list">
                                                {rows.map(({ task }) => (
                                                    <TaskItem key={task.id} task={task} onDelete={() => deleteTask({ crew: c, type: 'head' }, task)} />
                                                ))}
                                            </ul>
                                        </Fragment>
                                    );
                                })}
                                {shown.length === 0 && <p className="empty">No tasks match this filter.</p>}
                            </>
                        )}
                    </>
                ) : (
                    <div className="team-list">
                        {Object.keys(eventData.crews).map((c) => {
                            const cd = eventData.crews[c];
                            const s = crewStats(cd);
                            const headOwner = { crew: c, type: 'head' };
                            return (
                                <section key={c} className="team-card">
                                    <div className="team-card-head">
                                        <h3>{c} Crew</h3>
                                        <span className="progress-text">
                                            {s.done}/{s.total} tasks done
                                        </span>
                                    </div>
                                    <ProgressBar value={percent(s)} label={`${c} crew progress`} />

                                    <div className="person-row">
                                        <div className="person-main">
                                            <strong>{cd.head.name}</strong>
                                            <span className="card-meta">Crew Head</span>
                                        </div>
                                        {accountChip(cd.head)}
                                        <div className="row-actions">
                                            <button type="button" className="mini-btn" onClick={() => openSetHead(c)}>
                                                {cd.head.hasPassword ? 'Edit' : 'Set up'}
                                            </button>
                                            {cd.head.hasPassword && (
                                                <button type="button" className="mini-btn" onClick={() => openResetPassword(headOwner)}>
                                                    Reset password
                                                </button>
                                            )}
                                            {cd.head.locked && (
                                                <button type="button" className="mini-btn warn" onClick={() => unlockAccount(headOwner)}>
                                                    Unlock
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    {cd.members.map((m, i) => {
                                        const owner = { crew: c, type: 'member', index: i };
                                        return (
                                            <div className="person-row" key={`${m.name}-${i}`}>
                                                <div className="person-main">
                                                    <strong>{m.name}</strong>
                                                    <span className="card-meta">Member · {personStats(m).done}/{personStats(m).total} tasks done</span>
                                                </div>
                                                {accountChip(m)}
                                                <div className="row-actions">
                                                    <button type="button" className="mini-btn" onClick={() => openResetPassword(owner)}>
                                                        Reset password
                                                    </button>
                                                    {m.locked && (
                                                        <button type="button" className="mini-btn warn" onClick={() => unlockAccount(owner)}>
                                                            Unlock
                                                        </button>
                                                    )}
                                                    <button type="button" className="mini-btn danger" onClick={() => removeMember(c, i)}>
                                                        Remove
                                                    </button>
                                                </div>
                                            </div>
                                        );
                                    })}
                                    <button type="button" className="mini-btn add" onClick={() => openAddMember(c)}>
                                        + Add member
                                    </button>
                                </section>
                            );
                        })}
                    </div>
                )}
            </div>
        );
    };

    const renderCrewHead = () => {
        const ownOwner = { crew, type: 'head' };
        const own = personStats(crewData.head);
        const memberOverview = crewData.members.map((m, i) => ({ m, i, stats: personStats(m) }));
        const membersPending = memberOverview.reduce((n, x) => n + x.stats.pending, 0);
        return (
            <div className="view">
                {heading(`${crew} Crew Head Dashboard`, 'Your own tasks are under “My tasks”. Use “Team tasks” to assign work to your members.')}
                <Tabs
                    tabs={[
                        { id: 'tasks', label: 'My tasks', badge: own.pending },
                        { id: 'team', label: 'Team tasks', badge: membersPending },
                    ]}
                    value={dashTab}
                    onChange={setDashTab}
                />
                {dashTab === 'tasks' ? (
                    renderOwnTasks(ownOwner)
                ) : (
                    <>
                        {crewData.members.length === 0 ? (
                            <Notice tone="info">This crew has no members yet. Ask the Event Head to add members, then you can assign tasks to them here.</Notice>
                        ) : (
                            <>
                                <h3 className="section-title">Assign a task to a member</h3>
                                {renderTaskForm(false)}
                                <h3 className="section-title">Member progress</h3>
                                {memberOverview.map(({ m, i, stats }) => (
                                    <section key={`${m.name}-${i}`} className="team-card">
                                        <div className="team-card-head">
                                            <h3>{m.name}</h3>
                                            <span className="progress-text">
                                                {stats.done}/{stats.total} done{stats.overdue > 0 && ` · ${stats.overdue} overdue`}
                                            </span>
                                        </div>
                                        <ProgressBar value={percent(stats)} label={`${m.name} progress`} />
                                        {m.tasks.length === 0 ? (
                                            <p className="empty small">No tasks assigned yet.</p>
                                        ) : (
                                            <ul className="task-list">
                                                {sortTasks(m.tasks).map((t) => (
                                                    <TaskItem key={t.id} task={t} onDelete={() => deleteTask({ crew, type: 'member', index: i }, t)} />
                                                ))}
                                            </ul>
                                        )}
                                    </section>
                                ))}
                            </>
                        )}
                    </>
                )}
            </div>
        );
    };

    const renderMember = () => (
        <div className="view">
            {heading('My Tasks', `${crew} Crew · Tick a task when you finish it.`)}
            {renderOwnTasks({ crew, type: 'member', index: userIndex })}
        </div>
    );

    const renderTasksView = () => {
        if (ctx.userType === 'project_head') return renderEventHead();
        if (ctx.userType === 'head') return renderCrewHead();
        return renderMember();
    };

    // If something the view depends on disappeared (e.g. deleted), fall back safely
    const viewIsValid =
        currentViewId === 'view-home' ||
        currentViewId === 'view-login' ||
        (currentViewId === 'view-admin' && ctx.userType === 'admin') ||
        (currentViewId === 'view-events' && clubData) ||
        (currentViewId === 'view-crews' && eventData) ||
        (currentViewId === 'view-members' && crewData) ||
        (currentViewId === 'view-tasks' && eventData && (ctx.userType === 'project_head' || (crewData && (ctx.userType === 'head' || userIndex >= 0))));

    const renderView = () => {
        // The public home page contains static content and must not wait for Supabase.
        // This lets visitors and search crawlers read the landing page even if the
        // database request is unavailable. Protected/app views still require the DB.
        if (currentViewId === 'view-home') {
            return renderHome();
        }

        if (dbStatus === 'loading') {
            return (
                <div className="view">
                    <div className="loading-card" role="status">
                        <span className="spinner" aria-hidden="true" />
                        Loading from the database…
                    </div>
                </div>
            );
        }
        if (dbStatus === 'error') {
            return (
                <div className="view">
                    <div className="loading-card error" role="alert">
                        <p>{dbError}</p>
                        <button type="button" className="action-btn" onClick={() => refresh()}>
                            Try again
                        </button>
                    </div>
                </div>
            );
        }
        if (!viewIsValid) {
            return (
                <div className="view">
                    {heading('Nothing here')}
                    <p className="page-hint">This page is no longer available.</p>
                    <div className="center-row">
                        <button type="button" className="action-btn" onClick={goHome}>
                            Go to home
                        </button>
                    </div>
                </div>
            );
        }
        switch (currentViewId) {
            case 'view-home':
                return renderHome();
            case 'view-login':
                return renderLogin();
            case 'view-admin':
                return renderAdmin();
            case 'view-events':
                return renderEvents();
            case 'view-crews':
                return renderCrews();
            case 'view-members':
                return renderMembers();
            default:
                return renderTasksView();
        }
    };

    return (
        <div>
            <button type="button" className="skip-link" onClick={() => document.getElementById('main')?.focus()}>
                Skip to content
            </button>

            <header className="main-header-wrapper">
                <div className="main-header">
                    <button type="button" className="logo-btn" onClick={goHome} aria-label="SocietySync – go to home page">
                        <BrandMark />
                        <div className="brand-text">
                            <h1>
                                Society<span>Sync</span>
                            </h1>
                            <p>One platform. Every society. Every event.</p>
                        </div>
                    </button>
                </div>
            </header>

            <nav className="sticky-nav-container" aria-label="Breadcrumb">
                <div className="nav-bar">
                    <div id="breadcrumb-trail">
                        {nav.stack.slice(0, nav.pos + 1).map((item, index) => {
                            const isLast = index === nav.pos;
                            return (
                                <Fragment key={index}>
                                    {index > 0 && <span className="breadcrumb-separator" aria-hidden="true">/</span>}
                                    {isLast ? (
                                        <span aria-current="page">{item.name}</span>
                                    ) : (
                                        <button type="button" className="nav-link" onClick={() => jumpTo(index)}>
                                            {item.name}
                                        </button>
                                    )}
                                </Fragment>
                            );
                        })}
                    </div>
                    <div className="nav-actions">
                        {loggedInLabel && <span className="user-badge">{loggedInLabel}</span>}
                        {loggedInLabel && (
                            <button type="button" className="nav-btn outline" onClick={logout}>
                                Log out
                            </button>
                        )}
                        <button type="button" className="nav-btn" onClick={goBack} disabled={nav.pos === 0}>
                            ← Back
                        </button>
                    </div>
                </div>
            </nav>


            <main className="container" id="main" tabIndex={-1}>
                {dbStatus === 'ready' && dbError && <Notice tone="warn">Connection problem: {dbError} Retrying automatically…</Notice>}
                <div key={`${currentViewId}-${nav.pos}`} className="view-anim">
                    {renderView()}
                </div>
            </main>

            <footer className="site-footer">
                SocietySync · Plan events, assign tasks, track progress.
                {currentViewId === 'view-home' && (
                    <>
                        {' · '}
                        <button type="button" className="footer-link" onClick={startAdmin}>
                            Site admin
                        </button>
                    </>
                )}
            </footer>

            {dialog && (
                <Modal
                    key={dialog.id}
                    title={dialog.title}
                    message={dialog.message}
                    fields={dialog.fields}
                    submitLabel={dialog.submitLabel}
                    showCancel={dialog.showCancel}
                    danger={dialog.danger}
                    onSubmit={dialog.onSubmit}
                    onClose={() => closeDialog(dialog.id)}
                />
            )}

            <ChatWidget token={ctx.token} />

            <ToastStack toasts={toasts} onDismiss={dismissToast} />
        </div>
    );
}
