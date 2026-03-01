# Fix missing rounds and playback

Fapland will not open? [Start in Recovery Mode](recovery.md). For other problems, [start with the symptom](troubleshooting.md).

## Resolve references
1. **Resolve Missing** in Workshop or lobby. Review exact and suggested matches. Compare name, author, type and preview. For ambiguous entries, [review each suggestion](multiplayer.md#review-matches-before-starting).
2. No match? Install missing content, repair templates or [link sources](downloads.md). Refresh library. Save resolutions.
3. For similar videos, open **Settings › Data & Storage › Video Fingerprint Scanner › Scan Now**. This computes missing fingerprints. Check the hashed and skipped counts, then review suggestions again. Reduce **Rounds per background pHash pass** if scans slow down playback.

![Two clips have the name Lake. Preview the 60-second cut before applying the match.](images/repair-1.svg)

## Check a local file

In **Installed Rounds**, select the round. Check **Source** and open **File health**. **Looks fine** means the file opens. Choose **Check file** to decode the whole video. Use **Cancel check** to stop a long scan.

| Result | Next step |
|---|---|
| **Healthy** | The whole video decoded. Check the cut start and end in **Edit Round** if playback stops early. |
| **Missing** | Reconnect the drive or restore the original path and filename. |
| **May need conversion** | Try playback. Conversion can slow seeking. Check codecs and duration under **File details**. |
| **Damaged** or **Damaged · patched** | Note the affected times. Playback may skip broken sections without changing the file. Finish the download or obtain a complete copy. |
| **Can’t be played** | Check for an empty, incomplete or audio-only file. Replace it with the correct video. |

After replacement, choose **Check again** and replay the problem section. Check other cuts that use the same file.

![Lake skips a damaged section at 00:42. Replace the incomplete video, check again and replay past 00:42.](images/problem-file.svg)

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

If ratings look wrong, check one primary script first. [Back up](storage.md) before **Recalculate All Difficulties**. It replaces ratings for every round with a readable primary script and skips the rest.

![Dawn has a readable script and gets a new rating. Lake has no script and keeps its rating.](images/repair-ratings.svg)

## Retry website videos

1. Open **Settings › Data & Storage › Website Video Cache**. Choose **Cache Now**. Use **Abort** to stop the scan.
2. For **Finished with failures**, expand **Show failed videos**. Read the reason beside each name. Check access to that source. If the whole scan stopped, read the scan error and check the cache drive and free space.
3. Choose **Retry caching** when offered. Check the counts and preview the affected round offline. [Web fallback](web.md#public-video) still needs a connection.

![Website Video Cache with failed links. Inspect the error before retrying.](images/cache.png)

## Recover graphics
Apply weak hardware preset. Limit preview FFmpeg to one thread. Reduce background hashing. Restart after graphics changes. Test one change at a time.

- For flicker, check zero-copy, GPU compositing, rasterization, VSync and Chromium GPU blocklist.
- If video crashes, disable accelerated decode or encode separately. Check GPU preference.
- For driver problems, try OpenGL ANGLE backend, disable shader disk cache or WebGL 2. Advanced boards require WebGL 2.
- If problems persist, use **Settings › Debug › Graphics Safe Mode** and restart to disable acceleration. If the window becomes unusable, [open recovery and review Reset Settings](recovery.md#choose-a-reset-only-if-needed).

![For a black board, try the 2D view and Graphics Safe Mode.](images/repair-2.svg)

Still broken? [Collect a log and report the problem](troubleshooting.md#collect-a-log).
