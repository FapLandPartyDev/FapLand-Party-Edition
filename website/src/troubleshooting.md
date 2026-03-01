# Find out what went wrong

If Fapland will not open, go straight to [Recovery Mode](recovery.md). If a device moves unexpectedly, stop it and disconnect it before testing playback.

## Narrow down the problem

Try one local clip that worked before. Preview it in **Installed Rounds**, then try the affected round. Change one thing at a time. Keep your saved run and backups while testing.

![Check a frozen local file, resolve a playlist reference or check the website video cache for an offline failure.](images/problem-route.svg)

| What you see | What to try first |
|---|---|
| A solo video was interrupted by a crash | Reopen Fapland and check for [Recover round](play.md#recover-an-interrupted-round) within two hours. |
| The entire library looks empty | Clear filters, show disabled rounds and check the drive. After a [portable move](storage.md#switch-to-a-portable-installation), check which copy of Fapland you opened. |
| One local preview freezes or ends early | Note the time. [Check the file](repair.md#check-a-local-file) and replay that section. |
| Previews work but a playlist has missing rounds | [Resolve Missing](repair.md#resolve-references). Match the correct edition before saving. |
| A run will not start | Check level, playable tiles and cache status in [Single Player](play.md#start). **Start Fresh** replaces the save for that playlist. |
| The board is black or flickers | [Test graphics settings](repair.md#recover-graphics). If menus are unusable, [open recovery](recovery.md#open-or-leave-recovery). |
| Only online rounds fail | [Check failed videos](repair.md#retry-website-videos), [check a download](downloads.md) or [link a Stash fallback](stash.md#keep-local-copies-ready). |
| Video plays without motion | Check for an attached script, then [check the device](devices.md) or [external player](bridge.md). For drift, [compare timing](sync.md). |
| A match result is pending | Reconnect to the same server and [retry sync](multiplayer.md#play-and-recover). Keep the queue until it empties. |
| An AI client sees no tools | [Check the connection](ai.md#cloud-clients-and-failures), port and active profile. |

![Dawn plays. Lake freezes at the same time in preview and in Summit. Check Lake before editing Summit.](images/problem-isolate.svg)

If Lake always freezes at 00:42, compare that same moment in preview and in the playlist. A freeze in both places points toward the file. If Lake plays through in preview, check which version the playlist matched and whether the round has a cut at that time.

## Collect a log

1. Open **Settings › Debug**. If startup fails, use **Recovery Mode › Utilities** instead.
2. Note the current **Log Level**. Choose **Error** for failures or **Debug** for more detail. **Off** records no new messages.
3. Repeat the shortest failing sequence once. Note the time and exact message. Return to the previous log level.
4. In recovery, choose **Open Log File** to locate the log. Save the relevant lines privately. Older entries drop out at **Max Log File Size (MB)**. **Clear Log File** erases the evidence.

![Enable logging before the test, reproduce the Lake freeze once at 10:42 and restore the previous log level.](images/problem-log.svg)

## Report a bug

In **Settings › Debug**, choose **Refresh**. Check **App** for the version, **Storage** for locations and **Background Jobs** for work in progress. Use **Copy Debug Info** or **Export Debug File** to review details locally.

Remove personal paths, account names, keys, private URLs and media from anything you share. Keep backups and **Create Plaintext Settings File** output private.

Choose **Report Bug** on the main menu. If disabled because an update is available, [back up](storage.md), update and retest. If you cannot reach the menu, keep the same notes with your startup error.

![Example report for Lake with steps, expected playback, actual freeze time and a successful comparison.](images/problem-report.svg)

Include your Fapland version, operating system, steps, expected result and actual result. Say what still works and whether the problem began after a change.
