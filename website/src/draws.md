# Why two runs differ

Three things determine what you see. The playlist fills the board, the dice decide where you land, and events can interrupt a clip. Check them in that order if a run surprises you.

## Concrete order

On a linear board, **Round Count** counts numbered spaces. Start and End sit outside that count. A safe point takes one space without using a video.

The [Summit example](examples/summit.fplay) has four queue entries and five spaces. After Lake, Fapland places the checkpoint at space 3. Ridge is still the third clip, so it plays on space 4.

![Checkpoint 3 takes a board space. Queue entry 3 plays on space 4.](images/draws-1.svg)

Try changing just one setting on a copy.

| Change | What to expect |
|---|---|
| Raise Round Count to 6 | The board needs a fifth clip. After using the four queued clips, Fapland picks one of them again. |
| Remove the checkpoint and keep five spaces | There are now five video spaces. Reduce the count to four if you want each clip once. |
| Enable shuffle within bands for each new run | Dawn and Lake can swap. Ridge and Peak can swap. The checkpoint keeps the two pairs apart. Difficulty section boundaries also split shuffle groups. |
| Allow rolls of 2 | From Start, a roll of 2 lands on Lake. Dawn is still on the board, but the player passed it. |

**Rebuild Queue From Sections** changes the queue in the editor. Shuffling on a new run changes how Fapland places those clips for that run. To test the exact saved order, turn off both shuffle options, set both dice limits to 1 and disable effects that change rolls.

## Sources

Choose **Sources** when you want Fapland to pick clips from a group. A *pool* is the set of eligible clips for a space. A *stage* is a stretch of the board with a difficulty range.

In [Summit Mix](examples/mix.fplay), Dawn and Lake qualify for spaces 1 and 2. Ridge and Peak qualify for 4 and 5. Space 3 is a checkpoint. Preview the draw twice. Check which pair appears on each side of the checkpoint. A repeated order can still be valid.

![After Dawn and Lake play, the pool refills. Dawn can play again.](images/draws-2.svg)

**Why did a round repeat?** Give a stage three spaces but only two eligible clips. Once Fapland has picked both, it must reuse one. Adding another eligible clip helps. Adding another copy of the same source leaves the number of distinct clips unchanged.

**Why did another hero appear?** Run order rotates through preferred sources on playable spaces. If the preferred hero has no unused match, Fapland looks for another unused clip in the same stage. It never needs a clip for the checkpoint. If the entire stage has no matches, [adjust the stage or sources](sources.md#shape-stages).

**Why did a new run differ from the preview?** A preview shows one possible draw. Starting a new run draws again. Fapland can remember unused matches across runs and tries to avoid immediate repeats when there is a choice. **Resume** uses the board saved with that run.

## Routes and landings

On a branching board, count the steps on your route. A tile on the other branch still counts in the map summary, even though you won't visit it on this trip.

![At the fork, Campfire is free. The shortcut to Dawn costs 50. Both roads lead to End.](images/fork.svg)

Try [Summit Fork](examples/fork.fplay) with one-step rolls. At the fork, compare the player's current balance with the gate price.

- With 40, only Campfire is affordable. Fapland takes the free road automatically.
- With 50, both roads are available. Taking the shortcut spends all 50. Campfire leaves the balance unchanged.
- With 80, taking the shortcut leaves 30 before any round rewards. If the choice times out, the road weights guide the automatic pick among affordable routes.

**Force stop** on Dawn makes the player stop and play it even with steps left. A safe point also stops movement and grants another roll. A campfire adds rest without creating a checkpoint. [Build and test a fork](maps.md#make-a-fork).
