# Export and share a playlist

**Start with web rounds.** Send one small `.fpack`. Friends get your board, round details and public video links. Fapland fetches videos on their computer. No need to upload a video folder. They still need internet, site access and space for cached videos.

| What friends have | What to send | Where they open it |
|---|---|---|
| No rounds yet, public videos available | **Web playlist pack** · `.fpack` | Installed Rounds › Import File |
| Same rounds installed | **Board only** · `.fplay` | Playlist Workshop › Import |
| No working web links, need offline play | **Pack with media** · `.fpack` | Installed Rounds › Import File |
| Existing legacy MEGA collection | **Folder link**, plus `.fplay` for custom rules | Install folder first, then import board |

![Web pack sends links. Legacy folder sends video files and scripts.](images/share-1.svg)

## Send a web playlist

**Summit Web** uses two public clips, Dawn and Lake, with one rest between them.

1. Open **Installed Rounds › Install From Web**. Add each supported public video. Attach matching script if allowed. Preview both. Check links work without your account. [Web setup](web.md).
2. Open **Playlist Workshop › New › Concrete rounds**. Name playlist. Clear preset queue. In **Rounds › Library › Filters**, select **Web**. Add Dawn, then Lake. Check **Queue** contains only those two.
3. In **Session**, set Round Count to 3. Enable Safe Points. Enter `2`. Set both dice limits to 1 under **Timing & Probabilities**. **Save and Test**. Expect Dawn, rest, Lake.
   Press **K** during Dawn to close it and continue to the rest without spending a skip.

   ![Summit Web test. Skip round closes Dawn and returns to the board for the rest before Lake.](images/test-skip.svg)

4. Return to **Playlist**. Check active name. Click **Export Pack**. Wait for analysis. Match options shown here.

![Summit Web ready for Choose Folder and Export. Only Pack into .fpack File checked.](images/webexport.png)

5. Click **Choose Folder and Export**. Pick empty destination folder. Wait for completion. Find `Summit Web.fpack` there.

| Package option | Web playlist setting |
|---|---|
| Include Media Files | **Off**. Keep website URLs. Skip video copies, music and background files. Attached scripts can still travel with playlist. |
| Include Shareable Download Sources | **Off**. Public website links work without MEGA or torrent mappings. |
| Use torrent/MEGA sources instead of original links | **Off**. Keep original web links. |
| Pack into .fpack File | **On**. One archive to send. |

![Web export settings. Media off, shareable sources off, replacement off, pack into one file on.](images/share-options.svg)

**Check before sending.** When media is off, Fapland can still include linked download sources even with the source checkbox off. MEGA links can expose decryption keys. For web-only sharing, use rounds with no linked download sources. Check mapped file count before export.

Open a copy of the `.fpack` as ZIP. Inspect `.fplay`, `.hero`, `.round` and script files. Check names, file paths, URLs, source mappings and attachments. Remove private references from source playlist or use clean web rounds, then export again. Only share content you have permission to distribute.

## Give friends the file

Attach the original `.fpack` in chat or forum post. If attachments fail, upload that single file to a file host. Share a read-only link. Test access from a signed-out window. Keep the `.fpack` extension.

![Send Summit Web.fpack as an attachment or read-only link. Leave out settings and logs.](images/delivery.svg)

**Example message**

> Summit Web · 2 web rounds · 1 rest. Download Summit Web.fpack. Open Fapland, then Installed Rounds › Import File. Choose the pack. Internet needed for both videos. Once cached, open Single Player › Summit Web.

## Receive and play

1. Download `.fpack`. Leave archive intact. Open **Installed Rounds › Import File** or drop pack into Fapland.
2. Review domains and downloads. Decline unexpected sources. Check import summary for installed rounds and imported playlists.
3. Open **Settings › Website Video Cache › Cache Now**. Wait for downloads. Preview both clips. Check scripts if using a device.
4. Open **Single Player**. Pick **Summit Web**. Check two round tiles and one safe point. Start run.

![Import Summit Web.fpack, cache both clips and check the rest between Dawn and Lake.](images/receive.svg)

**Rounds appeared but no playlist?** Check import summary. Round-only packs such as [Wicked](community.md) supply clips. Build a queue or ask sender for matching `.fplay`.

**Works only for sender?** Cached copies can hide expired links. Test on a fresh profile. Check site access, missing scripts and local-only paths. [Repair missing rounds](repair.md).

## Share an existing library

If everyone has the rounds, choose **Playlist Workshop › Playlist › Export .fplay**. Send that file. Friend opens **Playlist Workshop › Import**, reviews suggested matches and applies resolutions. This shares order and rules. No videos or scripts included.

![Keep two exact matches, preview one suggestion and install the missing clip.](images/share-2.svg)

To share just the rounds, select clips in **Installed Rounds › Export Selected**. Use **Export library** for everything. Review scope. Library exports handle scripts differently. With media off, local scripts can stay behind. For a playable board with scripts, use **Playlist Workshop › Export Pack**.

## Share legacy MEGA folders

**MEGA can host either format.** A single web `.fpack` stored on MEGA still uses website videos. A legacy folder contains video files and matching scripts. Recipients download those files before importing.

**Sender**

1. Put each video beside its script. Match names exactly. Keep each collection in its own folder.

```text
Summit Legacy/
  01 Dawn.mp4
  01 Dawn.funscript
  02 Lake.mp4
  02 Lake.funscript
```

![Lake.funscript lacks the 02 prefix. Rename it to 02 Lake.funscript to match 02 Lake.mp4.](images/legacy-pairs.svg)

2. Upload folder to MEGA. Check sharing permissions and total size. Send folder link privately. Anyone with link and key can access shared files.
3. Want exact board, checkpoints and rules? Send matching **Export .fplay** separately. Folder alone gives filename order.

**Recipient**

1. Download whole folder. Extract ZIP if needed. Keep pairs together.
2. Open **Installed Rounds › Install folder**. Select folder containing videos. Check **Import Order Preview**.
3. Got matching `.fplay`? Choose **Import Without Playlist**, then **Playlist Workshop › Import** that file. Otherwise choose **Import and Create Playlist** to use filename order.

![Review Legacy Import. Dawn first, Lake second. Create playlist checked because no separate board supplied.](images/legacy.png)

4. Check matches and preview scripts before play. [Legacy examples](community.md).

**Already linked MEGA files inside Fapland?** [Download sources](downloads.md) let recipients fetch mapped files. This needs working source links and exposes shared keys. For public website videos, keep original URLs and use web pack settings above.

Sharing rounds without a board? [Export selected library entries](library.md#export-or-remove-selected-entries).

## Send an offline pack

Choose **Export Pack**. Turn **Include Media Files** and **Pack into .fpack File** on. Turn source sharing and link replacement off. Use **Copy original videos** for speed or **Compress non-AV1 videos to AV1** for smaller files. Review encoder, compression strength, parallel jobs, estimated size, time and AAC quality (128, 192 or 256 kbps).

![Offline copy with media and archive enabled. Check size before choosing folder.](images/offline.png)

Check exported files before upload. Failed remote fetches can leave URLs instead of copies. Import on separate profile. Disconnect network and test every clip, branch and final pool. For Sources, check each eligible clip. If exporting as folder, send entire folder with structure intact.
