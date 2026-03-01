# Import and organize rounds

**Installed Rounds** manages content. Playlist Workshop arranges it.

## Bring content in
- Open supported file from desktop, drag into app, or **Import File**. Review install confirmation, site trust and content-format updates. Check results before retrying.
- For repeat imports, [scan a folder at startup](#scan-a-folder-at-startup).
- For legacy folders, check the import order. Choose **Import Without Playlist** or name playlist and **Import and Create Playlist**. Check failures individually.
- Templates provide metadata. Retry auto-link after adding files. **Repair Template Round** or **Repair Template Hero** attaches installed media. Assign every missing cut before save.

![One hero supplies a normal round, an interjection and a finale.](images/library-1.svg)

![Install From Web pairs a public video with an optional local script.](images/online.png)

## Scan a folder at startup

1. For a one-time import, choose **Installed Rounds › Install › Install folder**. For a recurring import, open **Settings › Sources & Library › Library › Add Folder**.
2. Fapland imports the folder immediately and scans it again on startup. It also checks legacy video folders. Keep the drive connected. Use **Remove** in the folder list to stop future automatic scans.
3. After adding files, use **Installed Rounds › More actions › Scan connected folders**. **Refresh library** reloads the list of installed entries. Use the scan to look for new files.

![The Summit folder starts with Dawn and Lake. After adding Ridge, scan connected folders to import the third clip.](images/library-scan.svg)

On the main menu, choose **View** beside an import notice to open Installed Rounds. If some items failed, check the first filename and reason before scanning again. A **web videos not cached** notice has a separate **Settings** shortcut to [Website Video Cache](repair.md#retry-website-videos).

## Find and edit
1. Search name, hero or author. Group by hero or collection. Expand groups. Filter by type, tags, dates, length, difficulty, source or script. Show disabled rounds when needed.
2. Inspect card. Check preview, source, [file health](repair.md#check-a-local-file) and playlist usage. **Edit Round** changes name, metadata, type, start/end in ms, preview position, difficulty, BPM and script settings.
3. **Edit Hero** updates shared details and script settings. Disable unwanted cuts. Review affected playlists. Re-enable later. Random exclusion keeps clip out of random pool.

To return to Installed Rounds from a preview, select **Close** beside **Haptics Menu**.

![Dawn preview with Haptics Menu, Close and More on the same row](images/library-preview.svg)

![Excluding Peak from random draws keeps it available for manual selection.](images/library-2.svg)

**Convert to hero** opens cutting workflow. **Convert to round** collapses hero grouping. Review affected playlists first. Export backup before deletion, group conversion or replacing tags. [Export selected entries](#export-or-remove-selected-entries).

## Search heroes and standalone rounds

Use **Search in** beside the search box. The choice still applies when the box is empty.

- **All** searches both hero and round details. Use it to find a cut by name inside a hero.
- **Heroes** shows cuts from heroes. Search the hero’s name, author or tags. A cut’s own name alone will not match.
- **Rounds** shows standalone rounds. To find a missing hero cut, switch back to **All** and check **Show Disabled Rounds**.

![Searching for Summit finds two cuts under the Summit hero and one standalone round called Summit Lake.](images/library-scope.svg)

## Tag a filtered set

1. Filter to the rounds you want. Choose **Select**. Shift-click for a visible range, or use **Select matching** to replace the selection with every filtered round. Check the separate round and hero counts.
2. Choose **Edit Tags**. **Add** keeps existing tags. **Remove** takes the named tags off the selected rounds. **Replace** overwrites their whole tag list. For example, add `practice` to Dawn and Lake to keep their individual tags.
3. In **Manage prime tags**, find `practice`, promote it and pick a color. Select its chip to filter the library. Multiple prime tags match any selected tag. A hero’s tags also count.
4. Choose **All prime tags** to clear that filter. **Demote** removes a custom shortcut and keeps the underlying tag. **Undo demotion** brings the shortcut back.

![Dawn keeps sunrise and Lake keeps water when practice is added. Replacing tags would leave only practice.](images/library-tags.svg)

The two default prime tags can also come from a hero title. Hover over the badge to check for **From hero title**. An explicit default category on the round or hero takes precedence.

## Export or remove selected entries

Use **Export Selected** to share part of your library without building a playlist. Check **Selected** under **Scope** and verify both counts. With **Include Media Files** off, the export contains metadata and scripts. Video links remain references.

For a self-contained copy, include media. Choose **Copy original media** for speed or **Convert to AV1** for compression. Check the estimate, choose whether to pack one `.fpack`, then **Start Export**. Test the result [offline](share.md#send-an-offline-pack).

![Export Dawn and Lake with media. Leave Ridge in the library. Check the two exported previews before cleanup.](images/library-export.svg)

**Delete Selected** removes the selected round entries from the database and leaves files on disk. Check the count, examples and filter list before confirming. To hide cuts temporarily, open **Edit Hero**, check affected playlists and disable the cuts instead. Re-enable them there later.

See [EroScripts playlists and packs](community.md) for legacy folders, web packs and torrent imports.
