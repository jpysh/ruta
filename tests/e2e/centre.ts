import { request, type FullConfig } from '@playwright/test';

/**
 * The centre's own clock. CI starts its centre in a zone where it is morning
 * (morning.sh), so a test asks here for the zone and never writes one itself.
 * Read once from the server, before the tests.
 */
export default async function readCentreZone(config: FullConfig) {
  const api = await request.newContext({ baseURL: config.projects[0].use.baseURL });
  const { token } = await (await api.post('/api/auth/login', { data: { email: 'admin@example.com', password: 'demo1234' } })).json();
  const settings = await (await api.get('/api/settings', { headers: { Authorization: `Bearer ${token}` } })).json();
  await api.dispose();
  if (!settings.timezone) throw new Error('The centre did not say its timezone: is the demo centre up, with its demo password?');
  process.env.CENTRE_TZ = settings.timezone;
}

export const TZ = process.env.CENTRE_TZ || 'Asia/Kolkata';

/** The centre's today, or n days on, as 2030-03-12. */
export const centreDay = (n = 0) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: TZ });

/** The moment the centre's clock shows this time on this day. */
export const centreTime = (day: string, time: string) => {
  const utc = Date.parse(`${day}T${time}:00Z`);
  const shown = Date.parse(`${new Date(utc).toLocaleString('sv-SE', { timeZone: TZ }).replace(' ', 'T')}Z`);
  return new Date(utc - (shown - utc));
};
