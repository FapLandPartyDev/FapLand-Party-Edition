  # Cut video into playable rounds

Open **Round Converter**. **From Round** splits standalone entry. **From Hero** edits cuts. **From File** loads local video. **From URL** needs supported site and available cache.

Press **?** to search the [keyboard shortcuts](keys.md#converter). **F6** moves between editor regions. **F2** edits the selected round name and **Shift+F2** edits the hero name.

## Find rounds and continue through the library

In **Sources → From Round**, use **Ctrl/Cmd + F** to focus search. Try words from the title, author, description or filename in any order. For example, **blue lake** can find a round named **Laké 2** with a video named **Blue Water.mp4**. Press **Enter** to open the first match. In **From Hero**, a round name can find the hero it belongs to.

Inside Cut, click **Find rounds** or press **Ctrl/Cmd + F**. Choose **Unconverted** for standalone rounds, **Heroes** for existing groups or **This edit** for the rounds on your timeline. **Ctrl/Cmd + Shift + F** opens **This edit** directly. Use the arrow keys to select a result, **Enter** to open it and **Esc** to close the finder.

![The Alpine Echo editor showing Lake 1, Lake 2 and Lake 10 in natural order, with script status and duration](images/alpine-source-finder.png)

The **Unconverted** list shares its search, sort order, script filter and minimum length with **From Round**. **Missing script** narrows the list to sources without an attached funscript. In the example above, that leaves **Lake 1** and **Lake 10**. A minimum length keeps videos with unknown durations.

Click the arrows beside **Find rounds** to move through the filtered list. **Alt + Left** or **Alt + Right** also focuses Target Count for detection. Navigation wraps at either end. After a saved replacement leaves the list, the next arrow continues from its old position. The **×** beside the count clears filters. Switching sources keeps your local draft. Save rounds when you want to publish them to the library.

## Manual cut
1. Set hero details under **Hero**. Check **Source**. Attach local script or search EroScripts if needed.
2. In **Cut**, play with Space. Mark 0:00 with I and 1:00 with O. Press Enter. Select new segment. Name it Dawn.
3. Mark 0:20 and 0:25 inside Dawn. Press C. This excludes five seconds. In **Trim**, select join, loop preview, adjust boundaries by frame. Restore range to undo exclusion.
4. In **Round**, edit times, type, BPM and difficulty. Auto restores estimate. **Script** view helps compare motion against cuts. Allow overlapping rounds only when intentional.
5. Repeat for Lake, Ridge and Peak. Set all four to Normal. Check order. Save with Ctrl+S. Confirm in Installed Rounds.

![One minute segment with five seconds removed and 55 seconds retained](images/cut.svg)

## Edit several rounds and adjust the script

Click **Dawn**, then **Ctrl/Cmd-click** **Lake** in the list or on a timeline lane. Repeat the modified click to remove a round from the selection. A plain click selects one round.

In **Round**, choose **Merge selected** or press **M**. The earliest round keeps its details. The merge includes footage between the rounds and keeps all cut outs. Unselected rounds stay separate. Enable **Overlap** if the result covers another round. You can also set the type or delete the selection. **Ctrl/Cmd+Z** undoes a bulk edit in one step.

![Dawn and Lake selected for a merge. Source shows a 120 ms offset and Invert script enabled.](images/alpine-bulk.svg)

![Merging Dawn and Lake keeps Dawn’s cut from 8 to 10 seconds and includes the footage between the two rounds.](images/cut-merge.svg)

In **Source**, enter a **Script offset** from -2000 to 2000 ms. A value of 120 plays the script 120 ms earlier. Negative values play it later. Clear the field to use global timing during playback. **Invert script** swaps high and low positions. Check the graph before you save. These settings apply to all saved rounds from this edit. The original file stays intact.

For a local video with a visible beat indicator, click **Detect offset**. Place the box where the beat flashes and choose **Analyze timing**. The scan checks up to ±200 ms. Preview the match and choose **Use offset** to replace the current value. If timing drifts, one offset cannot correct the whole video.

![The top script is 80 ms late throughout. The bottom script drifts from 20 to 190 ms late, so one offset cannot align it.](images/script-drift.svg)

## Edit with the mouse

Hover over the overview to check a source time. On the detailed timeline, the blue line follows the mouse and the red line stays at the playhead. The readout shows the round under the mouse, the time from its start and its full duration. Over a red gap it shows the excluded duration.

In this fictional **Alpine Echo** example, **Snap** has found point 84 at 00:21.905. **Pos 75** is the script position on a 0–100 scale. **+247/s** means the position is rising by 247 units per second at that point. The script stays read-only.

![Lake selected with the blue line on script point 84 and gold In and Out handles](images/alpine-pointer.png)

- Click a lane to select that round and open its inspector. Click the filmstrip or graph to seek without pausing. Drag to pause and scrub. Drag the overview to navigate the whole video.
- Roll the wheel over the graph to zoom silently around the pointer. The filmstrip samples the visible time range. Middle-drag or use Shift + wheel to pan. Scroll over stacked lanes to reveal more rounds.
- Drag along the time ruler in either direction to mark a range. Move the gold **IN** and **OUT** flags to adjust it. Choose **Round** to create a round or **Cut out** to exclude that range from the selected round.
- Click a red gap to open that exact cut in **Trim**. Use **Loop join** to check it, then **Done** to return. Drag a round’s edge to change its boundary. Zoom in if the round is too narrow to show handles.

Select one round and turn on **Pause at end** beside **Skip cuts** to [check its last frames](cut-workflow.md#stop-at-the-end-of-lake). The toggle starts off. Press **F** for a larger viewer and **Esc** to return.

## Turn a cut into an invasion

Select the source round and mark the footage you want to reuse. Press **Shift+C** or choose **Invasion** beside **Cut out**. Fapland excludes the marked time from the source round and selects a separate **Interjection** on the lane immediately below it. The original video and script stay intact. **C** makes a cut alone.

Keep **Overlap** enabled for an internal range. An edge range trims the source round. Leave some footage in the source and avoid existing exclusions. **Ctrl/Cmd+Z** reverses both edits together.

![A teal Interjection below Lake matching its red exclusion from 20.5 to 23 seconds](images/alpine-invasion.png)

## Detect from script
Attach a matching funscript. Open **Detect**. **Auto Split** finds pauses and applies the cuts in one step. Use **Ctrl/Cmd+Z** to undo. For manual detection, adjust the settings below. Choose pause gap and minimum duration. Adjust automatic trimming and allowance. **Trim Existing** applies action bounds to existing segments. **A** detects. For known count use Alt+T, enter 4, then **T**. Inspect suggested starts and ends. **Shift+A** applies suggestions. Verify short gaps before saving.

![Four 90-second cuts fill six minutes of video.](images/converter-1.svg)

In the fictional **Alpine Echo** example below, Fapland proposes four rounds for a one-minute source. The teal strip above the six existing rounds shows the proposed ranges. Click a time range in **Detect** to preview its start. The six existing rounds stay in place until you apply the suggestions with **Shift + A**.

![Four proposed ranges in the Detect panel and teal overview strip above the six existing rounds](images/alpine-detect.png)

**K** splits at playhead. **M** merges the selection or joins one round to the next. Use undo/redo for recent edits. **History** restores draft version while retaining current edit in history. **Export backup** saves draft separately. Save converted rounds before [building playlist](first.md). [All keys](keys.md).

## Trim many heroes
In **Mass Trim Heroes**, search, select visible heroes and set allowance in ms. **Trim Selected Heroes** moves section boundaries toward first and last moving script actions. Skips missing scripts or unusable ranges. Section IDs and hero assignments stay intact. Back up first.

![Summit selected. Four sections affected. Alpine Echo stays unchanged.](images/trim.png)

For overlapping clips, frame comparison, Snap and draft recovery see [Cut one round and keep the overlap](cut-workflow.md).
