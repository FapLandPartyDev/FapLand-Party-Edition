# MCP tool directory

Read `fland://guide`, `fland://schemas/playlist`, `fland://schemas/graph` and `fland://schemas/live-map` using `fland_read_resource`. Discover current input schema in client. Times usually milliseconds. UI media seek uses seconds.

![Example · change one preference — Catalog · Find exact key, Read · Keep old value, Set · Use JSON boolean, Read again · Check result](images/tools-1.svg)

| Task | Tools |
|---|---|
| [Plan playlist](ai-playlist.md) | `fland_db_getInstalledRounds`, `fland_playlist_list`, `fland_playlist_getById` |
| Safe partial edit | `fland_round_edit`. Omitted fields retained. |
| Change order | `fland_playlist_reorder`. Full permutation. |
| [Board collaboration](ai-map.md) | `fland_map_create`, `fland_map_editor` |
| Semantic controls | `fland_ui`. Inspect before using targetId. Volume 0–1. |
| Visual controls | `fland_screenshot`, `fland_ui_input`. Refresh after changes. |
| Settings | `fland_settings_catalog` then `fland_store_get`, `fland_store_getMany` or `fland_store_set`. |
| [Media](ai-media.md) | Inspect source. Detect cuts. Save approved segments. |

## Example requests

> Check installed demo catalog for missing scripts. Report counts grouped by difficulty. No names, paths, images or writes.

> Read exact FPS Counter key from settings catalog. Show current value only. After approval, enable it with JSON true. Read back. Leave other keys unchanged.

> Analyze demo pack before export. Report local file count, remote file count, size and missing matches. No download or export.

Choose client permissions first. Even filtered summaries may require reading full records.

![Read · Settings catalog → Find exact key. Confirm · Show current value → Wait for approval. Write · Set true → Read back one key](images/permission.svg)

## Backend calls
Combine prefix and procedure exactly. Example — `fland_playlist_` plus `getById` gives `fland_playlist_getById`. Read job status until completed or failed. Paths go straight to desktop. Review writes before running. Never send machine identifiers, settings dumps or raw logs to shared chats.

![Prefix · fland_playlist_ → Keep trailing underscore. Procedure · getById → Keep capital letters. Full name · fland_playlist_getById → Read one playlist](images/calls.svg)

### `fland_multifunplayer_`

**Queries** — `status`.

**Mutations** — `configure`, `setMedia`, `update`, `setRange`, `clear`.

### `fland_db_`

**Sessions and scores**

- Queries — `getLocalHighscore`, `listSinglePlayerRuns`, `getSinglePlayerCumLoadCount`, `getRoundLossCount`, `getGameplayStats`, `listGameplaySessions`, `getSinglePlayerRunSave`, `listSinglePlayerRunSaves`.
- Mutations — `setLocalHighscore`, `recordSinglePlayerRun`, `beginGameplaySession`, `updateGameplaySessionActivity`, `finishGameplaySession`, `upsertGameplayRoundPlay`, `upsertSinglePlayerRunSave`, `deleteSinglePlayerRunSaveByPlaylist`, `deleteSinglePlayerRun`.

**Multiplayer**

- Queries — `getMultiplayerMatchCache`, `listMultiplayerMatchCache`, `listResultSyncLobbies`.
- Mutations — `upsertMultiplayerMatchCache`, `enqueueResultSyncLobby`, `touchResultSyncLobby`, `removeResultSyncLobby`.

**Playback and previews**

- Queries — `getBackgroundVideoUris`, `getInstalledRoundCount`, `getInstalledRounds`, `getInstalledRoundCatalog`, `getInstalledRoundRuntimeCatalog`, `getInstalledRoundPlaybackEntry`, `getInstalledRoundPlaybackEntries`, `getInstalledRoundCardAssets`, `getInstalledRoundPreviewImage`, `getRoundMediaResources`.
- Mutations — `recalculateInstalledRoundDifficulties`.

**Web cache**

- Queries — `checkWebsiteRoundVideoSupport`, `getWebsiteVideoScanStatus`, `getWebsiteVideoDownloadProgresses`, `getWebsiteVideoDownloadProgressForUrl`.
- Mutations — `createWebsiteRound`, `startWebsiteVideoScan`, `startWebsiteVideoScanManual`, `abortWebsiteVideoScan`, `ensureWebsiteVideoCachedForConverter`, `cancelWebsiteVideoCache`.

**Video fingerprints**

- Queries — `getPhashScanStatus`.
- Mutations — `startPhashScan`, `startPhashScanManual`, `abortPhashScan`.

**Script and timing**

- Queries — `getRoundHardModeFunscriptStatus`, `scanBeatWindow`, `calculateDifficultyFromFunscript`.
- Mutations — `updateHeroFunscript`, `updateHeroFunscriptOffset`, `convertFunscriptToHardMode`, `convertHeroFunscriptToHardMode`, `invertHeroFunscript`, `convertRoundFunscriptToHardMode`, `revertRoundHardModeFunscript`, `invertRoundFunscript`, `updateRoundDifficulty`, `cancelBeatScan`, `updateResourceFunscriptOffset`.

**Install and repair**

- Queries — `getInstallScanStatus`, `inspectInstallFolder`, `inspectInstallSidecarFile`, `getAutoScanFolders`.
- Mutations — `abortInstallScan`, `scanInstallSources`, `scanInstallFolderOnce`, `importLegacyVideoFileAsRound`, `importInstallSidecarFile`, `retryTemplateLinking`, `repairTemplateRound`, `repairTemplateHero`, `importLegacyFolderWithPlan`, `addAutoScanFolder`, `addAutoScanFolderAndScan`, `removeAutoScanFolder`, `exportInstalledDatabase`, `openInstallExportFolder`, `openDatabaseBackupFolder`, `openSettingsBackupFolder`.

**Storage and export**

- Queries — `analyzeLibraryExportPackage`, `getLibraryExportPackageStatus`.
- Mutations — `exportLibraryPackage`, `abortLibraryExportPackage`, `backupDatabaseNow`, `backupSettingsNow`, `createPlaintextSettingsFile`, `openConfiguredPath`, `clearAllData`.

**Rounds and heroes**

- Queries — `getHeroes`, `getHeroAvailability`, `getHeroRounds`, `getResource`, `getResources`, `getDisabledRoundIds`.
- Mutations — `replaceRoundMedia`, `updateHero`, `deleteHero`, `updateRound`, `bulkUpdateRoundTags`, `deleteRound`, `deleteRounds`, `createMediaRound`, `convertHeroGroupToRound`.

### `fland_store_`

**Queries** — `get`, `getMany`.

**Mutations** — `set`.

### `fland_phash_`

**Queries** — `generate`.

### `fland_booru_`

**Queries** — `searchMedia`.

### `fland_playlist_`

**Queries** — `list`, `getById`, `getEditorDraft`, `getActive`, `analyzeExportPackage`, `getExportPackageStatus`, `getDistinctPlayedByPool`, `getPlayHistory`.

**Mutations** — `saveEditorDraft`, `deleteEditorDraft`, `create`, `update`, `delete`, `duplicate`, `setActive`, `ensureEndless`, `importFromFile`, `analyzeImportFile`, `exportToFile`, `exportPackage`, `abortExportPackage`, `recordRoundPlay`.

### `fland_integration_`

**Queries** — `listStashFallbacks`, `listSources`, `searchStashTags`, `getSyncStatus`, `resolveMediaUri`.

**Mutations** — `setStashFallback`, `createStashSource`, `updateStashSource`, `deleteSource`, `setSourceEnabled`, `testStashConnection`, `syncNow`.

### `fland_converter_`

**Queries** — `inspectFrames`, `inspectFunscript`, `autoDetect`.

**Mutations** — `massTrimHeroes`, `saveSegments`.

### `fland_machineId_`

**Queries** — `getMachineId`.

### `fland_media_`

**Queries** — `resolvePlayableVideoUri`, `getMediaHealth`, `quickCheckMediaHealth`, `getMediaSkipRanges`.

**Mutations** — `startMediaHealthCheck`, `cancelMediaHealthCheck`, `reportPlaybackDamage`.

### `fland_updater_`

**Queries** — `getState`.

**Mutations** — `check`, `ensureFresh`, `openLatestDownload`.

### `fland_security_`

**Queries** — `listTrustedSites`.

**Mutations** — `openExternal`, `setSecurityMode`, `addTrustedSite`, `removeTrustedSite`.

### `fland_eroscripts_`

**Queries** — `getDownload`, `listDownloads`, `getLoginStatus`, `search`, `listTopicMedia`.

**Mutations** — `startDownload`, `openLoginWindow`, `clearLoginCookies`, `downloadFunscript`, `downloadVideo`, `clearCache`.

### `fland_binaries_`

**Queries** — `getResolvedVersions`.

### `fland_migration_`

**Queries** — `detectPortableInstallation`.

**Mutations** — `migratePaths`, `migrateToPortable`.

### `fland_debug_`

**Queries** — `getState`, `getAvailableGpus`, `getDiagnostics`, `getAllSettings`, `getDebugBundle`.

**Mutations** — `setLogLevel`, `setMaxFileSizeMb`, `copyDebugBundle`, `exportDebugBundle`, `openLogFolder`, `clearLogFile`, `relaunchApp`.

### `fland_progression_`

**Queries** — `getProfile`.

**Mutations** — `setCheatModeEnabled`, `activateCheatProfile`, `resetCheatProfile`, `discardCheatProfile`, `setCheatProgress`, `setCheatSkillRanks`, `applyCheatCompletionistPreset`, `awardRun`, `purchaseSkill`, `setSkillEnabled`, `setAllSkillsEnabled`, `respec`, `equipTitle`.

### `fland_acquisition_`

**Queries** — `getSettings`, `listSources`, `listSourceFiles`, `getLibraryLinkAnalysisStatus`, `analyzeLibraryLinks`, `searchVideoFiles`, `listJobs`, `getJob`, `analyzeExportAcquisition`, `analyzeUnresolvedImport`.

**Mutations** — `openDownloadRoot`, `updateSettings`, `applyLibraryLinks`, `createTorrentSource`, `inspectTorrentUri`, `inspectTorrentFile`, `createMegaSource`, `createPixeldrainSource`, `updateSource`, `setSourceEnabled`, `refreshSourceCatalog`, `deleteSource`, `queueFiles`, `pauseJob`, `resumeJob`, `retryJob`, `cancelJob`, `removeJob`, `removeJobData`, `autoLinkExportAcquisition`, `approveImportDownloads`, `mergeInstalledImportMatches`.
