export type PrimeTag = { name: string; color: string };
export type TaggedRound = { tags?: string[]; hero?: { name?: string; tags?: string[] } | null };

export const defaults: PrimeTag[] = [
  { name: "faphero", color: "#67e8f9" },
  { name: "cockhero", color: "#f9a8d4" },
];

export function tagKey(value: string) {
  const name = value.trim().toLowerCase();
  const compact = name.replace(/[ _-]+/g, "");
  return compact === "cockhero" || compact === "faphero" ? compact : name;
}

// Keep inferred categories out of stored metadata. Either explicit default overrides the title.
const titleCategory = /(?:^|[^\p{L}\p{N}])(fap|cock)[\s_-]*hero(?=$|[^\p{L}])/iu;

export function primeTagMatch(round: TaggedRound, key: string): "assigned" | "title" | undefined {
  const hasTag = (tag: string) => tagKey(tag) === key;
  if (round.hero?.tags?.some(hasTag) || round.tags?.some(hasTag)) return "assigned";
  if (!round.hero?.name || (key !== "faphero" && key !== "cockhero")) return;
  const category = titleCategory.exec(round.hero.name)?.[1];
  if (!category || category.toLowerCase() + "hero" !== key) return;
  const hasDefault = (tag: string) => defaults.some((item) => item.name === tagKey(tag));
  if (!round.hero.tags?.some(hasDefault) && !round.tags?.some(hasDefault)) return "title";
}

export function matchesPrimeTag(round: TaggedRound, key: string) {
  return primeTagMatch(round, key) !== undefined;
}

export const storageKey = "fland.primeTags.v1";
export function readPrimeTags(): PrimeTag[] {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    const tags = new Map(defaults.map((tag) => [tag.name, tag]));
    if (Array.isArray(saved))
      for (const item of saved) {
        if (typeof item?.name !== "string" || !/^#[0-9a-f]{6}$/i.test(item.color)) continue;
        const name = tagKey(item.name);
        if (name) tags.set(name, { name, color: item.color });
      }
    return [...tags.values()];
  } catch {
    return defaults;
  }
}

export function primeTagLabel(name: string, sfw: boolean) {
  if (name === "faphero") return sfw ? "F Hero" : "Fap Hero";
  if (name === "cockhero") return sfw ? "C Hero" : "Cock Hero";
  return name;
}
