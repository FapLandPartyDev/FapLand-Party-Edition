# Mix heroes, single rounds and stages

**Rounds › Sources** stores recipe. Saving in this mode replaces concrete queue. Duplicate first.

## Choose pool
- Search **Hero library**. Use prime tags. Standalone clips without hero grouping belong in concrete queue. Click or drag hero into **Run order**.
- **Choose specific rounds** restricts hero. Tick desired cuts. **Use all rounds** restores full eligible group.
- **Add individual rounds**. Click pin or drag clip into run order. Single-clip entry requests that clip on its turn. Stage limits and unused matches still apply.
- Drag entries or use up/down controls. Remove unwanted entries. Each entry needs one playable space and at least one match.

![Two heroes · alternating preferences — Harbor · D1 · Dawn, Hill · D2 · Lake, Harbor · D3 · Ridge, Hill · D4 · Peak](images/sources-1.svg)

Need exact position regardless of draw? Use [concrete queue](queue.md) with shuffle off or fixed [map tile](maps.md).

![Sources editor showing hero pool and stage controls.](images/sources.png)

## Shape stages
1. Set **Round Count** first. Choose stage count or **4-stage preset**. **Add stage** splits longest available stage. **Split** divides chosen one. Both halves inherit difficulty.
2. Set **Min** and **Max** from 1–5. Four-stage preset needs at least seven fields. Drag stages to move lengths and ranges together.
3. Toggle checkpoint between stages. With checkpoint, boundary number marks rest tile. Without it, number marks last playable tile of earlier stage.
4. Remove stage to merge space. Recheck boundaries after resize. Each stage needs at least one playable space.
5. Preview. Check eligible counts, repeated picks and stage transitions. Save only after every stage has matches.

![Seven spaces · checkpoints consume space — 1–2 · D1–2, 3 · Rest, 4–5 · D2–4, 6 · Rest, 7 · D4–5](images/sources-2.svg)

**Empty hero** — check resource, Normal type, difficulty 1–5, disabled cuts and random exclusion. **Empty stage** — widen band, restore cut or add hero. **Too many entries** — increase count or remove checkpoint. [How draws work](draws.md).

![Preview draw with resolved clips. Compare against stage limits.](images/draw.png)
