# Tune session, events and finale

## Pick run type
For six clips and two rests, set **Round Count** to 8. Use safe points `3, 6`. Check preview shows six round tiles.

In **Session**, set 1–500 spaces. Safe points use comma-separated positions, counted from 1. Preset gives 25, 50, 75. Check list after resizing. Set required solo level. Multiplayer ignores level gate.

**No Saves** disables resume. **Only Checkpoint** saves at checkpoints. **Everywhere** permits saves outside checkpoints. Both save-enabled modes mark runs assisted.

**New › Endless** generates more board as you play. Roll fixed at 1. Dice perks excluded. Toggle anti-perks as needed. For branches use [Map Editor](maps.md).

![Smaller test run. Five spaces, one rest at 3 and four clips.](images/session.png)

## Set pacing
In **Timing & Probabilities**, set roll limits, dice animation, starting money and delay. Starting money applies to fresh runs. Animation switch changes presentation. Larger rolls can bypass clips.

![Timing controls for dice, economy and event chances](images/timing.png)

- **Perk Trigger Chance** rolls after completed round. Anti-perk rolls independently. Both can fire.
- **Intermediary** controls interruptions. Set minimum and maximum interjections per trigger. Use 1 and 1 for single clip.
- For each rising chance, set initial value, increase per round and maximum. Enable reset after trigger to restart climb.
- Start at 10%. Add 5 percentage points per miss. Cap at 20%. Reset after a hit.

![Two misses raise the chance from 10% to 20%. A hit resets it to 10%.](images/rules-1.svg)

## Pick rewards
In **Perks & Anti-Perks**, activate or deactivate pools, then toggle individual effects. Check [costs and effects](perks.md). **Pause overflow** replaces direct skip rewards. Set both caps. Extra pauses become skips one for one. Excess beyond both caps disappears.

![At the two-pause cap, one extra pause becomes a skip.](images/rules-2.svg)

## Pick ending
- **Cum Rounds › Include selected** limits finale to choices. Empty selection allows all eligible rounds.
- **Exclude selected** blocks chosen entries. New eligible installs join automatically. Zero eligible ends run without final round.
- When final picker appears, choose one of up to three offers before timeout. Hover to preview. Click or press 1, 2 or 3. After 10 seconds game chooses automatically.
- Disable interjections during cum rounds to cover finale and Cum Points. Allow final pauses for unlimited free pauses at End. This forfeits Cum Round Bonus Score there. Cum Points unaffected.

![Selecting Peak can limit the finale to Peak or exclude it, depending on the filter.](images/pool.svg)
