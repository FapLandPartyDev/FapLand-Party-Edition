# Sync Stash and prepare fallbacks

1. Open **Settings › Sources & Library › Add Stash Source**. Give source local name. Enter own server URL. Use API key when required. Select **No Auth** only for server configured that way.
2. Choose tags to sync. Test connection. Save and enable source. **Sync Now**. Compare new and updated counts. Check errors per instance.
3. Set **Reattach Funscripts in Stash Rounds**. **Do Not Reattach** keeps assignments. **Missing or Stash-Origin Only** protects custom replacements. **Always Override** can replace edits.
4. Preview imported scene and script. Check one before bulk sync.

![Choose Missing or Stash-Origin Only to keep a custom local script.](images/stash-1.svg)

## Assign round types by tag

Open the source under **Settings › Sources & Library**. Under **Tags**, search for a tag from that server and add it. Choose **Normal**, **Interjection** or **Cum** for each tag. For new rounds, the first matching tag in the source list sets the type. If Lake has both trail and bell, putting trail first imports Lake once as Normal.

![Summit maps trail to Normal, bell to Interjection and peak to Cum.](images/stash-types.svg)

Choose **Save**, then **Test**. Enable the source and choose **Sync Now**. Read the new, updated and linked counts. If one source fails, check its name and error before changing the others. In **Installed Rounds**, filter by type and check one example from each group.

## Keep local copies ready
Leave Stash source enabled. Open **Local fallbacks**. Search by round or scene ID. Attach local video and script individually or **Match multiple files**. Matching uses scene ID, round name or original download filename.

Review proposed links. Skip ambiguous matches, duplicates and existing links. **Link selected files**. Refresh **Configured** list. Repair missing links after moving files. Removing fallback link leaves file on disk.

![When Stash goes offline, play the local copy. Retry Stash on later playback.](images/stash-2.svg)

Check source references before deleting instance. Deleting source can detach round mappings.
