# Moth

A moth, a black hole, and one button.

[![Moth](docs/cover.jpg)](https://moth-lanterns.fly.dev/)

**Play free in your browser:** [moth-lanterns.fly.dev](https://moth-lanterns.fly.dev/) or [itch.io](https://ratimics.itch.io/moth). [Blazium](https://ratimics.blazium.games/moth) shares the daily board and ghosts through the Blazium Scripted API. Worlds need a direct connection to Fly, so play them on Fly or itch.io.

## How to play

Tap, click or press space to leap from star to star.

- Land dead centre to grow your combo.
- Fly close to the black hole and stars are worth two or three times as much.
- Fall in and you bounce out, but each bounce costs more points than the last.
- Each new zone banks a free bounce, up to two. They light the rings round the hole.
- Tap just before or after a bounce for a boost.
- Each small black hole has one free bounce, shared by all moths. Its mint ring goes out when used. Later hits use banked bounces or points. You can boost on any hit.
- An ember explodes when its fuse runs out or the big hole swallows it. The blast tosses off riders and lights nearby embers, which can set off a chain reaction.
- Reach zone 2 to start the music. Each deeper zone adds a song. Press M to turn the music off.
- Light the twelve signs of the zodiac, star by star.
- Each sign you finish makes every star worth more, until you pay for a bounce.
- Worlds: add `?world=name` to the address. Everyone playing that world at the same time flies in one sky. The first tap starts a round after a short countdown; anyone who comes during it joins, and later arrivals watch until the next round. While you watch, or once your moth is down, the worlds list shows so you can leave. A page from an older version is told to reload. The sky falls by the lowest moth still flying. A moth that catches a star another moth is on knocks that moth off; if the knocked moth taps within about half a second (34 steps at 60 a second), it gets a BOOST. With two or more moths, the score belongs to the hole: every catch adds to one shared score, every bounce by any moth pays the same rising toll (1, 3, 5, … for the round), the banked free bounces are shared, and a moth is swallowed when the shared score can't pay. Combo and sign multiplier stay with each moth. A swallowed moth leaves a revive in the sky, a star with a cross in its colour; a moth that catches it brings it back on the same star. If the revive or the moth is lost again, a new one comes. A world's level is the best shared score a round in it has made, played again by the server from the round's taps; it colours the world's name like a score. World runs do not go on the board. Each moth shows its player's board name. Off the sky, under the title, a list shows every world the server knows: live ones first, then the rest by level. Each row has the world's name in its level colour, how many moths are in it out of 8, a lock if it is locked, and small coloured dots counting the stars its hole has eaten, by kind (plain, drift, twin, pulsar, fade, sign, revive). The server counts these when it plays each round again, and keeps them with the level in `worlds.json`; `/api/worlds` gives them as `stats`. Tap a row to fly in that world; the button under it makes a new world. In a world, tap its own row to lock it: the server gives you a 4-digit PIN to share, shown in the row and at the bottom of the screen, and only you can unlock it. A locked world lets no one in without the PIN; they tap it in on a number pad (digit keys work too), or open `?world=name&pin=1234`. The lock lives in memory only, and goes when the moth that locked it leaves; the PIN is never logged or listed. The list lets itch.io players reach worlds without an address bar. With a score server configured, the Blazium integration also gives each world a relay lobby named `moth:<world>` (up to 4), which shows Blazium names and lists Moth lobbies in the worlds list. Blazium's lobby API doesn't answer the game's frame yet, so the frame gets its ticket through `/api/blazium/admit`. That proxy is one block in `server.js` and one in `index.html`, ready to remove.

Everyone gets the same sky each day. You can race the ghosts of the best flights.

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
| `npm run check` | Plays test runs and checks their scores |
| `npm run blazium` | Builds the Blazium version in `dist/blazium/web` |

## How it works

- [index.html](index.html) is the whole game: rules, drawing and sound, with no libraries.
- [server.js](server.js) serves the game and keeps the daily leaderboard.
- [songs](songs) holds the music, made with Suno.
- [blazium](blazium) builds the plain page for Blazium.

The server does not trust scores. The game sends a list of taps, and the server plays the run again with the same code to work out the score. So the game must give the same result on every device.

If you change the rules, raise `SIM` in `index.html`. That starts a new leaderboard, because old taps no longer fit the new rules.

## Release

- **Web:** run `fly deploy`.
- **Blazium:** push a tag such as `v1.0.4`. GitHub checks the game, publishes the two routes in `blazium/sapi` and uploads the browser pack. Enable Scripted API with anonymous calls for the game. The pack sends daily personal bests to Fly for replay through Blazium. If the board is unavailable it shows your five best local flights. Then, on Blazium, promote it to Stable and choose it in the browser player.

## Licence

The code is [MIT](LICENSE). The [songs](songs) were made with Suno and are covered by [Suno's terms](https://suno.com/terms) instead.
