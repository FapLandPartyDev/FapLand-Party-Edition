import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { toGameConfigFromPlaylist } from "../src/game/playlistRuntime";
import { ZPlaylistEnvelopeV1 } from "../src/game/playlistSchema";
import type { InstalledRound } from "../src/services/db";

const root = join(process.cwd(), "website/src");
const read = (file: string) => readFileSync(join(root, file), "utf8");
const picture = /!\[[^\]]+\]\(images\/[^)]+\)/;

it("indexes each illustrated chapter and resolves local links", () => {
  const contents = read("SUMMARY.md");
  for (const file of readdirSync(root).filter((name) => name.endsWith(".md"))) {
    const page = read(file);
    if (file !== "SUMMARY.md") {
      expect(contents).toContain(`(${file})`);
      expect(page, file).toMatch(picture);
      // The landing page also has navigation-only headings.
      if (file !== "index.md") {
        for (const section of page.split(/^## /m).slice(1)) {
          expect(section, file + " · " + section.split("\n")[0]).toMatch(picture);
        }
      }
    }
    for (const [, target] of page.matchAll(/\]\(([^)#]+)\)/g)) {
      if (!target.includes("://"))
        expect(existsSync(join(root, target)), file + " " + target).toBe(true);
    }
    for (const [, json] of page.matchAll(/```json\n([\s\S]*?)\n```/g)) JSON.parse(json);
  }
});

const names = ["Dawn", "Lake", "Ridge", "Peak"];
const rounds = names.map((name, i) => ({
  id: name,
  name,
  type: "Normal",
  difficulty: i + 1,
  heroId: "local-hero",
  hero: { id: "local-hero", name: "Summit" },
  resources: [{ phash: null }],
  phash: null,
  author: null,
  installSourceKey: null,
})) as unknown as InstalledRound[];

it.each(["summit", "mix", "fork"])("loads %s against fictional local rounds", (name) => {
  const { config } = ZPlaylistEnvelopeV1.parse(JSON.parse(read("examples/" + name + ".fplay")));
  const { board, dice } = toGameConfigFromPlaylist(config, rounds, () => 0.9);
  expect(dice).toEqual({ min: 1, max: 1 });
  if (name === "fork") {
    expect(board.find((tile) => tile.kind === "round")?.fixedRoundId).toBe("Dawn");
    expect(config.boardConfig).toMatchObject({
      mode: "graph",
      edges: expect.arrayContaining([
        expect.objectContaining({ fromNodeId: "path", toNodeId: "round", gateCost: 50 }),
        expect.objectContaining({ fromNodeId: "path", toNodeId: "campfire" }),
      ]),
    });
    return;
  }
  expect(board[3].kind).toBe("safePoint");
  const order = board.filter((tile) => tile.kind === "round").map((tile) => tile.fixedRoundId);
  if (name === "summit") expect(order).toEqual(names);
  else {
    expect(order.slice(0, 2).sort()).toEqual(names.slice(0, 2));
    expect(order.slice(2).sort()).toEqual(names.slice(2).sort());
  }
});

it.each([10, 103])("resolves all %i numbered legacy clips in order", (count) => {
  const { config } = ZPlaylistEnvelopeV1.parse(JSON.parse(read(`examples/legacy-${count}.fplay`)));
  const plain = new Set([6, 17, 39, 42, 54, 57, 79]);
  const catalog = Array.from({ length: 103 }, (_, index) => {
    const n = index + 1;
    return { ...rounds[0], id: String(n), name: plain.has(n) ? String(n) : n + " [AV1]" };
  });
  const { board } = toGameConfigFromPlaylist(config, [...catalog].reverse());
  expect(board.slice(1, -1).map((tile) => tile.fixedRoundId)).toEqual(
    catalog.slice(0, count).map((round) => round.id)
  );
});

it("keeps the board tour and its fictional fork in sync with the guide", () => {
  const page = read("play.md");
  for (const [, asset] of page.matchAll(/(?:poster|src)="((?:images|videos)\/[^"]+)"/g)) {
    expect(existsSync(join(root, asset)), asset).toBe(true);
  }
  expect(page).toContain('src="videos/board-tour.mp4"');
  const { config } = ZPlaylistEnvelopeV1.parse(JSON.parse(read("examples/astral-ruins.fplay")));
  const graph = config.boardConfig;
  if (graph.mode !== "graph") throw new Error("The walkthrough needs a branching map");
  expect(graph.nodes).toHaveLength(45);
  const routes = graph.edges
    .filter((edge) => edge.fromNodeId === graph.startNodeId)
    .map((edge) => [graph.nodes.find((node) => node.id === edge.toNodeId)?.name, edge.gateCost]);
  expect(routes).toEqual(expect.arrayContaining([["Trial 2", 0], ["Rift 3", 30]]));
});
