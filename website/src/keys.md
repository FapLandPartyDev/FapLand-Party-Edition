# Keyboard and controller shortcuts

Leave text fields first. Use Cmd in place of Ctrl where supported. See **Settings › Help › Keyboard Shortcuts**.

![Settings Help shows shortcut groups for the current build.](images/help.png)

| Context | Keys | Action |
|---|---|---|
| First five seconds | R / hold S | [Open recovery](recovery.md) / enable [Safe Mode](maintain.md#display-and-gameplay) if its shortcut is enabled |
| App | Ctrl+K / M / H / R | Command palette / music / hardware / reconnect Handy |
| App | F11, Ctrl + plus/minus, Ctrl+0 or Ctrl+O | Fullscreen, zoom, reset zoom |
| Controller navigation | Arrows, Enter or Space, Esc or Backspace | Focus, activate, back |
| Controller navigation | Q / E | Left / right bumper |
| Board | Esc | Open **Options** for [board style, camera and Map Zoom](play.md#board-style-and-camera) |
| Game | Space, 1–3, C, Esc | Main action, perk, finish report, options |
| Game | Ctrl+W, R | Manual Handy stop/resume, resync |
| Game | Left bracket, right bracket, backslash | Decrease or increase by 25 ms, reset with backslash. Hold Shift for 1 ms fine steps. |
| Scripted video | Ctrl+Shift+S | [Save the base offset to the active round](sync.md#save-an-offset-during-play) |
| Playlist and map tests | K | Close the playing round without using a skip charge |
| Debug when enabled | I / J / K | Trigger intermediary / end intermediary / finish round |
| Map | V / P / C, 1–9 | Select / place / connect, arm visible tile |
| Map | Hold Space, G, L, 0 | Pan, grid, layout, reset camera |
| Map | X, Delete or Backspace, Esc | Delete selection, cancel with Esc |
| Map and converter | Ctrl+Z, Ctrl+Shift+Z, Ctrl+S | Undo, redo, save. Map also accepts Ctrl+Y. |

## Play with a controller

Enable **Settings › Experimental › Controller Support**. Use the D-pad or left stick to move focus, **A** to activate and **B** to go back. Fapland uses Xbox-style button names. Check the prompts when the screen changes.

![Use the left stick or D-pad to move, A to select and B to go back in menus. Start sits near the center.](images/controller-layout.svg)

| Screen | Controls |
|---|---|
| Board | **A** uses the highlighted action. When two actions are available, use **LB** or **RB** to switch. **X** opens inventory. **Start** opens Options. |
| Fork | Focus a route and press **A**. **X** and **Y** can choose the first and second routes directly. Check the price first. |
| Perk offer | Move left or right to highlight a perk. **Y** selects it. **X** skips the offer. |
| Video | **X** opens the finish report. **Y** pauses if a pause is available. **Start** opens Options. If the toolbar is hidden, the first press wakes it. |
| Final outcome | Read the two choices before pressing **X** or **Y**. These buttons now submit an outcome. |

![X opens inventory on the board, skips a perk offer and opens the finish report during video.](images/controller-context.svg)

On the board, **Y** can stop or resume a connected Handy. Check the active screen before pressing it. If focus is on a menu button, **A** activates that button. Close the menu to return to play.

## Converter

![Press I and O to mark a clip, Enter to create it and Ctrl+S to save.](images/keys-1.svg)

Press **?** and type a key or action, such as **trim** or **Ctrl+S**. Press **?** again or **Esc** to close the guide. On a Mac use **Cmd** for **Ctrl** and **Option** for **Alt**.

![The Cut guide in Alpine Echo filtered to trim commands](images/alpine-keys.png)

| Keys | Action |
|---|---|
| Ctrl+F / Ctrl+Shift+F | Find library rounds or search this edit |
| Up / Down, Page Up / Page Down, Enter in Find rounds | Move by result or page, open the selected result |
| 4 / 5 / 6 | Open Cut, Trim or Script |
| Alt+1 through Alt+5 | Open Round, Hero, Detect, Source or History |
| F6 / Shift+F6 | Focus the next or previous editor region |
| F2 / Shift+F2 | Edit the round or hero name |
| G, then Enter | Seek to seconds or mm:ss.mmm |
| Space, Left / Right, Shift+Left / Right | Play or pause, seek 1 s, seek 5 s |
| J / L, Shift+J / Shift+L | Step one frame, decrease or increase playback speed |
| Shift+M, F, V | Mute, toggle the full viewer, skip cuts during normal preview |
| Esc in the full viewer | Return to the timeline |
| Space at a round’s end with Pause at end on | Replay the selected round |
| Up / Down, X | Previous or next script point, toggle snapping |
| + or =, minus, 0, Z, R | Zoom in, zoom out, reset, fit source, random seek |
| I, O, Shift+I, Shift+O | Set In or Out, jump to In or Out |
| Enter, C, Esc | Create a round, cut the marked range, clear marks or selection |
| Shift+C | Cut the marked range out of the selected round and add it as an invasion (Interjection) on the next lane |
| 1 / 2 / 3 | Normal / Interjection / Cum |
| N, Shift+N, P | Next round, previous round, select at playhead |
| B, Shift+P | Toggle overlap, cycle rounds at playhead |
| Home / End, Ctrl+Home / Ctrl+End | Jump to round edges, jump to source edges |
| S or [, E or ] | Move round start or end to playhead |
| Comma / period, with Shift for start | Move end earlier or later by 100 ms. In Trim, move the cut edge by one frame |
| Page Up / Page Down | Open previous or next cut in Trim |
| Shift+Space, Shift+V, Shift+Delete | Loop join, compare sides, restore range in Trim |
| Ctrl/Cmd-click a round or lane | Add or remove a round from the selection |
| K, M, Delete or Backspace | Split, merge selected rounds or merge with next, remove selected rounds outside Trim |
| A, Alt+T, T, Shift+A | Detect, focus target count, detect by count, apply |
| Alt+D, Alt+Shift+D, Alt+Shift+T | Detect adaptively and apply, detect three-minute pauses and apply, trim existing rounds to script actions |
| Alt+S, Shift+G | Attach local script, search for a script |
| Alt+Left / Right, Alt+U, Alt+W | Previous or next unconverted round, Sources, playlist workshop |
| Ctrl+Z, Ctrl+Shift+Z | Undo, redo |
| Ctrl+S, Ctrl+Shift+S | Save rounds, export a draft backup |

![I and O mark five seconds. Enter creates a round from those seconds. C excludes them from the selected round.](images/keys-cut.svg)

When a button has keyboard focus, Enter or Space activates it. Use Esc to leave a field. In a time field, Esc cancels the value you typed. Name changes update as you type. In Target Count, Enter runs detection.

![Cut example. Mark with I and O. Press C to remove the marked gap from Lake.](images/alpine-cut.png)
