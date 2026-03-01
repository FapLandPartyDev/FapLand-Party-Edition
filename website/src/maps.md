# Build a branching map

Open **Map Editor** or **Open Advanced Map Editor** from Workshop. Duplicate a playlist before experimenting. Fapland opens your working copy in **Build**. The outline and live map share one draft.

## Build a route

Choose **＋** between any two steps, including inside a branch. Check the destination above the search box. You can also select a step or road on the map and choose **Add round**. At a fork, choose the destination first.

1. Type part of a name, author, hero, tag or type. Try `dawn rowan` to distinguish two fictional rounds named Dawn. Compare the preview image, author and difficulty. Initials appear when artwork is missing or hidden by safe mode.
2. Click a result or use **↑** and **↓** and press **Enter**. Fapland links the round immediately. The next gap is ready, so type another search or press **Enter** again to repeat that round. The original gate stays on the entry road.
3. Press **Esc** or choose **Done** to finish. **Undo** reverses one insertion. To replace a round, select its step and choose **Change round**. The rest of its video queue stays in place.

![Two Dawn results with different pictures and authors. Rowan’s round is selected on the shortcut.](images/build-outline.svg)

![Insert Lake before Dawn. The 50-coin gate moves to the road into Lake. The road from Lake to Dawn is free.](images/map-insert.svg)

Choose **Other steps** for tiles and choices. With no installed rounds, these tools open first. For a stretch of road, set **Path length** to 5 and choose **Path × 5**. Expand a grouped run to edit individual tiles. Drag a step or a choice by its handle to another **＋**, or use **Move** and choose a destination. **Remove step** reconnects the road when safe. Removing a choice asks for confirmation because it also removes its routes and merge.

**Auto-arrange** starts on for a new playlist. It moves tiles when you change the route. It switches off when you reposition tiles in Design or reopen a map, preserving your layout. Drag the preview background to pan, scroll to zoom and choose **Fit map** to see the route again. Use **Design** for loops, disconnected tiles or independent endings.

## Make a fork

1. Choose **＋** where the fork belongs, then **Other steps → Add choice**. Fapland adds a Choice tile, two paths and a Merge tile. These are playable steps. To nest another choice, repeat inside either route.
2. Select **Route A** and change **Step type** to **Campfire**. Keep the route cost at zero. Select **Route B**, change it to **Round**, click **Change round** and choose the fictional installed round Dawn. Enable **Force stop** if players must stop there.
3. Enter **Shortcut** above Dawn and set the adjacent cost to 50. Drag one route header by its handle onto the other to swap the two branches. Collapse the choice with its arrow.
4. To change the relative weight for automatic choices, open **Design** and select the road. Equal weights give available routes equal chances. The [Summit Fork example](examples/fork.fplay) uses an existing Path as the choice and End as the merge.

![Fork with free Campfire route above and paid Dawn route below](images/fork.svg)

5. In **Design → Settings**, set dice to 1–1. Open **Test** and select any blocking issue to edit it. Resolve missing rounds and check warnings. Use **Test Map** to try the draft, or select an intermediate tile and test from there. During Dawn, click [Skip round](play.md#take-turn) or press **K** to return to the board. Try starting balances above and below 50. **Save** the playable version.
6. For linear export, duplicate before **Convert to Linear** in **Design**. Check the resulting order. A linear board has no branch choice, so keep the original map if both routes matter.

**Why did the fork disappear?** At a balance of 49, only the free road is available. At 50, you can choose either road. If the choice still never appears, check the direction of both roads and test from just before the fork. [See how the gate affects your balance](draws.md#routes-and-landings).

**What does a successful test prove?** Look for a **Test mode** notice about skipped unreachable nodes or temporary exits. These changes let you try part of an unfinished map. Return to Design and connect the missing roads before testing the full route from Start.

## Edit canvas
Open **Design**. In **Rounds**, search by title or author and page through the previews. Drag a result to the exact spot you want on the canvas. Press **P** to place, **V** to move or **C** to connect a source to a target. Show grid. Enable snap. Hold Space to pan. Reset view with 0. Select several items for movement or deletion. Add **Text** labels. Adjust position, color and size. Try layered layouts, Snake or Grid tidy. Undo unwanted changes. **Reset Graph** changes content. **Reset View** changes camera.

![Select Path first, then Dawn. Arrow points toward Dawn. Press V to move tiles.](images/canvas.svg)

## Configure tiles
Select a step in **Build** for inline controls. Choose **Details** for all tile settings in **Design**.

| Tile | Set |
|---|---|
| Start / End | One entry. At least one terminal exit. No outbound paths from End. |
| Path / Event | Transitional step or trigger for [automation](automation.md). |
| Round | Installed clip or reference. Optional video queue of up to 20 clips for intro, main and outro. Move or remove clips. Force stop, skippable and auto-advance control pacing. |
| Random Round | Installed library filtered by tags, authors and labels, or named weighted pool. Check at least one candidate. |
| Safe Point | Checkpoint, additional rest in seconds. Enable saves before offering Cum Point. |
| Campfire | Extra pause in milliseconds. No checkpoint. |
| Perk | Random or guaranteed effect. Gift to inventory or apply directly. |
| Catapult | Forward step count. Landing-only switch prevents boost while passing. |

![One Round tile holds an intro, Dawn and an outro. All three play in order on the same tile.](images/map-queue.svg)

![Both stops add five seconds. Only the Safe Point saves a checkpoint.](images/stops.svg)

## Style map
The editor saves the layout, node colors, roads and background with the playlist. To see the same map with different platforms, open **Options** during play and switch [board style or camera](play.md#board-style-and-camera). Existing maps work without conversion. **Reset View** affects the editor camera only.

Select node for name, kind, color and size. For round transitions set countdown, overline and palette. Customize roads, rails, center, glow, gates and markers. Fixed rounds show the [installed round name](play.md#read-round-names-and-follow-the-lights) during play. The node name remains available on hover. The gate color also sets the lights on [animated toll gates](play.md#try-it-at-a-fork). Save custom palette or reset.

In **Map Appearance**, choose image or video. Set fit, position, opacity, dim, blur, scale and offsets. Fixed stays still. Parallax moves with camera. Reset position if obscured. In **Playlist Music**, add local tracks or supported URLs. Reorder, loop or clear. Review asset rights before export.

![Contain shows full picture with bars. Cover fills frame and crops sides.](images/appearance.svg)

[Summit Fork example file](examples/fork.fplay) includes both routes. Resolve Dawn before testing.
