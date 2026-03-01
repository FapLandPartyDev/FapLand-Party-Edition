# Sync Stash and prepare fallbacks

1. Open **Settings › Sources & Library › Add Stash Source**. Give source local name. Enter own server URL. Use API key when required. Select **No Auth** only for server configured that way.
2. Choose tags to sync. Test connection. Save and enable source. **Sync Now**. Compare new and updated counts. Check errors per instance.
3. Set **Reattach Funscripts in Stash Rounds**. **Do Not Reattach** keeps assignments. **Missing or Stash-Origin Only** protects custom replacements. **Always Override** can replace edits.
4. Preview imported scene and script. Check one before bulk sync.

![Example · protect customized script — Stash scene · New script available, Local override · Custom script, Missing or Stash-Origin Only · Keep custom](images/stash-1.svg)

## Keep local copies ready
Leave Stash source enabled. Open **Local fallbacks**. Search by round or scene ID. Attach local video and script individually or **Match multiple files**. Matching uses scene ID, round name or original download filename.

Review proposed links. Skip ambiguous matches, duplicates and existing links. **Link selected files**. Refresh **Configured** list. Repair missing links after moving files. Removing fallback link leaves file on disk.

![One scene · later playback retries server — Stash online · Stream, Server unavailable · Local fallback, Server restored · Retry Stash](images/stash-2.svg)

Check source references before deleting instance. Deleting source can detach round mappings.
