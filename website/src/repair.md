# Fix missing rounds and playback

## Resolve references
1. **Resolve Missing** in Workshop or lobby. Review exact and suggested matches. Compare name, author, type and preview. Map ambiguous entries manually.
2. No match? Install missing content, repair templates or [link sources](downloads.md). Refresh library. Save resolutions.
3. For similar videos use **Video Fingerprint Scanner**. Manual scan processes backlog. Background pHash scans use configured batch size. Deferred hashes can finish later.

![Two clips have the name Lake. Preview the 60-second cut before applying the match.](images/repair-1.svg)

## Diagnose playback
| Symptom | Check |
|---|---|
| Placeholder instead of preview | Safe Mode, disabled cut, missing resource or cache. |
| Local file missing | Inspect path, mounted drive and template links. |
| Unreadable section | **File health › Check file**. Review skipped ranges. Replace incomplete copy. |
| Format may need conversion | Try direct playback first. Allow cached conversion. Check FFmpeg and free space. |
| Stream stalled | Check network, login and source. Try local fallback. After 30 seconds without progress stream can fail. Error closes automatically after 10 seconds. |
| Busy disk | Raise read-ahead within memory budget. Check buffer limit per stream. |
| Detector misses target | [Adjust box and search range](sync.md). |
| No device motion | Check active script, manual stop, connected player count and output mapping. |

Damage skips leave original file unchanged. Recheck after replacement. For widespread rating errors, back up database before **Recalculate All Difficulties**.

![Website Video Cache with failed links. Inspect the error before retrying.](images/cache.png)

## Recover graphics
Apply weak hardware preset. Limit preview FFmpeg to one thread. Reduce background hashing. Restart after graphics changes. Test one change at a time.

- For flicker, check zero-copy, GPU compositing, rasterization, VSync and Chromium GPU blocklist.
- If video crashes, disable accelerated decode or encode separately. Check GPU preference.
- For driver problems, try OpenGL ANGLE backend, disable shader disk cache or WebGL 2. Advanced boards require WebGL 2.
- If problems persist, use **Graphics Safe Mode** to disable acceleration. **Always Start in Recovery Mode** keeps recovery on launch. **Start Normally** bypasses once. Disable persistent option after repair.

![For a black board, try the 2D view and Graphics Safe Mode.](images/repair-2.svg)

In **Debug**, inspect log folder, level and file size limit. Clear log only after saving necessary diagnostic details privately.
