# Software and file compatibility

| Software | Connection | Check |
|---|---|---|
| Windows / Linux | Installer / AppImage | Desktop build. Features vary by release. |
| [RustyFunPlayer](bridge.md) | Funlink discovery or OFS | Local WebSocket. Confirm player count. |
| [MultiFunPlayer](bridge.md) | OFS | Player owns serial, UDP or other configured output. |
| [TheHandy](devices.md) | Direct connection key | Firmware 4+. App credentials required. |
| [Intiface Central](devices.md) | Buttplug WebSocket | 3.0+. Position or vibration. Device guide examples include Solace Pro and Edge 2. |
| [Stash](stash.md) | Server URL, optional API key | Test source. Check tags and script policy. |
| [EroScripts](web.md) | Integrated login | Forum attachments. External login separate. |
| yt-dlp | Supported trusted sites | Check binary source and site availability. |
| FFmpeg / FFprobe | Decode, probe, preview, export | Check program versions and file health. |
| Rule34, Gelbooru, Danbooru | Booru media | Search prompt and cache in Settings. |
| [Torrent, MEGA, PixelDrain](downloads.md) | Download catalogs | Review selected files, size and source links. |
| [Supabase / Discord](multiplayer.md) | Multiplayer server / optional login | Match server auth policy. |
| [AI clients](ai.md) | MCP Streamable HTTP or stdio bridge | Local access. Image support for visual tools. |

![Three independent ports · defaults — 12345 · Intiface WebSocket, 8080 · OFS WebSocket, 32123 · MCP HTTP](images/compatibility-1.svg)

## File types
| Input | Meaning |
|---|---|
| `.round` / `.hero` | One round / grouped sections. Check referenced assets. |
| `.fplay` | Playlist definition. Resolve content locally. |
| `.fpack` | Extractable package. Contents depend on export options. |
| `.funscript` | Motion data. Attach to video. Sibling suffixes select axes. |
| `.torrent` | Catalog for file selection. |
| Folder | Scan for supported content. |

Recognized video extensions — 3g2, 3gp, asf, avi, divx, f4v, flv, hevc, h265, m2ts, m2v, m4v, mkv, mov, mp4, mpeg, mpg, mts, mxf, ogm, ogv, rm, rmvb, ts, vob, webm, wmv, xvid.

Extension permits import. Codec and hardware decide direct playback. Conversion can use NVENC, AMF, Quick Sync or Linux VA-API with CPU fallback.

Map backgrounds — PNG, JPG, JPEG, WebP, GIF, AVIF, BMP, SVG, MP4, WebM, MOV, M4V, MKV.

![Summit.fplay · Playlist Workshop → Import board. Summit.fpack · Installed Rounds → Import File. Dawn.funscript · Install From Web → Select Local Funscript](images/formats.svg)
