# What Fapland saves

If you want to stop for the day, save the run. If a video was interrupted by a crash, look for **Recover round**. If the app cannot start, use [Recovery Mode](recovery.md).

## Saving a playlist and saving a run

**Save** in Playlist Workshop keeps the board and its rules. **Save Game** during play records where you are on that board. A run belongs to one playlist. To continue Summit, select Summit in **Single Player**, even if Summit Mix is now active.

![Summit saves at the rest on space 3. A later manual save after Ridge moves the resume point to space 4.](images/save-timeline.svg)

Imagine you reach the rest at space 3, finish Ridge at space 4 and leave before Peak.

| Save mode | Where you can continue |
|---|---|
| **No Saves** | Start a new run. Reaching a safe point still stops movement and gives another roll. |
| **Only Checkpoint** | Resume at the rest on space 3. You will play Ridge again with one-step rolls. |
| **Everywhere** | Resume at space 4 if you used **Save Game** after Ridge. Otherwise the checkpoint at 3 is still your last save. |

Both save-enabled modes mark a run as **assisted**, even if you never reload it. The label describes which rules were available.

## Stop now and continue later

1. At a safe point, wait for **Checkpoint reached. Game saved.** With **Everywhere**, you can also press **Esc** on the board and choose **Options › Save Game**. Wait for **Game saved.** That button is disabled during an active round.
2. When leaving through **Give Up**, read the confirmation. If it says you can resume from your last save, progress after that save will be lost. Cancel if you still need to save.
3. Return to **Single Player**, select the same playlist and choose **Resume**. Time spent away between saving and resuming does not add to the session clock.

![Choose the playlist with your saved progress in Single Player.](images/start.png)

**Start Fresh** replaces that playlist’s saved run. Use it when you want a new draw or want to play an edited board from the beginning. To try changes while keeping the original run, [copy the playlist](queue.md#find-a-playlist-and-make-a-copy) and edit the copy.

## After a crash or a lost edit

A regular save records board progress. Crash recovery also records a position in the playing video. A database backup covers the wider library. Pick the smallest action that addresses the problem.

![A crash interrupts Dawn at 0:42. Recover round can return to that clip before the two-hour window closes.](images/recover-round.svg)

- **The video was interrupted.** Reopen Fapland within two hours and look for [Recover round](play.md#recover-an-interrupted-round). This can work even with No Saves. A normal exit clears the temporary offer.
- **The offer is gone.** Check **Single Player › Resume** for your last regular save. **Discard recovery** leaves that save intact.
- **The board opens but a video is missing.** Reconnect its drive or [repair the media link](repair.md). The saved position cannot replace a missing file.
- **You deleted a playlist.** Check for an exported copy first. A [database restore](recovery.md#restore-a-verified-backup) also rolls back changes to other playlists and progress. Back up the current database before deciding.
