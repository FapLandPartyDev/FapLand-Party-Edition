# Fix beat timing and motion

Compare a beat near the start, middle and end. If all three are late by the same amount, try a [fixed offset](#save-an-offset-during-play). If the gap grows, check that the script belongs to the same edit of the video. A missing intro or an extra scene can throw off everything that follows.

## One clip drifts
Open scripted video. **More › Sync to beat indicator**. Drag detector square onto hit target. Fine-tune with arrows. Adjust box size and search range. Choose Auto, Low point, High point or Every action. Start live sync. Keep playing while detector collects beats.

![Target inside detection box and timing comparison](images/beat.svg)

No flashes? Recenter on flashing point. Several timings fit? Collect more beats. Unreadable stream? Try local copy. Scan failure? Check FFmpeg. Live correction affects current video only.

## Save an offset during play

Use this for a consistent timing error. Close **Options** and wait for the intended scripted clip. `[` and `]` adjust timing by 25 ms. Hold **Shift** for 1 ms steps. Backslash resets the adjustment.

Choose **Save Offset to Round** on the sync display or press **Ctrl+Shift+S** (**Cmd+Shift+S** on Mac). Wait for **Offset saved to round**. This saves to the active media resource. During an intermediary, that can be a different clip. Replay the intended round to check it.

![Lake has a base offset of 25 ms plus 8 ms of live correction. Saving keeps 25 ms.](images/sync-offset.svg)

With live beat correction active, **Save base offset** shows the value that will be stored. The temporary live correction stays out of that value. To change all cuts together, use **Edit Hero › Funscript Offset for All Hero Rounds (ms)**.

## Save correction
In **Installed Rounds › Edit Round**, compare beat timing on local video. Adjust detector. Analyze timing. Compare original and corrected sections near start, middle and end. Save corrected copy. Keep original. Use **Restore previous script** to undo supported replacements.

Uniform error? Adjust round offset in ms. Shared hero error? Apply offset to all cuts. All clips wrong? Check global sync and external player offsets. **R** resyncs active Handy.

![Advance the script by 80 ms to align the action at 1080 ms with the beat at 1000 ms.](images/sync-1.svg)

## Tune motion
- Attach, replace or detach script. Save round. Invert flips positions. Convert legacy script to Hard Mode only after preview. Restore previous script if needed.
- In **Hardware defaults**, enable autofix for broken range metadata. Limit fast scripts. Maximum movement rate limits travel per second. Simplification tolerance reduces small path changes.
- In **Auto-enhance**, compare original and enhanced preview. Tune beat punch, variation and phrase length (4, 8 or 16 strokes). Delimited expands narrow strokes within speed limit. 0% retains range. 100% targets full range.
- Check settings for range expansion, soft landing, rebound, double rebound and stair-step rise. Change one at a time. Playback enhancements leave original file intact.

**Script defaults** apply until individual customization. **Apply defaults to all scripts** removes every individual enhancement override. Check preview before confirming. Enable **Auto enhance scripts** for playback.

**Use script defaults** resets one script. Device speed profile saves per connection type. Automatic follows provider. Balanced uses 400 units/s, Responsive 800, Powerful 1600. Custom accepts 1–2000. Existing device limits still apply. Handy global offset spans −2000 to +2000 ms.

![Resetting Lake leaves Dawn’s custom settings intact. Applying defaults to all three scripts removes both overrides.](images/script-defaults.svg)

If **Playback status** shows a missing script, only the video plays. Empty script means zero usable actions. Check script attachment and preview graph. Manual pause blocks resync until pause ends. Hard Mode conversion can recalculate difficulty for affected rounds. Recheck source stages after changing ratings.

![Auto-Enhance Scripts showing thresholds and motion presets.](images/motion.png)
