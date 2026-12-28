// Promoted to src/utils/ai/generatedCanvasSandbox.ts for Milestone 3 (a generated-canvas
// layer on the real editor timeline needs the exact same isolation, parametrized to any
// layer size instead of this page's fixed 640x360). Re-exported here, unchanged in value,
// so this page and its existing usage keep working byte-for-byte.
import { AUTHOR_WIDTH, AUTHOR_HEIGHT, WORKER_SRC, buildIframeSrcDoc, SandboxResult } from "../../../src/utils/ai/generatedCanvasSandbox";

export { AUTHOR_WIDTH, AUTHOR_HEIGHT, WORKER_SRC };
export type { SandboxResult };
export const IFRAME_SRC_DOC = buildIframeSrcDoc(AUTHOR_WIDTH, AUTHOR_HEIGHT);
