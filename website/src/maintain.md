# Adjust settings and protect data

**Settings** saves most changes immediately. Watch restart notices.

## Display and gameplay
Pick system language or English, German, Spanish, French, Japanese or Chinese. Change theme, fullscreen, zoom and background video. Toggle controller support and FPS counter. Pin progress bar. Show disconnected haptics status and anti-perk beatbar. Set intermediary search prompt, loading countdown and return pause. Booru requests use external services. Clear booru cache separately.

![General settings for theme, language, fullscreen and zoom.](images/general.png)

**Security & Privacy › Safe Mode** covers media and shortens sensitive labels. Hold S during first five seconds of startup if shortcut enabled. One-time reveal exposes selected content. Safe Mode does not anonymize metadata, exports or AI calls.

## Audio
Add files, folder or supported single/playlist URL. Check partial failures. Enable global music. Use Ctrl+M for queue, play/pause, previous/next, shuffle, loop and volume. Remove tracks or clear playlist. Adjust effects separately.

![Audio page with music queue above voice settings.](images/music.png)

**Moaning** uses separate gameplay library. Add files or URL. Preview. Select voices, add/remove tags, mute tag groups or unmute. Muted voices still allow preview.

![Audio example · keep preview available — Voice A · Tag quiet, Voice B · Tag quiet, Mute quiet · Gameplay muted, Preview A · Still audible](images/maintain-1.svg)

## Back up before changes
1. **Data & Storage**. Create database backup and settings backup separately. Open both folders. Configure automatic local backups, frequency and retention.

![Automatic backups, frequency, retention and manual backup controls.](images/backup.png)

2. Back up original media separately. Keep settings, plaintext exports and backups private.
3. To move caches, choose target directory. Review data size and path. Leave original deletion off. Start migration. Test playback before deleting anything.
4. For portable setup select installation directory, validate, then migrate. Recheck paths and settings after restart.

![Backup check · three parts — Database · Rounds and playlists, Settings · Preferences and keys, Media · Original files](images/maintain-2.svg)

**Manage & Clear Data permanently deletes selected categories.** Review installed rounds, playlists, history, global stats, multiplayer queue, video/music caches, pack extractions, EroScripts, downloads and preferences separately. Clearing extractions can break media links.

## Updates and support
Choose Release, Prerelease or None where available. Check current version, **What's New**, program versions and notices. Update before **Report Bug**. Review debug file locally. Remove identifying paths, account details, keys, URLs, logs and media before sharing. **Credits & License** lists acknowledgements and licenses.

![Data and Storage showing release channel, installed version and Check Again.](images/updates.png)

## Quick navigation and experimental settings
Ctrl+K opens command palette. Search a screen or settings section. Pick result. Example — search Hardware to reach sync controls directly.

**Advanced › External Tools** — choose bundled or system yt-dlp and VideoHash FFmpeg. Refresh program versions. Missing binary? Restore bundled choice and retry.

Experimental switches can bypass solo level gates, allow starts during caching, expose web script URLs, hide device guide and allow haptics anti-perks without device. Skipping multiplayer safeguards bypasses minimum library checks. Missing rounds can still break sessions.

![Experimental settings with controller support and FPS counter.](images/experimental.png)
