import { getArtwork, searchArtwork } from '../../../../../src/server/scene/artwork';
import { localOnly } from '../../graphics-agent/shared';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// {actors:[{query,alternatives}]} -> for each, the best picture (or null) and the other matches by name.
// {name} -> that one picture, for "change picture". Only the pictures asked for ever leave the server.
const string = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
export async function POST(request: Request) {
  const blocked = localOnly(request); if (blocked) return blocked;
  let body: { name?: unknown; actors?: unknown };
  try {
    const text = await request.text(); if (text.length > 20000) throw new Error();
    body = JSON.parse(text) ?? {};
  } catch { return Response.json({ error: 'Invalid request JSON.' }, { status: 400 }); }
  try {
    if (body.name !== undefined) {
      const picture = await getArtwork(string(body.name, 100));
      return picture ? Response.json({ picture }) : Response.json({ error: 'There is no picture with that name.' }, { status: 404 });
    }
    if (!Array.isArray(body.actors)) return Response.json({ error: 'Nothing to search for.' }, { status: 400 });
    const results = await Promise.all(body.actors.slice(0, 8).map(async (a) => {
      const choices = await searchArtwork(string(a?.query, 80), Array.isArray(a?.alternatives) ? a.alternatives.map((t: unknown) => string(t, 80)) : [], 12);
      return { choices, picture: choices.length ? await getArtwork(choices[0].name) : null };
    }));
    return Response.json({ results });
  } catch (error) {
    console.error('[scene-builder] picture library:', (error as Error).message);
    return Response.json({ error: 'The picture library could not be read. Run npm install and try again.' }, { status: 500 });
  }
}
