# Mix heroes, single rounds and stages

**Rounds › Sources** saves instructions for choosing clips at the start of a run. Use it when the difficulty curve matters more than the exact order. Saving replaces the concrete queue, so [make a copy first](queue.md#find-a-playlist-and-make-a-copy).

## Choose pool
- Search **Hero library**. Use prime tags. Standalone clips without hero grouping belong in concrete queue. Click or drag hero into **Run order**.
- **Choose specific rounds** restricts hero. Tick desired cuts. **Use all rounds** restores full eligible group.
- **Add individual rounds**. Click pin or drag clip into run order. Single-clip entry requests that clip on its turn. Stage limits and unused matches still apply.
- Drag entries or use up/down controls. Remove unwanted entries. Each entry needs one playable space and at least one match.

![The draw alternates between Harbor and Hill as difficulty rises.](images/sources-1.svg)

Suppose Harbor has only D1 clips and Hill has D1 and D3 clips. When it’s Harbor’s turn during a D3 stage, only Hill can supply a match. Pinning a D1 clip cannot make it eligible for D3.

Need an exact position regardless of the draw? Use [concrete queue](queue.md) with shuffle off or fixed [map tile](maps.md).

![Sources editor showing hero pool and stage controls.](images/sources.png)

## Shape stages
1. Set **Round Count** first. Choose stage count or **4-stage preset**. **Add stage** splits longest available stage. **Split** divides chosen one. Both halves inherit difficulty.
2. Set **Min** and **Max** from 1–5. Four-stage preset needs at least seven fields. Drag stages to move lengths and ranges together.
3. Toggle checkpoint between stages. With checkpoint, boundary number marks rest tile. Without it, number marks last playable tile of earlier stage.
4. Remove stage to merge space. Recheck boundaries after resize. Each stage needs at least one playable space.
5. Preview. Check eligible counts, repeated picks and stage transitions. Save only after every stage has matches.

**Read a boundary at 3.** With the checkpoint on, stage 1 plays spaces 1 and 2, then the player rests at 3. With it off, stage 1 also plays a clip at 3. Either way, stage 2 starts at 4. Check the preview after toggling the checkpoint because you may need another clip.

![Checkpoints at 3 and 6 leave five playable rounds on a seven-space board.](images/sources-2.svg)

If a hero has no clips, check its media, Normal type, difficulty 1–5, disabled cuts and random exclusion. If a stage is empty, widen the band, restore a cut or add a hero. If the queue is too long, increase the count or remove a checkpoint. [How draws work](draws.md).

![Preview draw with resolved clips. Compare against stage limits.](images/draw.png)
