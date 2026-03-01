# Start Fapland in Recovery Mode

Crashed during a video? Reopen Fapland and [recover the round](play.md#recover-an-interrupted-round) within two hours.

Use **Emergency Recovery Mode** when Fapland cannot start or you need to restore a database backup. If only one round fails, [check its file first](repair.md#check-a-local-file).

## Open or leave recovery

- On **Startup failed**, note the error and the latest verified backup time, if shown. Reconnect any missing drive and choose **Retry**. If startup fails again, choose **Open Recovery**.
- If the window opens without that message, focus it and press **R** in the first five seconds. Missed it? Quit Fapland fully and try again.
- Opened recovery by accident? Choose **Start Normally**. This opens Fapland once without clearing data.
- If recovery returns at every launch, turn off **Utilities › Always Start in Recovery Mode**. You can also change it in **Settings › Debug**. Leave it on while testing repeated startup failures.

![Two ways into recovery. Press R during launch or choose Open Recovery after a failed retry.](images/recovery-entry.svg)

Holding **S** at startup hides sensitive media when the shortcut is enabled. **Graphics Safe Mode** disables acceleration. Neither opens recovery.

## Read the database check

The integrity check looks for structural problems in the database. A passing result means Fapland could read the database correctly. A deleted playlist can still be missing, and a linked video can still be offline.

Read **Guided Recovery** before changing anything. Note the message and size. Under **Utilities**, use **Backup Database** and **Backup Settings** separately. Check each result. Keep copies and original media outside the app storage folder.

| Database status | Next step |
|---|---|
| **ok** | The file passed its check. For startup errors after an update, try **Repair & Optimize Database**. It backs up the database, applies updates, rebuilds indexes and compacts the file. Restart and test. |
| **corrupt** | Repair stops if the integrity check fails. Look for a [verified backup](#restore-a-verified-backup). If the safety copy fails, stop and save the error. |
| **missing** | A new installation creates a database on startup. Expected an existing library? Check the drive and which installation you opened before continuing. |
| **unavailable** | Recovery needs a local SQLite database. Save the message and [report the problem](troubleshooting.md#report-a-bug). |

![Summit passes the database check but fails to start after an update. Repair once, restart and check the library.](images/recovery-check.svg)

## Restore a verified backup

**Repair** works on the current database. **Restore** goes back to a saved copy. If you accidentally deleted Summit at 14:00, repairing the database will leave that deletion in place. Look for a backup made before 14:00.

Restoring replaces the active database. Changes after the backup, including playlist edits and progress, will be absent. Settings and original videos are separate.

1. Open **Guided Recovery › Verified database backups**. Wait for the checks to finish. Choose the newest **Integrity verified** entry from before the problem. **Corrupt** entries cannot be restored.
2. Check the date and size. Choose **Restore** and confirm. Fapland first makes a safety copy of the current database, then loads and checks the selected copy.
3. Wait for the result. Note the safety copy location. If Fapland stays open after success, quit and reopen it. Check a playlist, progress and one local preview.
4. If there are no managed backups, the current database is missing, or restore fails, keep the files you have. [Collect the error](troubleshooting.md#collect-a-log) before considering a reset.

![Summit was deleted at 14:00. Choose the verified 13:00 copy. The verified 15:00 copy already lacks Summit.](images/recovery-restore.svg)

## Choose a reset only if needed

**Keep a separate copy of anything you need first.** Both installation resets remove other files in the app storage folder, including settings and caches. They keep the database and settings backup folders. Save logs before proceeding.

| Action | What changes |
|---|---|
| **Clear Caches** | Removes temporary graphics, browser, video, audio and pack data. Keeps settings and the database. Restart. You may need to download videos or extract packs again. |
| **Reset Settings** | Backs up existing preferences, removes settings including graphics choices and restarts. Keeps the database. Recheck custom folders and connections. |
| **Reset App, Keep Database** | Archives the database, keeps it active, clears the rest of the installation data outside backup folders and restarts. |
| **Factory Reset** | Archives the old database and related files if present. Note the archive location. Restart to create an empty database. An archive folder is separate from the verified backup list. |

For example, if the screen went black immediately after changing a graphics setting, first try reversing that setting. If you cannot reach the menu, **Reset Settings** removes the graphics choices while keeping your database. A factory reset would also leave you with an empty library.

Try one relevant action, restart and stop when the problem is fixed. **Manage & Clear Data** starts with [all categories selected](storage.md#clear-only-what-you-intend-to-lose). Deletion is permanent. Avoid it when trying to recover missing data.

![After a graphics change, reset settings and test Dawn. Stop if it works. Factory Reset would start with an empty library.](images/recovery-reset.svg)
