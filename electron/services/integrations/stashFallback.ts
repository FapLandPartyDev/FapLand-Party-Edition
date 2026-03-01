import path from "node:path";
import { createHash } from "node:crypto";
import { stat } from "node:fs/promises";
import { z } from "zod";
import { isVideoExtension } from "../../../src/constants/videoFormats";
import { getDb } from "../db";
import { getStore } from "../store";
import { stashProvider } from "./providers/stashProvider";
import { getExternalSourceById } from "./store";
import type { ExternalSource } from "./types";

const filesSchema = z.object({ video: z.string().optional(), funscript: z.string().optional() });
type Files = z.infer<typeof filesSchema>;

function key(source: ExternalSource, sceneId: string) {
  const id = createHash("sha256")
    .update(JSON.stringify([source.id, source.baseUrl]))
    .digest("hex");
  return `integrations.localFallbacks.${id}.scene-${sceneId}`;
}

function readFiles(source: ExternalSource, sceneId: string): Files {
  return filesSchema.safeParse(getStore().get(key(source, sceneId))).data ?? {};
}

function sceneMedia(target: string) {
  const match = new URL(target).pathname.match(/\/scene\/(\d+)\/(stream|funscript)(?:[./].*)?$/i);
  if (!match) return null;
  return {
    sceneId: match[1],
    kind: match[2].toLowerCase() === "stream" ? ("video" as const) : ("funscript" as const),
  };
}

function validFile(kind: keyof Files, file: string) {
  const ext = path.extname(file).toLowerCase();
  return path.isAbsolute(file) && (kind === "video" ? isVideoExtension(ext) : ext === ".funscript");
}

// Called only after the proxy has verified the source and target.
export function stashFallbackFor(source: ExternalSource, target: string) {
  const media = sceneMedia(target);
  if (!media) return null;
  const file = readFiles(source, media.sceneId)[media.kind];
  return file && validFile(media.kind, file) ? { file, kind: media.kind } : null;
}

function requireSource(sourceId: string) {
  const source = getExternalSourceById(sourceId);
  if (!source) throw new Error("Stash source no longer exists.");
  return source;
}

export async function listStashFallbacks(sourceId: string) {
  const source = requireSource(sourceId);
  const rounds = await getDb().query.round.findMany({
    columns: { name: true },
    with: {
      acquisitionCandidates: { columns: { sourcePath: true } },
      resources: { columns: { videoUri: true, funscriptUri: true } },
    },
  });
  const scenes = new Map<
    string,
    { names: Set<string>; aliases: Set<string>; kinds: Set<keyof Files> }
  >();
  for (const round of rounds) {
    for (const resource of round.resources) {
      for (const [kind, uri] of [
        ["video", resource.videoUri],
        ["funscript", resource.funscriptUri],
      ] as const) {
        if (!uri) continue;
        const target = uri.startsWith("app://external/stash?")
          ? new URL(uri).searchParams.get("target")
          : uri;
        if (!target || !stashProvider.canHandleUri(target, source)) continue;
        const media = sceneMedia(target);
        if (!media || media.kind !== kind) continue;
        const scene = scenes.get(media.sceneId) ?? {
          names: new Set<string>(),
          aliases: new Set<string>(),
          kinds: new Set<keyof Files>(),
        };
        scene.names.add(round.name);
        for (const candidate of round.acquisitionCandidates) {
          scene.aliases.add(path.posix.parse(candidate.sourcePath.replaceAll("\\", "/")).name);
        }
        scene.kinds.add(kind);
        scenes.set(media.sceneId, scene);
      }
    }
  }
  const rows = await Promise.all(
    Array.from(scenes, async ([sceneId, { names, kinds, aliases }]) => {
      const files = readFiles(source, sceneId);
      const missing: (keyof Files)[] = [];
      for (const kind of kinds) {
        const file = files[kind];
        if (
          file &&
          !(await stat(file)
            .then((info) => info.isFile())
            .catch(() => false))
        )
          missing.push(kind);
      }
      return {
        sceneId,
        aliases: [...names, ...aliases],
        name: [...names].join(" / "),
        kinds: [...kinds],
        files,
        missing,
      };
    })
  );
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

export const setStashFallbackInput = z.object({
  sourceId: z.string().min(1),
  sceneId: z.string().regex(/^\d+$/),
  kind: z.enum(["video", "funscript"]),
  file: z.string().nullable(),
});

export async function setStashFallback({
  sourceId,
  sceneId,
  kind,
  file,
}: z.infer<typeof setStashFallbackInput>) {
  if (file !== null) {
    if (!validFile(kind, file) || !(await stat(file)).isFile())
      throw new Error("Choose a valid local media file.");
  }
  const source = requireSource(sourceId);
  const files = readFiles(source, sceneId);
  if (file === null) delete files[kind];
  else files[kind] = file;
  if (files.video || files.funscript) getStore().set(key(source, sceneId), files);
  else getStore().delete(key(source, sceneId));
  return files;
}
