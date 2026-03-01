# Back up, move or clear data

Open **Settings › Data & Storage**. If Fapland cannot start, use [Recovery Mode](recovery.md) instead.

## Make a backup you can find

1. Under **Database Backup Actions**, choose **Back Up Now**. Use **Open Backup Folder** and check for a new file.
2. Under **Settings Backup Actions**, choose **Back Up Settings Now**. Use **Open Settings Backup Folder** and check the time.
3. Keep private copies outside the app folder. Copy your original videos, scripts and packs separately. A database backup alone cannot replace missing media.
4. Enable **Automatic Local Backups** for both sets. **Backup Frequency (days)** sets the minimum gap. **Backup Retention (days)** controls when old automatic copies expire.

![Database and settings backup controls with separate folder buttons.](images/backup.png)

For example, a frequency of 7 days and retention of 28 days lets Fapland make automatic copies at least a week apart and retire copies older than four weeks. Before a large edit, use **Back Up Now** so you have a copy from immediately before the change.

To undo a library change, [restore a verified database backup](recovery.md#restore-a-verified-backup). The restore list accepts managed database backups only.

## Move cache folders

For one location, check **Current Location** and **Open Current Folder**. Use **Choose Folder** to set a destination or **Use Default** to return to the standard location. To copy existing caches together, use **Migrate Storage Paths** from a regular installation.

1. Select **Choose Target Directory** and pick a new folder with enough space. Leave **Delete original files after successful migration** off.
2. Choose **Start Migration**. Check the destination, then **Confirm Migration**. Fapland copies website videos, music, EroScripts downloads, extracted packs and acquisition downloads. It updates each copied folder's location.
3. Check the migrated and skipped counts. Missing source folders are skipped. If the move stops, check each location before retrying. Some may already point to the new drive.
4. Play a cached video and a pack round. Keep the originals until you verify the new copies. Check **Acquisition Download Location** separately for torrent and MEGA downloads.

![On the Summit drive, four folders moved. There was no music folder to copy. Test the new paths before removing originals.](images/storage-move.svg)

## Switch to a portable installation

Start in the regular installation. Back up both installations if the destination already has data.

1. Open **Migrate to Portable › Select Portable Installation**. Pick the existing portable installation folder. If detection fails, check for the executable or its `data` folder.
2. Check the destination and any existing database warning. Choose **Start Migration › Confirm Migration**.
3. Read the result. Check the cache count and whether the database and settings were copied. Quit and launch the **portable executable**.
4. Check your theme, open Summit and preview Dawn. If an external clip is missing, reconnect its drive and [check the source](repair.md#check-a-local-file).

![Launch the portable copy after migration. Check Summit, its Dawn preview and the chosen theme.](images/storage-portable.svg)

## Clear only what you intend to lose

**Manage & Clear Data starts with every category selected. Confirm Deletion cannot be undone.** Deselect everything you want to keep. Choose **Cancel** if unsure.

| Selection | What you lose |
|---|---|
| Installed Rounds & Heroes, Playlists | Library entries or saved playlists. Removing rounds can leave missing references. |
| Run History, Global Stats | Past sessions or highscores and career progress. |
| Multiplayer Cache | Cached results and the sync queue. [Sync first](multiplayer.md#play-and-recover). |
| Video Cache, Music Cache | Offline website videos and playback conversions, or downloaded music. |
| .fpack Extractions, EroScripts Cache | Extracted pack files or downloaded scripts and video copies. Rounds may need repair. |
| Acquisition Downloads | Torrent and MEGA files. Source mappings remain. |
| App Settings & Preferences | Preferences, hardware keys and window state. |

![To remove downloaded music only, leave Music Cache selected and deselect all ten other categories.](images/storage-clear.svg)
