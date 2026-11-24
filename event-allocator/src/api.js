// All communication with the database lives in this file.
// The website only calls the SQL functions defined in supabase/schema.sql.

import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

// false => the .env file is missing; the app shows a setup screen instead of crashing
export const isConfigured = Boolean(url && anonKey);

const client = isConfigured
    ? createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })
    : null;

const NETWORK_MESSAGE = 'Cannot reach the database. Please check your internet connection and try again.';
const NOT_UPDATED_MESSAGE = 'The database needs an update. Run the latest supabase/schema.sql in the Supabase SQL editor.';
const NOT_INSTALLED_MESSAGE = 'The database tables are not installed yet. Run supabase/schema.sql in the Supabase SQL editor.';

async function call(fn, params = {}) {
    let res;
    try {
        res = await client.rpc(fn, params);
    } catch {
        throw new Error(NETWORK_MESSAGE);
    }
    if (res.error) {
        const { message = '', code = '' } = res.error;
        if (code === 'PGRST202' || /could not find the function/i.test(message)) throw new Error(NOT_INSTALLED_MESSAGE);
        if (/failed to fetch|networkerror|network request failed|load failed/i.test(message)) throw new Error(NETWORK_MESSAGE);
        throw new Error(message || 'Something went wrong. Please try again.');
    }
    return res.data;
}

/* ---------------- reading ---------------- */

// Turns the flat lists from the database into the nested tree the screens use:
// { CLUB: { hasExcoPassword, events: { "Event name": { id, crews: { Crew: { id, head, members } } } } } }
export function buildTree(snap) {
    if (!Array.isArray(snap.societies)) throw new Error(NOT_UPDATED_MESSAGE);
    const tree = {};
    snap.societies.forEach((s) => {
        tree[s.key] = { hasExcoPassword: false, events: {} };
    });
    snap.settings.forEach((s) => {
        if (tree[s.club]) tree[s.club].hasExcoPassword = s.hasExcoPassword;
    });

    const toTask = (t) => ({ id: t.id, text: t.text, deadline: t.deadline || '', done: t.done, createdAt: t.createdAt });
    const headTasks = {};
    const memberTasks = {};
    snap.tasks.forEach((t) => {
        const bucket = t.memberId ? memberTasks : headTasks;
        const key = t.memberId || t.crewId;
        (bucket[key] ||= []).push(toTask(t));
    });

    const eventById = {};
    snap.events.forEach((e) => {
        if (!tree[e.club]) return;
        const entry = { id: e.id, crews: {} };
        tree[e.club].events[e.name] = entry;
        eventById[e.id] = entry;
    });

    const crewById = {};
    snap.crews.forEach((c) => {
        const ev = eventById[c.eventId];
        if (!ev) return;
        const crew = {
            id: c.id,
            head: { id: c.id, name: c.headName, hasPassword: c.hasPassword, locked: c.locked, tasks: headTasks[c.id] || [] },
            members: [],
        };
        ev.crews[c.name] = crew;
        crewById[c.id] = crew;
    });

    snap.members.forEach((m) => {
        crewById[m.crewId]?.members.push({ id: m.id, name: m.name, hasPassword: true, locked: m.locked, tasks: memberTasks[m.id] || [] });
    });
    return tree;
}

// token = null => public overview. With a token, task text this person may see is included.
export async function fetchSnapshot(token = null) {
    const snap = await call('get_snapshot', { p_token: token });
    return { tree: buildTree(snap), societies: snap.societies, me: snap.me };
}

// { SocietyKey: 'image path or data: URL' } – big, so it is only fetched when a society changed
export const fetchLogos = () => call('get_society_logos');

/* ---------------- logging in (resolve to { ok, token, error, code }) ---------------- */

export const excoLogin = (club, password) => call('exco_login', { p_club: club, p_password: password });
export const eventHeadLogin = (eventId, username, password) =>
    call('event_head_login', { p_event_id: eventId, p_username: username, p_password: password });
// memberId = null logs in the crew head
export const personLogin = (crewId, memberId, password) =>
    call('person_login', { p_crew_id: crewId, p_member_id: memberId, p_password: password });
export const adminLogin = (password) => call('admin_login', { p_password: password });
export const logoutSession = (token) => call('logout', { p_token: token });

/* ---------------- actions (throw an Error with a readable message when refused) ---------------- */

export const createEvent = (token, name, headUsername, headPassword) =>
    call('create_event', { p_token: token, p_name: name, p_head_username: headUsername, p_head_password: headPassword });
export const deleteEvent = (token, eventId) => call('delete_event', { p_token: token, p_event_id: eventId });

export const setHead = (token, crewId, name, password) =>
    call('set_head', { p_token: token, p_crew_id: crewId, p_name: name, p_password: password });
export const addMember = (token, crewId, name, password) =>
    call('add_member', { p_token: token, p_crew_id: crewId, p_name: name, p_password: password });
export const resetPassword = (token, crewId, memberId, password) =>
    call('reset_password', { p_token: token, p_crew_id: crewId, p_member_id: memberId, p_password: password });
export const unlockAccount = (token, crewId, memberId) =>
    call('unlock_account', { p_token: token, p_crew_id: crewId, p_member_id: memberId });
export const removeMember = (token, memberId) => call('remove_member', { p_token: token, p_member_id: memberId });

export const addTask = (token, crewId, memberId, text, deadline) =>
    call('add_task', { p_token: token, p_crew_id: crewId, p_member_id: memberId, p_text: text, p_deadline: deadline || null });
export const toggleTask = (token, taskId) => call('toggle_task', { p_token: token, p_task_id: taskId });
export const deleteTask = (token, taskId) => call('delete_task', { p_token: token, p_task_id: taskId });

/* ---------------- site admin: societies ---------------- */

export const addSociety = (token, key, name, image, excoPassword) =>
    call('add_society', { p_token: token, p_key: key, p_name: name, p_image: image || null, p_exco_password: excoPassword });
export const setExcoPassword = (token, key, password) =>
    call('set_exco_password', { p_token: token, p_key: key, p_password: password });
// image: null = keep the current logo, '' = remove it, a data: URL = new logo
export const updateSociety = (token, key, name, image) =>
    call('update_society', { p_token: token, p_key: key, p_name: name, p_image: image });
export const deleteSociety = (token, key) => call('delete_society', { p_token: token, p_key: key });
export const resetExcoPassword = (token, key) => call('reset_exco_password', { p_token: token, p_key: key });
