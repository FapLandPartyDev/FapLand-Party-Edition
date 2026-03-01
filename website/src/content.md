# Why playlists need matching media

A playlist tells Fapland what to play. The library tells it where to find each video. That distinction explains why a board can open correctly while a clip is missing.

## From one video to several rounds

Imagine a two-minute file called `Summit.mp4`. In the converter, you name the first minute Dawn and the second minute Lake. The two cuts belong to a **hero** called Summit.

![Dawn and Lake use different parts of Summit.mp4.](images/content-1.svg)

| Term | What it means in this example |
|---|---|
| Resource | The video a round uses, plus an optional motion script. A script supplies timing and positions. Video-only play works without one. |
| Round | A playable entry such as Lake. Its start and end select the second minute. Its type and difficulty help decide when it can play. |
| Hero | A group of related cuts. Editing a shared script or offset can affect both Dawn and Lake. |
| Playlist | A board and its rules. One playlist can put Dawn before Lake. Another can draw either from Summit. |
| Run | One playthrough of a playlist, with its own position, balance and progress. |

Removing Lake from one queue leaves it available in the library. Deleting its library entry can break several playlists. Moving `Summit.mp4` can break both cuts at once. If several cuts fail together, [check the shared source](repair.md#check-a-local-file) before rebuilding any playlists.

## What travels with a playlist

Suppose a friend already has Dawn but their copy of Lake starts with a ten-second title card. The names match. The cut times may still point to different scenes.

![Two clips share the name Lake. Check the duration and preview before choosing a match.](images/repair-1.svg)

Fapland uses clues such as the installation source, a video fingerprint, the title, type and author. A fingerprint describes what the video looks like. Similar edits can look alike. Check the start and end of the suggested cut, especially if a script needs to follow the video.

- **Both players have the same clips.** Send a `.fplay` and [review the matches](repair.md#resolve-references).
- **The recipient can fetch the clips online.** A web pack can carry the links. The recipient still needs access to those sites.
- **The recipient needs offline play.** Include the media in a [portable pack](share.md#send-an-offline-pack). Test the imported copy without network access.

## Which copy do you need?

A cached website video, a local fallback and a backup solve different problems. Choose based on what you want to keep working.

![A Stash round uses its linked local copy while the server is offline.](images/stash-2.svg)

| If you want to… | Use… | Check… |
|---|---|---|
| Replay a web round offline | [Website Video Cache](repair.md#retry-website-videos) | The download finished before you went offline. Clearing the cache removes that copy. |
| Play a Stash scene during an outage | [Local fallbacks](stash.md#keep-local-copies-ready) | The source stays enabled and the linked file is still on the drive. |
| Undo a library edit | [Database backup](recovery.md#restore-a-verified-backup) | The backup predates the edit. Restoring it also rolls back other database changes since then. |
| Protect original videos and scripts | [Separate file copies](storage.md#make-a-backup-you-can-find) | You can open the copies independently of Fapland. |

## Privacy boundaries

**Safe Mode** covers media and shortens labels on screen. A playlist can still contain names and links. A pack can include files. Check the export options and inspect the result before sending it.

![Check playlist references, packaged files and links before sharing.](images/content-2.svg)

Local files can play offline. Website caching, downloads, search, sync and multiplayer contact external services. An AI client running on your computer may send tool results to a remote model. Use a fictional library when testing [AI access](ai.md).
