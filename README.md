# Moth

A moth, a black hole, and one button.

[![Moth](docs/cover.jpg)](https://moth-lanterns.fly.dev/)

Play free on [Fly](https://moth-lanterns.fly.dev/), [itch.io](https://ratimics.itch.io/moth) or [Blazium](https://ratimics.blazium.games/moth).

## How to play

Tap, click or press space to launch straight into the global daily sky. Tap again to leap from star to star.

- Land dead centre to grow your combo.
- Fly close to the black hole and stars are worth two or three times as much.
- Fall in and you bounce out, but each bounce costs more points than the last.
- Each new zone banks a free bounce, up to two. They light the rings round the hole.
- Tap just before or after a bounce for a boost.
- Each small black hole has one free bounce, shared by all moths. Its mint ring goes out when used. Later hits use banked bounces or points. You can boost on any hit.
- An ember explodes when its fuse runs out or the big hole swallows it. The blast tosses off riders and lights nearby embers, which can set off a chain reaction.
- Reach zone 2 to start the music. Each deeper zone adds a song. Press M to turn the music off.
- Falling stars nudge each other apart. Watch for clear space around constellation lines and pairs of stars that orbit together.
- Light the twelve signs of the zodiac, star by star.
- Hit the centre of a new star in the sign. When a gold arrow points to the next star, tap to boost straight to it. Time another tap at each star to keep going.
- Each sign you finish makes every star worth more, until you pay for a bounce.

## Moth and Worlds

After a flight, tap **Moth** or **Worlds**. You can also switch with the left and right arrow keys and press space to play.

**Moth** shows the four highest solo scores worldwide. Each player keeps one place for their best verified flight across all daily skies under the current rules. You can see your own best and rank below the four leaders. Everyone gets the same sky each day and races ghosts from that day.

**Worlds** lets you pick a sky with the chevrons or the up and down keys. Each has a top ten with one personal best per moth. A place on the board stays with your score. A place in the sky opens as soon as you leave. Browsing takes no place.

You enter in a glowing cocoon. Another moth can jump onto it to wake you, or the black hole wakes you when you reach it. After a flight you can wake the same way and try again. If you stay idle through a flight, your cocoon drifts back into the hole and you return to the menu. Tap to rejoin, pick another World or switch to Moth for solo play.

Each moth earns its own points and pays its own bounce costs. The server verifies the flight. World scores count only in that World.

- On Fly and itch.io, up to eight moths fly together. Join at any point.
- On Blazium, signed-in players with a license can fly together in a separate [Scripted lobby](blazium/LOBBIES.md) for up to four moths. These live flights are unranked. Guests fly solo for the selected World’s board. When the score service is offline, guests can still practice.

### Friends rooms

The sky follows the lowest moth still flying. Everyone shares the score, the rising bounce cost (1, 3, 5, …) and the bank of free bounces. Each moth keeps its own combo and sign multiplier. When a moth lands on an occupied star, it knocks the other moth off. Tap within 34 steps (just over half a second) of being knocked off for a boost.

When the shared score cannot cover the toll, the hole swallows that moth. Catch the star marked with a cross in its colour to revive it. If the revive star disappears or the moth falls in again, a new one appears.

Open [a room link](https://moth-lanterns.fly.dev/?world=lanterns) with `?world=name` to join or create an unranked room. The **Friends** list appears inside these rooms. Press Escape to return to global play. Live rooms appear first, followed by the others in level order. The coloured dots count stars eaten by the hole. The server saves those counts and levels in `worlds.json` and returns the counts in `/api/worlds` as `stats`.

Tap your room’s row to lock it. Share the four-digit PIN with friends. They can use the number pad or open `?world=name&pin=1234`. Only the player who set the PIN can unlock the room. The lock clears when that player leaves.

![Playing Moth](docs/play.jpg)

## Run it

You need [Node.js](https://nodejs.org) 24. There is nothing to install.

```bash
npm start
```

Then open <http://localhost:8080>.

| Command | What it does |
| --- | --- |
| `npm start` | Runs the game and the leaderboard |
| `npm run check` | Checks physics, replays, leaderboard controls, World entry, cocoons and personal records |
| `npm run blazium` | Builds the Blazium version in `dist/blazium/web` |

## How it works

- [index.html](index.html) is the whole game: rules, drawing and sound, with no libraries.
- [server.js](server.js) serves the game, verifies scores, tracks active moths and runs live rooms.
- [songs](songs) holds the music, made with Suno.
- [blazium](blazium) builds the plain page for Blazium.

The server does not trust scores. The game sends a list of taps, and the server plays the run again with the same code to work out the score. So the game must give the same result on every device.

If you change only public World rules, raise `WORLD_SIM` and the matching server check. For changes to solo or Friends rules, raise `SIM` in `index.html`. That starts a new leaderboard, because old taps no longer fit the new rules.

## Release

Keep the server and both browser packs on the same simulation version. Run `npm run check` and `npm run blazium` first. Run `lua blazium/check-routes.lua` and `lua blazium/check-lobby.lua` to check the hosted routes and lobby callbacks offline.

1. Run `fly deploy` for the game and score server.
2. Update the itch.io browser pack with the same game and the Fly API address.
3. Push a version tag such as `v1.0.20`. GitHub checks the game, publishes the Blazium routes `/board`, `/score` and `/seat` from `blazium/sapi`, uploads the browser pack, then publishes the Scripted lobby pack. In the owner dashboard, enable Scripted API with anonymous calls and set the [lobby mode](blazium/LOBBIES.md) to Scripted. Promote the pack to Stable and select it in the browser player.

Blazium submits daily personal bests and completed single-player World flights for verification. If the score service is unavailable, the Moth tab shows local flights. With browser storage available, reloading retries today’s unverified solo best.

## Licence

The code is [MIT](LICENSE). The [songs](songs) were made with Suno and are covered by [Suno's terms](https://suno.com/terms) instead.
