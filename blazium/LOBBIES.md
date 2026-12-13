# Live Worlds on Blazium

See [issue #73](https://github.com/cenetex/moth/issues/73) for the open admission and score service problems.

Scripted lobbies are for signed-in players with a game license. Each room fits four moths. Guests and games configured for Relay keep the single-player path. The [Blazium Web SDK](https://docs.blazium.games/docs/web-sdk) requires sign-in for lobby credentials. The [browser player](https://docs.blazium.games/docs/web-player) limits the HTML pack to Blazium services.

These rooms are separate from Fly and itch.io. Live Blazium flights are **unranked**. The lobby orders inputs but does not replay the physics to verify scores. It never calls the score service or accepts a client score. A Scripted API outage can affect the leaderboard while the lobby still works.

## Enable live play

A version tag publishes the score routes, uploads the browser build and publishes the Scripted lobby pack. The project owner must switch the lobby to Scripted in the dashboard. Deploy keys cannot enable it (Blazium error 4033). A manual run on main defaults to a read-only status check. If the pack appears in Recent packs but Next load checksum is empty, first save both Enable lobbies and Scripted mode. Then run `gh workflow run blazium.yml --ref main -f publish_lobby=true` to test and republish only the lobby. Compare the next load checksum to the published checksum and check lobby activity after a player joins. The following commands also work with a local deploy key.

1. Include the Worlds client with `window.mothLive` support and build the web pack with `npm run blazium`. The build inlines `live.js` and leaves the SDK to the browser host.
2. Use the [Blazium CLI](https://docs.blazium.games/docs/cli/reference/lobby) with the game's deploy key. From the repository root, check the current settings and publish only the lobby directory.

   ```sh
   chauffeur lobby status
   chauffeur lobby publish --dir blazium/lobby --type scripted
   chauffeur lobby status
   ```

3. Enable Scripted mode in the owner dashboard. Check the active pack checksum and select the matching web build in the browser player. Reload the game in a new play session. The SDK should report `lobby.config` with `enabled: true` and `type: "scripted"`. Leave TURN off.
4. Use two licensed accounts in separate browsers. Enter the same World, one after the other. Confirm that both show two moths, taps reach both screens, and the later arrival starts in a cocoon. Close the first tab. Check that the other moth keeps flying and the vacant slot can be reused. Check a guest session separately.
5. To restore Moth's previous Relay configuration, select Relay with TURN off in the dashboard and reload the browser player.

## Protocol

- The SDK provides an audience-scoped token for the admission API. A separate ticket opens each lobby socket. The [official client](https://github.com/blazium-games/games_plugin/blob/master/addons/blazium_games/blazium_lobby.gd) uses an untargeted join for listing, then obtains admission for the chosen room or creates one. The name includes both simulation versions and the World name.
- The [Scripted lobby](https://docs.blazium.games/docs/scriptable/scripted-lobby-scripting) uses its clock and derives each slot from the authenticated peer. Gameplay broadcasts carry slot numbers, generic moth names and input events. Player IDs stay out of public game data.
- `sync` returns the seat, start time, server time, names and event count. `history` returns up to 128 events per reply. The browser buffers newer broadcasts while it reads this history. A sequence gap that lasts three seconds ends the connection so the player can rejoin with a consistent sky.
- The lobby frees a slot on departure. A connection silent for 15 seconds can be removed even if the browser failed to close cleanly. The gameplay simulation handles idle moths separately.
- Late joins stop after 72,000 steps to bound the cost of replay. Active moths continue. A room closes when its log reaches 12,000 events, including space for the four final departures. No seat or log survives the room.

## Offline checks

```sh
node blazium/check-live.js
lua blazium/check-lobby.lua
```

The JavaScript check uses a mock SDK, admission service and lobby socket. The Lua check runs the real callbacks with a fake clock and peers. It also runs under Fengari. A live two-account test covers the platform's actual admission and event delivery.
