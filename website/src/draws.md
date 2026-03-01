# Why two runs differ

## Concrete order
Round Count measures numbered fields. Safe points occupy fields. Start and End sit outside count. Four clips plus checkpoint need five fields. Queue order assigns clips to playable fields. Dice determine landings. Enable one-step rolls and avoid dice modifiers to visit every field.

![Checkpoint 3 takes a board space. Queue entry 3 plays on space 4.](images/draws-1.svg)

Extra unfilled fields can reuse random queued clips. Empty queue can leave path tiles. Rebuild shuffle runs during editing. New-run shuffle rearranges groups bounded by checkpoints and section edges. Fixed board references and source preferences serve different purposes.

## Sources
Each playable field draws within its stage. Order rotates preferred sources across playable fields. Empty preferred selection falls back to unused eligible clips in same stage. Picking removes clip from overlapping pools. Exhausted pool refills when needed. Small pools repeat.

![After Dawn and Lake play, the pool refills. Dawn can play again.](images/draws-2.svg)

Hero membership can change with library. Specific selections narrow it. No eligible clip in entire stage blocks draw. Preview samples once. Starting draws again. Resuming uses saved state.
