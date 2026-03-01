# Why two runs differ

## Concrete order
Round Count measures numbered fields. Safe points occupy fields. Start and End sit outside count. Four clips plus checkpoint need five fields. Queue order assigns clips to playable fields. Dice determine landings. Enable one-step rolls and avoid dice modifiers to visit every field.

![Board versus queue · checkpoint at 3 — Field 1 · Queue 1, Field 2 · Queue 2, Field 3 · No clip, Field 4 · Queue 3, Field 5 · Queue 4](images/draws-1.svg)

Extra unfilled fields can reuse random queued clips. Empty queue can leave path tiles. Rebuild shuffle runs during editing. New-run shuffle rearranges groups bounded by checkpoints and section edges. Fixed board references and source preferences serve different purposes.

## Sources
Each playable field draws within its stage. Order rotates preferred sources across playable fields. Empty preferred selection falls back to unused eligible clips in same stage. Picking removes clip from overlapping pools. Exhausted pool refills when needed. Small pools repeat.

![Three draws · two eligible clips — 1 · Dawn, 2 · Lake, 3 · Pool refills · Dawn](images/draws-2.svg)

Hero membership can change with library. Specific selections narrow it. No eligible clip in entire stage blocks draw. Preview samples once. Starting draws again. Resuming uses saved state.
