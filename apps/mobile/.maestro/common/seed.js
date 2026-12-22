// Puts the throwaway e2e account in a known state through the API (Maestro's
// runScript: `http`, `json`, the -e variables and MAESTRO_-prefixed environment
// variables are globals here; the password comes in as MAESTRO_MT_PASSWORD):
//   - one routine, "Maestro Push": Bench Press, 2 sets of 5 at 60 kg (older
//     "Maestro Push" routines are deleted, and the new one gets a fresh id, so
//     workouts from earlier runs don't count as today's session);
//   - no routine folders and no workout in progress (a run that stopped early
//     leaves them, and they'd sync back to the next clean install);
//   - a one-day rotation of it, so today's session is due (moves left by
//     an earlier run, e.g. one that stopped inside schedule-move, are
//     deleted first: they outlive a new schedule);
//   - kg / km / cm, with the body module on.
// The phone picks all of it up through sync after signing in.

const base = MT_SERVER.replace(/\/+$/, '');
const ROUTINE = 'Maestro Push';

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

const session = call('POST', '/v1/auth/login', null, {
  email: MT_EMAIL,
  password: MAESTRO_MT_PASSWORD,
  client: 'app',
  device: { name: 'Maestro seed', platform: 'cli' },
});
const token = session.access_token;

try {
  const found = call('GET', '/fitness/v1/exercises?q=' + encodeURIComponent('bench press'), token).exercises;
  const bench = found.find((e) => /^bench press/i.test(e.title)) || found[0];
  if (!bench) throw new Error('no Bench Press in the exercise catalog');

  for (const r of call('GET', '/fitness/v1/routines', token).routines) {
    if (r.title === ROUTINE) call('DELETE', '/fitness/v1/routines/' + r.id, token);
  }
  for (const f of call('GET', '/fitness/v1/routine-folders', token).folders) {
    call('DELETE', '/fitness/v1/routine-folders/' + f.id, token);
  }
  for (const w of call('GET', '/fitness/v1/workouts', token).workouts) {
    if (!w.ended_at) call('DELETE', '/fitness/v1/workouts/' + w.id, token);
  }
  const id = 'maestro-push-' + Date.now();
  call('POST', '/fitness/v1/routines', token, {
    id: id,
    title: ROUTINE,
    exercises: [
      {
        exercise_id: bench.id,
        rest_seconds: 60,
        sets: [
          { type: 'normal', reps_min: 5, reps_max: 5, weight_kg: 60 },
          { type: 'normal', reps_min: 5, reps_max: 5, weight_kg: 60 },
        ],
      },
    ],
  });
  for (const m of call('GET', '/fitness/v1/schedule', token).moves) {
    call('DELETE', '/fitness/v1/schedule/moves/' + encodeURIComponent(m.id), token);
  }
  call('PUT', '/fitness/v1/schedule', token, {
    mode: 'rotation',
    week_start: 'mon',
    slots: [{ slot: 0, routine_id: id }],
  });
  call('PATCH', '/fitness/v1/settings', token, {
    unit_weight: 'kg',
    unit_distance: 'km',
    unit_length: 'cm',
    modules: { body: true },
  });
  output.routineId = id;
} finally {
  // A failed logout mustn't hide the error that got us here; the session
  // expires on its own.
  try {
    call('POST', '/v1/auth/logout', token);
  } catch (e) {
    // Maestro's script console documents only log().
    // eslint-disable-next-line no-console
    console.log('seed: logout failed: ' + e.message);
  }
}
