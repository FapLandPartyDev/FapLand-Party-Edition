# Adjust settings and protect data

**Settings** saves most changes immediately. Watch restart notices.

## Display and gameplay
Pick system language or English, German, Spanish, French, Japanese or Chinese. Change theme, fullscreen, zoom and background video. Toggle controller support and FPS counter. Pin progress bar. Show disconnected haptics status and anti-perk beatbar. Set intermediary search prompt, loading countdown and return pause. Booru requests use external services. Clear booru cache separately.

![General settings for theme, language, fullscreen and zoom.](images/general.png)

**Security & Privacy › Safe Mode** covers media and shortens sensitive labels. Hold S during first five seconds of startup if shortcut enabled. One-time reveal exposes selected content. Safe Mode does not anonymize metadata, exports or AI calls.

## Audio
Add files, a folder or a supported URL. If only some tracks appear, check which imports failed before adding the whole folder again. Enable global music and press **Ctrl+M** to see the queue, skip a track or adjust volume.

With **Track** selected, the current song repeats. **Queue** returns to the beginning after the last track. **Off** lets playback end. Sound effects have their own volume, so turning down music can leave alerts audible.

![Audio page with music queue above voice settings.](images/music.png)

**Moaning** uses separate gameplay library. Add files or URL. Preview. Select voices, add/remove tags, mute tag groups or unmute. Muted voices still allow preview.

![Muting the quiet tag silences two voices in play. Preview still works.](images/maintain-1.svg)

## Back up before changes
Before a bulk edit or update, [back up the database, settings and original media](storage.md). To undo a library change, [restore a verified backup](recovery.md#restore-a-verified-backup).

![Back up the database, settings and original media separately.](images/maintain-2.svg)

Moving drives? [Copy caches](storage.md#move-cache-folders) or [switch to portable](storage.md#switch-to-a-portable-installation). **Manage & Clear Data** starts with [every category selected](storage.md#clear-only-what-you-intend-to-lose).

## Updates and support
Choose Release, Prerelease or None where available. Check current version, **What's New**, program versions and notices. If a problem persists, [collect a log and report it](troubleshooting.md#collect-a-log). **Credits & License** lists acknowledgements and licenses.

![Data and Storage showing release channel, installed version and Check Again.](images/updates.png)

## Quick navigation and experimental settings
Press Ctrl+K and search for a screen or setting. Type **Hardware** to jump to sync controls.

In **Advanced › External Tools**, choose bundled or system yt-dlp and VideoHash FFmpeg. Refresh program versions. Missing binary? Restore bundled choice and retry.

Experimental switches can bypass solo level gates, allow starts during caching, expose web script URLs, hide device guide and allow haptics anti-perks without device. Skipping multiplayer safeguards bypasses minimum library checks. Missing rounds can still break sessions.

![Experimental settings with controller support and FPS counter.](images/experimental.png)
