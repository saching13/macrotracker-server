// Puts the throwaway e2e account in a known state through the API (Maestro's
// runScript: `http`, `json`, the -e variables and MAESTRO_-prefixed environment
// variables are globals here; the password comes in as MAESTRO_MT_PASSWORD):
//   - nothing in the diary today (a run that stopped early leaves its entries);
//   - one food, "Maestro Oat Bar", with a barcode number of its own, so looking
//     it up never needs Open Food Facts.
// The phone picks both up through sync after signing in.

const base = MT_SERVER.replace(/\/+$/, '');
const FOOD = { name: 'Maestro Oat Bar', barcode: '2000000000015' };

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

const token = call('POST', '/v1/auth/login', null, {
  email: MT_EMAIL,
  password: MAESTRO_MT_PASSWORD,
  client: 'app',
  device: { name: 'Maestro seed', platform: 'cli' },
}).access_token;

try {
  // The diary's day is the phone's, and the simulator has this computer's clock.
  const now = new Date();
  const two = (n) => String(n).padStart(2, '0');
  const today = now.getFullYear() + '-' + two(now.getMonth() + 1) + '-' + two(now.getDate());
  for (const e of call('GET', '/macro/v1/day?date=' + today, token).entries) {
    call('DELETE', '/macro/v1/entries/' + e.id, token);
  }

  const found = call('GET', '/macro/v1/foods/search?q=' + encodeURIComponent(FOOD.name), token).foods;
  if (!found.some((f) => f.name === FOOD.name && f.barcode === FOOD.barcode)) {
    call('POST', '/macro/v1/foods', token, {
      name: FOOD.name,
      barcode: FOOD.barcode,
      serving_qty: 100,
      serving_unit: 'g',
      kcal_per_serving: 400,
      protein_g: 10,
      carb_g: 60,
      fat_g: 13,
    });
  }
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
