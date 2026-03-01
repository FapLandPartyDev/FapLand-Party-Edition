import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ZPlaylistEnvelopeV1 } from "../src/game/playlistSchema";
import { toGameConfigFromPlaylist } from "../src/game/playlistRuntime";
import { toEditorGraphConfig, toGraphBoardConfig } from "../src/features/map-editor/EditorState";
import { validateGraphConfig } from "../src/features/map-editor/validateGraphConfig";

const html = readFileSync("docs/astral-ruins.html", "utf8");
const source = html.split('<script id="generator">')[1]!.split("</script>")[0]!;
const generate = Function(source + ";return makePlaylist")();
describe("Astral Ruins playlist", () => {
  it("ships the preview's default layout", () =>
    expect(generate(1)).toEqual(JSON.parse(readFileSync("docs/astral-ruins.fplay", "utf8"))));
  it("ships the eight-sector layout", () =>
    expect(generate(8)).toEqual(JSON.parse(readFileSync("docs/astral-ruins-xl.fplay", "utf8"))));
  it.each([1, 2, 4, 8])("round trips %i sectors through the editor and game", (count) => {
    const { config } = ZPlaylistEnvelopeV1.parse(generate(count));
    const g = config.boardConfig;
    if (g.mode !== "graph") throw Error("Expected graph");
    const editor = toEditorGraphConfig(g);
    expect(validateGraphConfig(editor, []).errors).toEqual([]);
    const saved = toGraphBoardConfig(editor);
    expect(saved.nodes).toMatchObject(g.nodes);
    expect(saved.edges).toMatchObject(g.edges);
    const game = toGameConfigFromPlaylist({ ...config, boardConfig: saved }, []);
    expect(game.runtimeGraph?.edges).toMatchObject(g.edges);
    expect(game.board.map((n) => n.id)).toEqual(g.nodes.map((n) => n.id));
    const reached = new Set([g.startNodeId]);
    for (const n of g.nodes) {
      expect(reached.has(n.id)).toBe(true);
      const exits = g.edges.filter((e) => e.fromNodeId === n.id);
      if (n.kind !== "end") expect(exits.some((e) => !e.gateCost)).toBe(true);
      exits.forEach((e) => reached.add(e.toNodeId));
    }
  });
});
