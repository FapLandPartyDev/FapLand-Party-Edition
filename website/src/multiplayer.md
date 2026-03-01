# Host or join multiplayer

Experimental. Check default minimum of 100 playable rounds and playlist-specific requirements. Everyone needs working local content. Solo level gate ignored.

## Connect
1. **Multiplayer › Server**. Select configured server or create endpoint with own Supabase URL and anon key. Save endpoint. Check active server.
2. Choose display name. Depending on the server, join anonymously, register or sign in with email, or link a Discord account with email. Complete browser callback. **Recheck Account**.
3. Connection failure? Verify active endpoint and server availability. Refresh. Keep credentials and invite codes private.

![The guest joins by code. Both players check clips before the host starts Summit.](images/multiplayer-1.svg)

## Host
Choose playlist, lobby name and late-join policy. Create lobby. Keep public listing off for invite-only game. Copy invite privately. [Control access](#control-access-to-a-lobby) with visibility, locks and bans.

![Host Lobby with playlist selector and visibility choices above Create Lobby.](images/host.png)

## Join
Enter invite code or refresh public list. Running lobby needs late join enabled. **Resolve Missing**. Review suggestions, choose substitutes and save resolutions. Wait for Ready or retry manually. Host selects **START MATCH**.

![Public Lobbies with Refresh and Join Public Lobby.](images/join.png)

## Review matches before starting

1. In the lobby, check **Remaining missing**. Choose **Resolve Missing** if it is above zero. Even with zero missing, **Review Auto-Resolve** lets you check suggested matches.
2. Compare **Current Choice** with the requested round. Select **Choose Different** and search by title, author or type. **Same Type Only** narrows the library list. Switch to **All Types** to look for a misclassified entry. Check the type before using it.
3. **Use Suggested** returns to the proposed choice. **Clear** leaves that entry unresolved. Check the remaining count again, then **Save Resolutions**.
4. In a waiting lobby, Fapland tries to mark you ready once nothing is missing. If that fails, choose **Ready (Manual Retry)**. The host can then start the match.

![Lake has an automatic suggestion from the wrong author. Choose the correct Lake and save with zero missing.](images/lobby-match.svg)

## Control access to a lobby

**Advertise on Public List** makes an open, joinable lobby discoverable. Hide it to require an invite code. Lock it to stop new joins even with a code. **Allow late join** controls whether someone can enter after the match starts.

Use **Lobby Controls** while waiting or **Open Lobby Control** during a match. **Kick** removes a player. **Ban** can block a user or device across lobbies you host. In **Host Ban List**, check **Active Bans** and choose **Unban** to lift a restriction.

![Summit is private and unlocked for invited players. Lock it once the group is complete.](images/lobby-access.svg)

## Play and recover
Choose your own [board style and camera](play.md#board-style-and-camera) without changing anyone else’s view. Open **Players** to check who shares your tile. The list closes when you need to choose a route or perk.

Open match view. Check temporary standings, active players and anti-perk feed. Apply own perks. For anti-perk choose item and target. Send directly when offered or use pending queue. Check score and balance. Give up ends participation.

![A disconnected player queues the result and syncs after reconnecting.](images/multiplayer-2.svg)

Reconnect on same server. Use **Retry sync** for pending progress. Check [temporary and final results](progress.md#check-a-multiplayer-result). Avoid clearing multiplayer cache until queue empty.
