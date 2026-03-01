# Play, pause and resume

## Start
In **Single Player**, pick playlist. Check estimated time, map, required level, round tile count, safe points and cache status. Locked? Earn levels. Missing? [Resolve](repair.md). **Resume** continues from your last save. **Start Fresh replaces the saved run for that playlist.**

To stop between clips with **Everywhere** enabled, press **Esc** on the board, choose **Save Game** and wait for confirmation. With **Only Checkpoint**, wait for the safe point to save automatically. [See exactly where you’ll resume](saves.md#saving-a-playlist-and-saving-a-run).

![Single Player showing a linear playlist and built-in Endless Run.](images/start.png)

Use **Edit playlist** to open the selected board in the appropriate editor. The built-in Endless Run appears in Single Player and is hidden from the Workshop list. To customize your own, [create an Endless playlist](rules.md#pick-run-type).

## Recover an interrupted round

If Fapland crashes during a single-player video, reopen it and choose **Recover round** on the main menu within **two hours**. Check the time shown before you confirm. Fapland restores your board, the current clip and its last recorded position. During playback, Fapland records the position every five seconds. You may replay a few seconds. While paused or stalled, Fapland refreshes the recovery time once a minute.

![At 14:15, Dawn last recorded 0:42 in Silver Horizon. Choose Recover round before 16:15.](images/recover-round.svg)

**Discard recovery** removes this offer. Your regular save stays intact. Recovery works even with **No Saves**. Leaving the round or closing Fapland normally clears it. Multiplayer and editor tests are excluded.

If Fapland cannot start, see [Recovery Mode](recovery.md).

## Take turn
- Space rolls or activates main action. At fork hover route to preview. Check gate price. For timeout, weight favors some affordable routes over others. Choose before auto-pick.
- Press **Esc** for [board styles, camera and zoom](#board-style-and-camera).
- Choose offered perk with 1–3. **Perk Inventory** stores items. Apply or discard. **Apply directly** skips storage for perks. Opponent effects need target in multiplayer.
- Missed a hit? Open **Options → [Recent anti-perks](perks.md#when-the-computer-hits-you)** to check the last five.
- During playback wake toolbar first. Use pause charge for timed break. Skip ends eligible normal round. Check counts after [overflow](rules.md). Device stop controls hardware separately.
- In **Save and Test** or **Test Map**, click **Skip round** at the bottom or press **K**. This closes the whole round, including any remaining clips, without spending a skip or asking for an outcome. The button stays visible when the toolbar fades.
- Interjection interrupts main video. Wait through loading and return pause. For timing drift open [beat sync](sync.md).

![Dawn pauses at 0:35 for an interjection and resumes afterward.](images/play-1.svg)

## Change a round during playback

Move the pointer to show the toolbar. Open **More** to switch the progress bar between **Bar Auto** and **Bar Pinned**. **Haptics Status** controls the disconnected indicator. It does not connect or stop a device.

During the main clip, open **Options** and find **Difficulty**. Check the round name, choose 1 to 5 and wait for **Saving…** to clear. This updates the installed round. Future [difficulty filters](queue.md#rebuild-by-difficulty) can now include or exclude it. The rating control disappears during an intermediary.

![Change Lake from difficulty 2 to 3. It leaves the D1–2 filter and appears under D3–4.](images/play-rating.svg)

For a scripted main clip, check **Options** for **Invert Funscript** or **Uninvert Funscript**. **Convert to Hard Mode** can affect other cuts in the same hero. Check the scope and the difficulty recalculation option before confirming. **Restore Script** brings back the previous script when available. For timing problems, [save a round offset](sync.md#save-an-offset-during-play).

## Board style and camera

On the board, press **Esc** or select **Options**. Pick a **Board style**, then a **Camera**. Close Options with **Esc** to see your choice. You can switch mid-game without restarting. Fapland saves these preferences on this device. Other players can choose their own views. The game keeps running while Options is open, so finish any timed choice first.

<video controls playsinline preload="none" poster="images/board-astral.jpg" style="width:100%;border-radius:12px" aria-label="Fapland board styles and camera modes demonstrated on a fictional map">
  <source src="videos/board-tour.mp4" type="video/mp4">
</video>

[Watch or download the 23-second walkthrough with a slow-motion gate crossing](videos/board-tour.mp4) · [Try the Astral Ruins playlist](examples/astral-ruins.fplay)

### Choose a look

![Options with Astral ruins and Follow selected and Map Zoom at 1.0×](images/board-options.jpg)

![The same starting fork in Astral ruins and Orbital](images/board-styles.jpg)

| Board style | What you’ll see |
|---|---|
| **Astral ruins** | Stone platforms and gold bridges in space. This is the default on supported devices. |
| **Orbital** | Metal platforms with bright rims and illuminated rails. |

If you used Classic, Fapland now opens your map in **Astral ruins**. When WebGL 2 is unavailable or disabled, or Graphics Safe Mode is on, Fapland automatically uses a 2D view. You can still change the camera and zoom.

### Choose how the camera moves

| Camera | When to use it |
|---|---|
| **Follow** | Track your token as it moves. At a fork the camera pulls back to include the available routes. |
| **Steady** | Keep the token in view without following each bounce. Try this if the movement feels distracting. |
| **Overview** | Fit the whole map on screen. Find the gold **You** marker, then trace the branches ahead. |

![Overview of the 45-space Astral Ruins map with the gold You marker showing the current position](images/board-overview.jpg)

Under **Map Zoom**, select **−** or **+** to adjust the board in steps of 0.1×, from 0.5× to 2.0×. **Reset** appears when you move away from 1.0×. Changing or resetting zoom in **Overview** returns you to **Follow**. To keep your previous zoom, simply select **Follow** or **Steady**.

### Read round names and follow the lights

On a fixed round, the platform shows the installed round’s name. Longer names can wrap or shorten to fit. Hover over the platform for the full name and the map maker’s label. When the platform is near the top edge, look below it. During playback, move the pointer to bring back the title in the toolbar.

![Silver Horizon and The Lost Observatory 12 on two connected platforms](images/round-names.jpg)

The lights travel in the direction you can move. At a fork, the previewed route lights up gold while the other routes dim. Check the card for the destination and full fixed-round name. **Steady** keeps the lights moving. Your device’s reduced motion setting turns off the moving lights and gate animation.

In this fictional example, **Trial 2** leads to **Silver Horizon**. Watch the gold preview switch to the paid route before the crossing.

<video controls playsinline preload="none" poster="images/route-preview.jpg" style="width:100%;border-radius:12px" aria-label="Animated roads, round names and a fork on a fictional Fapland map">
  <source src="videos/route-lights.mp4" type="video/mp4">
</video>

[Watch the route preview](videos/route-lights.mp4)

### Try it at a fork

[Import the sample playlist](share.md) and start a game. Its random spaces use rounds from your installed library. At the first fork, compare the free route to **Trial 2** with the $30 route to **Rift 3**. Hover over a route card or focus it with the keyboard to preview the path. Select the card to move before the timer expires.

Look for the glowing gate between platforms. The price stays fixed beside it. When you take the $30 route, the shutters slide apart for your token and close behind it. If your device requests reduced motion, the gate stays still.

![A $30 gate before, during and after a crossing on the sample map](images/board-gate.jpg)

When two routes share a visible destination, clicking that tile focuses a route card. Check the price and choose the card you want. The [Map Editor](maps.md#style-map) controls the paths, prices and artwork.

## End
**C** opens finish report. Confirm only intended result. Cancel to continue. At eligible Cum Point choose **Keep playing** or **Cum & save here**. Check save succeeded. At finale choose offered clip and report outcome. Results show finish reason, score, best and eligible XP. **Play Again** starts another attempt.

To end an Endless run, open **Options › Finish Run**. This ends the run immediately. Check survival time in **Highscores**. [Progress and rankings](progress.md).

![Campaign completed. Compare score, personal best, time and XP.](images/end.png)
