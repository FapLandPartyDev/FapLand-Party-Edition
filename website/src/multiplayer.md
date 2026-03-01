# Host or join multiplayer

Experimental. Check default minimum of 100 playable rounds and playlist-specific requirements. Everyone needs working local content. Solo level gate ignored.

## Connect
1. **Multiplayer › Server**. Select configured server or create endpoint with own Supabase URL and anon key. Save endpoint. Check active server.
2. Choose display name. Depending on the server, join anonymously, register or sign in with email, or link a Discord account with email. Complete browser callback. **Recheck Account**.
3. Connection failure? Verify active endpoint and server availability. Refresh. Keep credentials and invite codes private.

![The guest joins by code. Both players check clips before the host starts Summit.](images/multiplayer-1.svg)

## Host
Choose playlist, lobby name and late-join policy. Create lobby. Keep public listing off for invite-only game. Copy invite privately. **Lobby Control** changes visibility and lock independently. Kick removes player. Ban blocks return. Review **Host Ban List** to unban.

![Host Lobby with playlist selector and visibility choices above Create Lobby.](images/host.png)

## Join
Enter invite code or refresh public list. Running lobby needs late join enabled. **Resolve Missing**. Review suggestions, choose substitutes and save resolutions. Wait for Ready or retry manually. Host selects **START MATCH**.

![Public Lobbies with Refresh and Join Public Lobby.](images/join.png)

## Play and recover
Choose your own [board style and camera](play.md#board-style-and-camera) without changing anyone else’s view. Open **Players** to check who shares your tile. The list closes when you need to choose a route or perk.

Open match view. Check temporary standings, active players and anti-perk feed. Apply own perks. For anti-perk choose item and target. Send directly when offered or use pending queue. Check score and balance. Give up ends participation.

![A disconnected player queues the result and syncs after reconnecting.](images/multiplayer-2.svg)

Reconnect on same server. Use **Retry sync** for pending progress. Check participant-visible history and cached matches. Avoid clearing multiplayer cache until queue empty.
