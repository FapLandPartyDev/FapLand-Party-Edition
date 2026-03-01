# Build a fixed queue

**Playlist › Change Playlist** selects target. **Duplicate** before experiments. **Rename** changes title. **Delete** permanently removes playlist. Export first.

## Find a playlist and make a copy

Open the playlist picker in **Playlist Workshop** or **Map Editor**. Search by name or description and filter by **Linear**, **Graph** or **Endless**. Sort by **Recently updated**, name or **Board type**. The active playlist stays first if it matches. Use **Clear filters** if a playlist disappears.

The count measures round tiles. A linear board with five spaces and one safe point shows four rounds. A graph counts fixed and random round tiles across all branches. Endless shows rounds per batch.

![Summit has five spaces but only four round tiles. Copy Summit before making Summit Mix.](images/queue-picker.svg)

Choose **More actions › Copy** on the card. Open the copy and check its name before editing. For a linear playlist, use **Rename** in the Workshop picker. For branching routes, choose **Edit map** in the [Map Editor](maps.md).

## Collect clips
- **Rounds › Concrete rounds › Library**. Search title, hero or author. Switch between individual clips and hero groups. Expand group to check cuts. Add whole hero for bulk selection.
- Filter by difficulty, type, author, tags, library labels, hero membership, installation, script presence and random eligibility. Narrow by date added, BPM or minutes. Include unknown values explicitly when needed.
- Pick prime tag to narrow heroes. Remove filter chip to undo one condition. Clear search separately.
- Sort by name, newest, oldest, length, BPM or difficulty. **Add Visible** adds filtered results. Verify count before clicking.

![Empty Available Rounds after all four clips moved into Queue](images/full.png)

To find easy local clips with scripts, choose **Local**, **Normal**, **Script installed** and **D1–2**. Select tags Dawn and Lake. Either tag matches. Other filters must also pass. Hero tags count too. Interjection and Cum start hidden. Reveal them under Types.

## Keep order
Drag a row in **Queue** to change its position. Adding rounds can grow the session. Removing a row can leave an extra space. Check **Round Count** again after removing clips. For example, three clips plus one checkpoint need four spaces. Leaving five can make a clip repeat.

![Handpicked queue. Read from top down before sorting.](images/queue.png)

| Want | Action |
|---|---|
| Handpicked sequence | Drag rows. Disable new-run shuffle. |
| Easy first | Sort by Difficulty. Unknown ratings come first. |
| Mixed order now | Random. Confirm reorder. |
| Gradual climb | Progressive. Review outliers. |
| Fresh order every run | Enable shuffle within bands on each new run. |
| Fresh membership every run | Use [Sources](sources.md). |

## Rebuild by difficulty
Use a rebuild to pick a set now and review it before saving. Use **Sources** if you want Fapland to pick a new set when a run starts. Rebuilding replaces the current queue, so [copy the playlist](#find-a-playlist-and-make-a-copy) first if you want to keep a handpicked order.

1. Open **Difficulty Sections**. Create suggested sections for four ranges, or **Add Section**. Suggested ranges replace previous sections.
2. For four clips without checkpoints, set Start 1, End 2, Min D 1, Max D 2. Add 3–4 with D3–4.
3. Choose whether to use current filters. Without them, rebuild can pull other normal rounds from library.
4. Enable rebuild shuffle for variation. **Rebuild Queue From Sections** replaces queue. Inspect actual ratings. Save.

![Dawn and Lake fill the easy section. Ridge and Peak fill the harder one.](images/queue-1.svg)

Short on matches? Rebuild prefers unused clips, then closest difficulty. May repeat after exhaustion. For strict bounds use [stages](sources.md).
