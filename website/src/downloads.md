# Manage torrent, MEGA and PixelDrain sources

**Settings › Sources & Library › Torrent & MEGA Acquisition**. Use only material authorized for download and redistribution. Torrent peers can see network address.

Add MEGA or PixelDrain links through source controls where available. During package import, inspect proposed downloads and total size. Deselect unwanted files or defer downloads.

1. Choose download folder. Enable torrent support for torrents. Set concurrent downloads, upload/download limits, seed ratio and seed hours.
2. **Add Source** or **Open .torrent**. Refresh catalog. Filter video files. Select needed files. **Download Selected**. Choose whether completed videos join library.
3. Monitor jobs. Pause, resume, retry failures or cancel. Removing job and unlinking source serve different purposes. Check existing mappings before deleting source.

![Only Dawn and Lake are selected for download.](images/downloads-1.svg)

## Match existing library
Open **Installed Rounds › Link sources**. Choose heroes and standalone rounds. Compare source filenames. Filter by link status. Inspect confident suggestions. For identical names across sources choose manually. Keep correct mappings. Apply reviewed links.

Templates missing media? Refresh catalog, retry auto-link or attach local copy. For exports review **Include Shareable Download Sources** separately. Links can disclose private access. [Export checklist](share.md).

![Dawn has one match. Choose between two editions of Lake. Leave Peak unlinked.](images/matching.svg)

## Stop a job or remove files

Open **Downloads** under **Torrent & MEGA Acquisition**. Check the source and selected files first. Two jobs can refer to the same file.

| Goal | Action |
|---|---|
| Continue later | **Pause** the job, then **Resume** when ready. |
| Stop the transfer | **Cancel** the job. Check the download folder for partial files. |
| Remove the job from the list | **Remove Job** cancels the job and removes its entry. Downloaded files remain. |
| Free disk space | **Remove Data** deletes that job’s selected files and detaches affected media. Check other rounds that use those files first. |
| Stop using a source | Under **Sources**, choose **Disable** to keep the entry. **Delete** removes the source and keeps downloaded files. If prompted to detach round mappings, cancel unless you want to lose those links. |

![A completed job contains Dawn and Lake. Remove Job keeps both videos. Remove Data deletes both.](images/download-choices.svg)

After changing a source, preview one affected round. If a link is missing, [match the source again](#match-existing-library) or attach a local copy.
