# Cut one round and keep the overlap

In this fictional project, **Alpine Echo**, Ridge runs from 10 to 27 seconds and Lake runs from 18 to 32 seconds. Both rounds use the same nine seconds of footage. We want to skip a pause in Lake while keeping Ridge intact.

## Create and select the rounds

Open a video in the converter and name the hero in **Hero**. With **Overlap** on, seek to 10 seconds, press **I**, seek to 27 seconds, press **O**, then press **Enter**. Name the round Ridge in **Round**. Creating a round clears the marks. Repeat with 18 and 32 seconds for Lake.

For a keyboard cut, press **G**, type **20** and press **Enter**. Use **Shift+P** to cycle between Ridge and Lake at the same time. **Up** and **Down** step through the read-only script points. Press **Page Down** after cutting to open the first join in Trim. Use **Shift+Space** to loop it and **Shift+Delete** to restore the range.

Select Lake in the list or on its timeline lane. Check that the **Round** panel says Lake before cutting. If several rounds cover your marks, the selection determines which one changes.

While paused, press **N** or **Shift + N** to select the next or previous round. Fapland brings an off-screen selection into view without moving the playhead. Nearby selections scroll into view, while distant selections appear immediately. Click the timeline during a scroll to stop it and seek to the point you clicked. To start watching from a round’s first frame, click its thumbnail instead.

![Ridge spans 10–27 seconds. Lake spans 18–32. Both cover 18–27.](images/overlap.svg)

## Choose the lane with the mouse

Right-click the graph at 21 seconds. The menu lists both rounds covering that instant. Choose **Select · 3 Lake** to target Lake. You can also use this menu to set either mark or seek to the nearest script point.

![Timeline menu at 21 seconds offering Ridge and Lake in the Alpine Echo example](images/alpine-timeline-menu.png)

## Stop at the end of Lake

Select **Lake** and switch on **Pause at end** beside **Skip cuts**. It starts off for each source. The amber range shows Lake from 18 to 32 seconds. If the playhead is outside Lake, it moves to the start. Your In and Out marks stay in place.

![Lake highlighted from 18 to 32 seconds with Pause at end on and the playhead stopped at 32 seconds](images/alpine-focus.svg)

Play from 31 seconds. Fapland stops at 32 seconds. Press **J** and **L** to inspect frames on either side. Press **Space** at the end to replay Lake. Select another round to follow it instead. Focus needs one selected round and pauses during a join preview. Turn off **Pause at end** for continuous playback.

Click **Fullscreen** above the video or press **F** to enlarge the viewer. If fullscreen is unavailable, the viewer fills the app window. Use **Esc**, **F** or **Exit fullscreen** to return.

## Skip the pause

Mark **00:20.500** with **I** and **00:23.000** with **O**. Press **C** or choose **Cut out**. A brief outline shows which lane changed. The red gap stays on Lake alone. Lake now keeps 11.5 seconds. Ridge still keeps 17 seconds.

To reuse those 2.5 seconds as an invasion, use **Shift+C** in place of **C**. If you already made the cut, undo it first and check your marks. The new **Interjection** runs from 00:20.500 to 00:23.000 on the lane below Lake. Ridge stays intact.

![Lake has a 2.5-second gap below the uninterrupted Ridge lane.](images/alpine-cut.png)

New rounds briefly light up. **K** highlights the split point, and **M** fades out the boundary when you merge with the next round. Undo and redo highlight the affected rounds. When a round disappears, look for its former position in the overview.

With reduced motion enabled in your system settings, selections come into view immediately and the editor skips the animated highlights and panel transitions. The red gap and selected lane stay visible.

Keep both marks inside the round for an internal cut. A range that reaches an edge trims that edge. Covering the entire selected round removes it. Use **Ctrl/Cmd + Z** to undo.

## Check the join

Open **Trim** to inspect the newest cut, or pick a specific cut under **Round → Cut outs**. Compare the last kept frame with the first frame after the gap. Try **+1f** beside In, then **Loop join** to hear and see the transition. If you step through individual frames, choose **Compare** to return to the two views.

![The two kept frames and separate one-frame controls for In and Out.](images/alpine-trim.png)

**Restore range** puts the skipped footage back. **Done** returns to Cut. Trim changes take effect immediately.

## Check script timing and resume

**Script** expands the read-only funscript graph. Zoom in to inspect points near the join. Enable **Snap** to align with nearby points, or hold **Alt** to bypass snapping temporarily.

![The read-only action points around Lake’s shaded cut.](images/alpine-script.png)

Click ahead on the filmstrip to keep playing from that point. Drag to pause and scrub. Zooming samples new frames across the visible range.

During zoomed playback, the timeline follows the red playhead as it approaches the right side. The overview shows which part of the source is visible. Hover over the detail timeline to read the time under the pointer as the view moves. With reduced motion enabled, the view advances in steps.

![Zoomed playback of Alpine Echo with the red playhead near the right side of the detail timeline](images/alpine-follow.png)

Wait for **Draft saved** before leaving. Reopen the same source to resume. If a draft write fails, use **Export backup** and **Retry**. To add the finished rounds to your library, use **Save rounds** and review any replacement prompt. A brief checkmark on the Save button confirms publication. The status bar reports how many rounds were created or updated. Editing the rounds clears that confirmation. Save again to publish the changes.
