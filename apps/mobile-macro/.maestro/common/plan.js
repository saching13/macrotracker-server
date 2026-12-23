// Puts the throwaway e2e account's plan in a known state through sync (see
// seed.js for the globals). PLAN, from the flow, is one of:
//   none: no profile, goals, programs, targets or weigh-ins, as a new account;
//   due:  a program losing weight, 30 days of diary and weigh-ins, and targets
//         from eight days ago, so a check-in is due whatever day it is.
// The phone picks it up through its next sync, such as when it's opened.

const base = MT_SERVER.replace(/\/+$/, '');
const PLAN_TABLES = ['user_profile', 'goals', 'programs', 'targets', 'weight_entries', 'app_meta'];
const SCHEMA = 11;

function call(method, path, token, body) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  const init = { method: method, headers: headers };
  // No Content-Type without a body: the API refuses an empty JSON body.
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = http.request(base + path, init);
  if (res.status >= 400) throw new Error(method + ' ' + path + ': ' + res.status + ' ' + res.body);
  return res.body ? json(res.body) : null;
}

const hex = (n) => {
  let s = '';
  while (s.length < n) s += Math.floor(Math.random() * 16).toString(16);
  return s;
};
const uuid = () => [hex(8), hex(4), '4' + hex(3), 'a' + hex(3), hex(12)].join('-');
const two = (n) => String(n).padStart(2, '0');
const now = new Date();
// The simulator has this computer's clock.
const day = (ago) => {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ago, 12);
  return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate());
};

const token = call('POST', '/v1/auth/login', null, {
  email: MT_EMAIL,
  password: MAESTRO_MT_PASSWORD,
  client: 'app',
  device: { name: 'Maestro plan', platform: 'cli' },
}).access_token;

function push(changes) {
  for (let i = 0; i < changes.length; i += 100) {
    const res = call('POST', '/macro/v1/sync/push', token, {
      schema_version: SCHEMA,
      client_now: new Date().toISOString(),
      changes: changes
        .slice(i, i + 100)
        .map((c) => Object.assign({ change_id: uuid(), changed_at: new Date().toISOString() }, c)),
    });
    const bad = res.results.filter((r) => r.result !== 'applied');
    if (bad.length > 0) throw new Error('push: ' + JSON.stringify(bad[0]));
  }
}

function clear() {
  const gone = [];
  let since = 0;
  for (;;) {
    const page = call('GET', '/macro/v1/sync/pull?since=' + since + '&limit=1000', token);
    for (const c of page.changes) {
      // Entries of earlier days are only this script's.
      const mine = c.table === 'log_entries' && c.id.indexOf('e2e-') === 0;
      if (c.row && (PLAN_TABLES.indexOf(c.table) >= 0 || mine)) {
        gone.push({ table: c.table, op: 'delete', id: c.id, row: null });
      }
    }
    since = page.next;
    if (!page.has_more) break;
  }
  push(gone);
}

function due() {
  const made = new Date(now.getTime() - 40 * 86400000).toISOString();
  const rows = [];
  const add = (table, row) => rows.push({ table: table, op: 'insert', id: row.id, row: row });
  add('user_profile', {
    id: 'me',
    sex: 'female',
    birth_date: '1990-06-15',
    height_cm: 170,
    activity_seed: 'lightly_active',
    unit_mass: 'kg',
    unit_energy: 'kcal',
    created_at: made,
  });
  add('goals', {
    id: 'e2e-goal',
    goal_type: 'lose',
    start_date: day(40),
    start_weight_kg: 74,
    target_weight_kg: 66,
    rate_value: 0.5,
    rate_unit: 'mass_per_week',
    status: 'active',
    created_at: made,
    ended_at: null,
  });
  add('programs', {
    id: 'e2e-program',
    goal_type: 'lose',
    rate_value: 0.5,
    rate_unit: 'mass_per_week',
    diet_style: 'balanced',
    protein_policy: 'g_per_kg_bodyweight',
    custom_protein_pct: null,
    custom_carb_pct: null,
    custom_fat_pct: null,
    program_style: 'coached',
    macro_style: 'balanced',
    protein_level: 'moderate',
    day_plan: null,
    calorie_floor: 'standard',
    training: 'none',
    goal_id: 'e2e-goal',
    started_at: made,
    active: 1,
  });
  for (let weekday = 1; weekday <= 7; weekday++) {
    add('targets', {
      id: 'e2e-target-' + weekday,
      effective_date: day(8),
      kcal: 2500,
      protein_g: 130,
      carb_g: 250,
      fat_g: 80,
      expenditure_estimate: 2600,
      generated_at: made,
      reason: 'check_in',
      weekday: weekday,
    });
  }
  for (let ago = 1; ago <= 30; ago++) {
    add('weight_entries', {
      id: 'e2e-weight-' + ago,
      local_date: day(ago),
      weight_kg: Math.round((72 + ago * 0.05) * 10) / 10,
      source: 'manual',
      health_uuid: null,
      created_at: made,
    });
    add('log_entries', {
      id: 'e2e-entry-' + ago,
      local_date: day(ago),
      meal: 'lunch',
      food_id: null,
      recipe_id: null,
      quantity: 1,
      kcal: 1800,
      protein_g: 120,
      carb_g: 180,
      fat_g: 66,
      health_uuid: null,
      created_at: made,
      logged_time: '12:30',
      serving_label: null,
      serving_amount: null,
    });
  }
  push(rows);
}

try {
  clear();
  if (PLAN === 'due') due();
} finally {
  // As in seed.js.
  try {
    call('POST', '/v1/auth/logout', token);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.log('plan: logout failed: ' + e.message);
  }
}
