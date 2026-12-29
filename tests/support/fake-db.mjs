// A throwaway Postgres in memory (PGlite) that answers like Neon's HTTP endpoint. Nothing real is touched.
//   PGLITE_MODULE=.../@electric-sql/pglite/dist/index.js PORT=3199 node tests/support/fake-db.mjs
// Tests can POST /control {delay, fail} (ms, true) to act like a slow or broken database, {missing} (a table name)
// to act as if that table did not exist, {cloudFail} to let Cloudinary refuse, and GET /external
// for the requests that fake-services.mjs kept from leaving the app server.
import http from 'node:http';
const { PGlite, types } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const { pgcrypto } = await import(new URL('./contrib/pgcrypto.js', process.env.PGLITE_MODULE ? 'file://' + process.env.PGLITE_MODULE : import.meta.resolve('@electric-sql/pglite')).href);
const db = await PGlite.create({ extensions: { pgcrypto } }), control = { delay: 0, fail: false, only: '', missing: '', queries: 0 }, external = [];
const raw = Object.fromEntries(Object.values(types).filter((n) => typeof n === 'number').map((n) => [n, (v) => v]));
const read = (r) => new Promise((done) => { let s = ''; r.on('data', (d) => (s += d)); r.on('end', () => done(s ? JSON.parse(s) : {})); });
http.createServer(async (req, res) => {
  const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); }, body = await read(req);
  if (req.url === '/control') { Object.assign(control, body); return send(200, control); }
  if (req.url === '/external') { if (req.method === 'POST') external.push(body); return send(200, external); }
  control.queries++;
  const applies = !control.only || body.query.includes(control.only);
  if (applies && control.delay) await new Promise((r) => setTimeout(r, control.delay));
  if (applies && control.fail) return send(400, { message: 'fake database failure' });
  if (control.missing && body.query.includes(control.missing)) return send(400, { message: `relation "${control.missing}" does not exist`, code: '42P01' });
  try {
    const r = await db.query(body.query, body.params, { rowMode: 'array', parsers: raw, serializers: raw });
    send(200, { command: '', rowCount: r.affectedRows ?? r.rows.length, rows: r.rows, fields: r.fields.map((f) => ({ name: f.name, dataTypeID: f.dataTypeID })) });
  } catch (e) { send(400, { message: e.message, code: e.code }); }
}).listen(Number(process.env.PORT || 3199), '127.0.0.1', () => console.log('fake database ready'));
