# Connect RustyFunPlayer or MultiFunPlayer

Use RustyFunPlayer on Linux or MultiFunPlayer on Windows. External player owns device output. Fapland owns playback.

1. **Settings › Hardware & Sync › MultiFunPlayer › Enable bridge**. Note port.
2. In RustyFunPlayer accept experimental Funlink offer. Manual alternative — add **OFS** media source in player. Connect to `ws://127.0.0.1:8080/ofs`. Substitute configured port.
3. Confirm **Connected players** above zero. Incoming connection adds device automatically. Listening alone does not activate hardware.
4. Configure external output, axis mappings, ranges and limits in player. For TCode choose appropriate serial or network output there.
5. Preview scripted round in Installed Rounds. Test pause, seek and resume. Converter preview does not drive bridge.

![Control direction · local OFS — Fapland · Clock and scripts, OFS player · Axes and limits, Output · Device](images/bridge-1.svg)

## Add axes
Keep siblings next to primary local script. Example folder below.

```text
Summit.funscript
Summit.roll.funscript
Summit.pitch.funscript
Summit.twist.funscript
Summit.surge.funscript
Summit.sway.funscript
```

Also forwarded — `suck`, `vib`, `L1`, `L2`, `R0`–`R2`, `A0`–`A2`. Valid JSON needs `actions` array. L0 belongs to primary. Remote scripts lack sibling discovery. Map suffixes in player. Missing axes clear on media change. Use axis links or motion providers for generated motion.

![Primary · Summit.funscript → L0. Sibling · Summit.roll.funscript → Roll axis. Sibling · Summit.pitch.funscript → Pitch axis](images/axes.svg)

## Fix surprises
- Zero clients — check port in both apps, local host and OFS connection. Discovery alone insufficient. Fresh connection can reactivate disconnected entry.
- Offset doubles — reset player offset first. Fapland positive offset advances script, negative delays. Applies live to all forwarded axes. Player calibration adds separately.
- Pause leaves motion — disable **Update motion providers when paused** in player. Check auto-home. Playback pause does not disconnect output.
- External play button ignored — use Fapland. Bridge reports paused on buffering, seeking, manual stop or renderer silence over one second.
- Old TCode device missing — migrated entries share one MultiFunPlayer entry. First range and offset retained. Reconnect OFS output.

![Working bridge example. Port 8080, one connected player.](images/bridge.png)
