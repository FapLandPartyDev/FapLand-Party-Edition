# Build and play a five-space playlist

Goal — play Dawn, Lake, rest, Ridge, Peak. Need [four installed rounds](setup.md).

## Create Summit
1. Open **Creation & Workshop › Playlist Workshop**. Choose **New** or **Create Playlist**.
2. Name it **Summit**. Select **Concrete rounds**, then **Fully Random**. Leave **Endless** off. Create.
3. Open **Rounds › Queue**. Preset can fill queue. Clear it before adding your four clips. Clearing queue leaves library intact.

![Summit selected in Playlist Workshop with playlist actions](images/manage.png)

## Put clips in order
1. Open **Rounds › Library**. Search Dawn. Add it. Repeat for Lake, Ridge, Peak.
2. Select **Queue**. Drag rows into order. Leave both shuffle switches off.
3. Check **Selected** shows 4. **Library** can show 0 when all clips already queued.

![Concrete rounds with selected queue and ordering tools](images/queue.png)

## Add one rest
1. Open **Session**. Set **Round Count** to 5. Enable **Safe Points**. Replace index list with `3`.
2. Set **Required Player Level** to 1. Pick **Only Checkpoint** for practice. Scores show assisted.
3. Open **Timing & Probabilities**. Set minimum and maximum roll to 1. Set start delay to 0. For quiet test, set perk chance, intermediary and anti-perk initial and increase values to 0.

![Session panel with five spaces and safe point at three](images/session.png)

![Set minimum and maximum roll to one so every space gets a turn.](images/timing.png)

## Test
1. Choose **Test**. This saves edits. Press **Space** for main action. Check each landing.
2. Expect checkpoint at 3. No clip there. At End, eligible final rounds may still appear. [Control finale](rules.md).
3. Return to **Single Player**. Pick Summit. Check map preview, four round tiles and one safe point. Start run.

![Summit · expected board with rolls of one — D1 · 1 · Dawn, D2 · 2 · Lake, Rest · 3 · Safe Point, D3 · 4 · Ridge, D4 · 5 · Peak](images/first-1.svg)

Wrong order? Check shuffle, dice and queue. Extra clips? Check Round Count and [draw rules](draws.md). Next — [make replayable copy](remix.md) or [export](share.md).

Compare with [Summit example file](examples/summit.fplay). Import only if you need another copy.
