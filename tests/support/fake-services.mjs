// Loaded into a TEST app server (NODE_OPTIONS="--import .../fake-services.mjs"): database requests go to
// fake-db.mjs, everything else that would leave this computer is recorded there and answered with a fake.
const real = globalThis.fetch, fake = process.env.FAKE_DB_URL || 'http://127.0.0.1:3199';
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input.url ?? input), headers = new Headers(init?.headers);
  if (headers.has('Neon-Connection-String')) return real(fake + '/sql', { method: 'POST', body: init.body });
  if (['localhost', '127.0.0.1'].includes(url.hostname)) return real(input, init);
  const form = init?.body instanceof FormData ? Object.fromEntries([...init.body].filter(([k]) => k === 'public_id')) : undefined;
  await real(fake + '/external', { method: 'POST', body: JSON.stringify({ url: url.href, form }) });
  if (url.hostname === 'api.cloudinary.com' && (await real(fake + '/control', { method: 'POST', body: '{}' }).then((r) => r.json())).cloudFail) return new Response('busy', { status: 500 });
  const google = globalThis.process.env.FAKE_GOOGLE_PROFILE;
  if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'fake' });
  if (url.pathname.endsWith('/userinfo') && google) return Response.json(await real(fake + '/control', { method: 'POST', body: '{}' }).then((r) => r.json()).then((c) => c.google ?? JSON.parse(google)));
  return Response.json({ result: 'ok' });
};
