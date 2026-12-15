// Preloaded into add_school.mjs by the test: replaces fetch with an in-memory
// Google (token endpoint, Firestore documents, database creation).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const store = process.env.FAKE_STORE;
const load = () => (existsSync(store) ? JSON.parse(readFileSync(store, 'utf8')) : { docs: {}, databases: [] });
const save = (s) => writeFileSync(store, JSON.stringify(s));
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  const method = init.method || 'GET';
  if (u.hostname === 'oauth2.googleapis.com') return json({ access_token: 'svc', expires_in: 3600 });
  const state = load();
  if (u.pathname.endsWith('/databases') && method === 'POST') {
    const id = u.searchParams.get('databaseId');
    if (process.env.FAKE_DB_FAILS) return json({ error: { message: 'quota' } }, 429);
    if (state.databases.includes(id)) return json({}, 409);
    state.databases.push(id); save(state);
    return json({ name: 'projects/p/operations/op1', done: true });
  }
  const m = u.pathname.match(/\/databases\/([^/]+)\/documents\/(.*)$/);
  if (!m) return json({}, 404);
  const [, database, rest] = m;
  if (method === 'POST') {
    const id = u.searchParams.get('documentId');
    const key = `${database}/${rest}/${id}`;
    if (state.docs[key]) return json({}, 409);
    state.docs[key] = JSON.parse(init.body).fields; save(state);
    return json({});
  }
  const key = `${database}/${rest.split('?')[0]}`;
  if (method === 'GET') return state.docs[key] ? json({ fields: state.docs[key] }) : json({}, 404);
  if (method === 'DELETE') { delete state.docs[key]; save(state); return json({}); }
  if (method === 'PATCH') {
    state.docs[key] = { ...(state.docs[key] || {}), ...JSON.parse(init.body).fields }; save(state);
    return json({});
  }
  return json({}, 404);
};
