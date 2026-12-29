import { NextRequest, NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { getCurrentUser } from "@/lib/getCurrentUser";
import { cloudinaryDelete } from "@/lib/cloudinary";
import { ownBgPublicIds } from "@/lib/bgRemovedAssets";

// An id that is no UUID cannot exist; Postgres would answer it with an error.
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const notFound = () => NextResponse.json({ error: "Project not found." }, { status: 404 });

// GET /api/projects/[id] — load one project (must belong to the
// signed-in user) for the editor to resume from.
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await getCurrentUser(req);
    if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
    if (!UUID.test(params.id)) return notFound();

    const rows = await sql`
      SELECT id, name, aspect_ratio, thumbnail_url, project_json, updated_at, created_at
      FROM projects
      WHERE id = ${params.id} AND user_id = ${user.id}
    `;
    const project = rows[0];
    if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });

    await sql`
      INSERT INTO project_history (user_id, project_id, event)
      VALUES (${user.id}, ${project.id}, 'opened')
    `;

    return NextResponse.json({ project });
  } catch (err) {
    console.error("[api/projects/[id] GET]", err);
    return NextResponse.json({ error: "Could not load project." }, { status: 500 });
  }
}

// PUT /api/projects/[id] — save/autosave the project's current state.
// Body: { name?, aspectRatio?, thumbnailUrl?, projectJson, baseUpdatedAt? }. baseUpdatedAt is the version the
// editor started from; when somebody saved a newer one meanwhile, nothing is overwritten (409).
export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await getCurrentUser(req);
    if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
    if (!UUID.test(params.id)) return notFound();

    const body = await req.json();

    // Confirm ownership before writing (and grab the previous JSON so we can
    // spot bg-removal assets that this save drops).
    const existing = await sql`SELECT id, project_json, updated_at FROM projects WHERE id = ${params.id} AND user_id = ${user.id}`;
    if (existing.length === 0) return NextResponse.json({ error: "Project not found." }, { status: 404 });

    if (body.baseUpdatedAt && new Date(body.baseUpdatedAt).getTime() !== new Date(existing[0].updated_at).getTime()) {
      return NextResponse.json({ error: "This project was changed in another tab or on another device." }, { status: 409 });
    }

    const name = body.name !== undefined ? String(body.name).slice(0, 200) : undefined;
    const aspectRatio = body.aspectRatio !== undefined ? String(body.aspectRatio) : undefined;
    const thumbnailUrl = body.thumbnailUrl !== undefined ? String(body.thumbnailUrl) : undefined;
    const projectJson = body.projectJson !== undefined ? JSON.stringify(body.projectJson) : undefined;

    const [project] = await sql`
      UPDATE projects SET
        name          = COALESCE(${name}, name),
        aspect_ratio  = COALESCE(${aspectRatio}, aspect_ratio),
        thumbnail_url = COALESCE(${thumbnailUrl}, thumbnail_url),
        project_json  = COALESCE(${projectJson}::jsonb, project_json),
        updated_at    = now()
      WHERE id = ${params.id} AND user_id = ${user.id}
      RETURNING id, name, aspect_ratio, thumbnail_url, updated_at, created_at
    `;

    // Clean up any bg-removal clips this save removed from the timeline.
    if (body.projectJson !== undefined) {
      const before = new Set(ownBgPublicIds(existing[0].project_json, user.id));
      const after = new Set(ownBgPublicIds(body.projectJson, user.id));
      const dropped = [...before].filter((id) => !after.has(id));
      if (dropped.length > 0) void cloudinaryDelete(dropped, "video");
    }

    return NextResponse.json({ project });
  } catch (err) {
    console.error("[api/projects/[id] PUT]", err);
    return NextResponse.json({ error: "Could not save project." }, { status: 500 });
  }
}

// DELETE /api/projects/[id]
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await getCurrentUser(req);
    if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
    if (!UUID.test(params.id)) return notFound();

    const result = await sql`
      DELETE FROM projects WHERE id = ${params.id} AND user_id = ${user.id}
      RETURNING id, project_json
    `;
    if (result.length === 0) return NextResponse.json({ error: "Project not found." }, { status: 404 });

    // Tear down this project's synced bg-removal assets.
    const publicIds = ownBgPublicIds(result[0].project_json, user.id);
    if (publicIds.length > 0) void cloudinaryDelete(publicIds, "video");

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[api/projects/[id] DELETE]", err);
    return NextResponse.json({ error: "Could not delete project." }, { status: 500 });
  }
}
