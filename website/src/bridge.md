# Connect RustyFunPlayer or MultiFunPlayer

Use RustyFunPlayer on Linux or MultiFunPlayer on Windows. Fapland plays the video and sends its timing and scripts to the external player. The player maps that information to your device. If you already use a [direct connection](devices.md), you can play without a bridge.

1. **Settings › Hardware & Sync › MultiFunPlayer › Enable bridge**. Note port.
2. In RustyFunPlayer accept experimental Funlink offer. To connect manually, add **OFS** media source in player. Connect to `ws://127.0.0.1:8080/ofs`. Substitute configured port.
3. Confirm **Connected players** above zero. Incoming connection adds device automatically. Listening alone does not activate hardware.
4. Configure external output, axis mappings, ranges and limits in player. For TCode choose appropriate serial or network output there.
5. Preview scripted round in Installed Rounds. Test pause, seek and resume. Converter preview does not drive bridge.

![Fapland sends timing and scripts to the OFS player. The player controls device output.](images/bridge-1.svg)

**What does Connected players count?** It counts player connections. A value of 1 means a player reached Fapland. Check that player’s output settings separately to see whether it has connected to your hardware.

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

The bridge also forwards `suck`, `vib`, `L1`, `L2`, `R0`–`R2`, `A0`–`A2`. Valid JSON needs `actions` array. L0 belongs to primary. Remote scripts lack sibling discovery. Map suffixes in player. Missing axes clear on media change. Use axis links or motion providers for generated motion.

![Summit.funscript drives L0. The roll and pitch files sit beside it.](images/axes.svg)

## Fix surprises
- If no players connect, check port in both apps, local host and OFS connection. Discovery alone insufficient. Fresh connection can reactivate disconnected entry.
- If the offset doubles, reset the player offset first. Fapland positive offset advances script, negative delays. Applies live to all forwarded axes. Player calibration adds separately.
- If motion continues during pause, disable **Update motion providers when paused** in player. Check auto-home. Playback pause does not disconnect output.
- Start playback in Fapland. The external play button has no effect. Bridge reports paused on buffering, seeking, manual stop or renderer silence over one second.
- After migration, older TCode devices share one MultiFunPlayer entry. First range and offset retained. Reconnect OFS output.

![Working bridge example. Port 8080, one connected player.](images/bridge.png)
