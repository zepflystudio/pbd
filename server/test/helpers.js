import request from 'supertest';
import { createApp } from '../src/app.js';
import { one, many, q } from '../src/db.js';
import { setLimits } from '../src/lib/validate.js';

let app;
export function getApp() { if (!app) { setLimits({}); app = createApp(); } return app; }

const PW = { owner: 'Owner@1234', manager: 'Manager@1234', munshi1: 'Munshi@1234', munshi2: 'Munshi@1234', accountant: 'Account@1234' };
const agents = {};

/** Logged-in supertest agent that sends the CSRF header on every request. */
export async function login(username, { fresh = false } = {}) {
  if (agents[username] && !fresh) return agents[username];
  const agent = request.agent(getApp());
  const res = await agent.post('/api/auth/login').set('X-Requested-With', 'pbd').send({ username, password: PW[username] });
  if (res.status !== 200) throw new Error(`login ${username} failed: ${res.status} ${JSON.stringify(res.body)}`);
  const wrap = (m) => (url) => agent[m](url).set('X-Requested-With', 'pbd');
  agents[username] = { get: wrap('get'), post: wrap('post'), put: wrap('put'), delete: wrap('delete'), agent };
  return agents[username];
}

export const site = (code) => one('SELECT * FROM sites WHERE code=$1', [code]);
export { one, many, q, request };
