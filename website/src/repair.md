# Fix missing rounds and playback

## Resolve references
1. **Resolve Missing** in Workshop or lobby. Review exact and suggested matches. Compare name, author, type and preview. Map ambiguous entries manually.
2. No match? Install missing content, repair templates or [link sources](downloads.md). Refresh library. Save resolutions.
3. For similar videos use **Video Fingerprint Scanner**. Manual scan processes backlog. Background pHash scans use configured batch size. Deferred hashes can finish later.

![One missing reference · same title twice — Lake · 2 candidates, Check duration · 60 seconds, Preview · Correct cut, Apply · Reopen playlist](images/repair-1.svg)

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

- Flicker — check zero-copy, GPU compositing, rasterization, VSync and Chromium GPU blocklist.
- Video crashes — disable accelerated decode or encode separately. Check GPU preference.
- Driver issues — try OpenGL ANGLE backend, disable shader disk cache or WebGL 2. Advanced boards require WebGL 2.
- Persistent issue — **Graphics Safe Mode** disables acceleration. **Always Start in Recovery Mode** keeps recovery on launch. **Start Normally** bypasses once. Disable persistent option after repair.

![Black board · isolate renderer — 2D view · Check baseline, Graphics Safe Mode · Restart, One setting · Retest](images/repair-2.svg)

**Debug** — inspect log folder, level and file size limit. Clear log only after saving necessary diagnostic details privately.
