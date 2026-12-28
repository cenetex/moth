# Moth

A moth, a black hole, and one button. Leap between falling stars, light the twelve signs of the zodiac and see how long you can stay above the hole.

[![Play Moth](docs/cover.jpg)](https://moth-lanterns.fly.dev/)

**[Play on Fly](https://moth-lanterns.fly.dev/) · [Play on itch.io](https://ratimics.itch.io/moth) · [Play on Blazium](https://ratimics.blazium.games/moth) · [Play on Bitrir](https://games.bitrir.com/en/game/moth)**

Fly and itch.io share scores and Friends rooms. For multiplayer and verified scores, use either of those while [Blazium issue #73](https://github.com/cenetex/moth/issues/73) is open. Blazium saves solo bests on your device when browser storage is available. Reloading retries today’s unverified best. Bitrir hosts a community adaptation of Moth.

## How to play

Tap, click, or press **Space** or **Enter** to launch. Your moth circles the star it lands on. Time the next leap to catch another star. Faint dots trace your launch. A warm crescent on a star’s rim shows where a tap now is likely to land. Moving stars can still slip away.

- Land dead centre to build a combo. Stars near the black hole are worth double or triple points.
- Follow the gold arrow after a centred landing on a new constellation star. Tap at each star to chain boosts. Finishing a sign raises your multiplier until you pay for a bounce.
- Bounce out of the hole for 1, 3, 5, … points. Tap just before or after impact for a boost. New zones bank up to two free bounces, shown by rings around the hole.
- Each small black hole offers one free bounce shared by everyone. Its mint ring goes dark when used.
- Watch an ember’s fuse. When it runs out or the big hole swallows the ember, the blast throws off riders and can ignite nearby embers.
- Music starts in zone 2 or on arrival in Jungle. New songs queue behind the current track, even across wormholes and retries. Press **M** to toggle it.
- Moth supports English and Spanish, detected from your browser language (or `?lang=en` / `?lang=es`). Off the sky, tap **EN · ES** in the top-right corner to switch.

![A flight in Moth](docs/play.jpg)

## Choose a flight

**Worlds** is selected when you open Moth. Tap to leap straight into your solo campaign.

| Mode | How to start | How scores work |
| --- | --- | --- |
| Worlds | Tap to continue. Tap a gold star to read the lines you’ve unlocked in its stanza. | Direct hits reveal a line of poetry in Morse. Finish the line to open the wormhole. |
| Solo | Select **Solo** for classic Moth. | Everyone flies the same daily sky. Ghosts reset daily. The global board keeps your best verified flight across days under the same rules. |
| Friends | Select **Friends** to join or create a room, or open a [room link](https://moth-lanterns.fly.dev/?world=lanterns). | The room shares a score, bounce costs and free bounces. Each moth keeps its own combo and sign multiplier. These rounds are unranked. |

### Worlds

**The Lamp and the Moon** is the first chapter. Each of its ten stages holds one line. MOTH and MOON use only plain stars. Moving stars arrive with A LAMP. The whole line starts in Morse, and each letter takes the color of the highest star you used to complete its marks. Replaying can improve that color. The star below each position shows the community best and fills when you match it. A dim outline means no record yet. Online Worlds shares only the stage and ranks for this feature. These are player-reported records, separate from the verified Classic board.

Tap the completed tenth star to read all ten lines on the illustrated **Moth Worlds** title page. Your flight continues straight into level 11, the first of 580 illustrated pages. Each stage spells a sentence from one page in Morse. Where the sentence crosses a page turn, the stage uses a line or clause from that page. Complete the stage and tap its star to read the page. This new order starts a fresh Worlds save. Classic progress stays intact. The book includes shorter poems, quatrains from ʿAṭṭār’s [In the Moth’s Voice](https://ganjoor.net/attar/mokhtarname/bb49), and all sections of Ahlī Shīrāzī’s [The Candle and the Moth](https://ganjoor.net/ahli/shamopar). The 44 sections include all 1,007 couplets in the Ganjoor text. Tap the language pair or press **L** to switch between the English translation and the original on the same page.

After the book, 1,000 original lines follow the moth through an orchard, a harbour, a weaving room and the night sky. Each line is a stage. Each ten-line stanza starts with plain stars.

The selected line glows gold. Use the side arrows to read neighbouring pages and stanzas. Tap the back arrow or press **Escape** to return to your place. **Tap to leap** replays the selected line. On a keyboard, use up and down to select a line and left and right to turn the page while reading.

Land near the centre of a fresh star for a direct hit. A dot takes one hit. A dash takes two direct hits of one color. Each color keeps its own chain. A graze breaks only that color. From lowest to highest the stars are plain, drift, twin, pulsar, fade and constellation. A whole constellation hit head-on counts once. A constellation dash takes two full figures, even with other colors in between. Dots fill first. The current letter expands into stars within the line. Linked stars show a pair.

Tap when your wings spread and glow mint at the top of a leap for one extra push. The last letter opens the wormhole. Keep leaping as the stars fall in. The moth bounces once for free and crosses when it falls back to the rim. The moth and stars burst out together. Tap during the crossing or as you emerge to boost the free bounce.

Completed marks and stages stay in this browser when storage is available. If you fall, tap to retry. Unfinished pairs reset. Press **Escape** or tap the back arrow to return to the title.

<details>
<summary>Read the chapter and its sources</summary>

MOTH<br>
MOON<br>
A LAMP<br>
IT CALLS<br>
I CIRCLE IT<br>
A WING BURNS<br>
THE FLAME ASKS<br>
WHY NOT THE SUN?<br>
WHY NOT THE MOON?<br>
THE MOON CALLS ME HOME

The chapter adapts the questions in Fan Minghe’s [燈蛾賦](poems/fan-minghe.txt) and gives the moth a new ending. The [collection](poems/) also preserves Sadula’s [燈蛾來](poems/sadula.txt), Ṣāʾeb Tabrizi’s [Ghazal 228](poems/saeb-tabrizi.txt), Francesco Beccuti’s [In questa luce nubilosa e breve](poems/francesco-beccuti.txt) and Víctor Balaguer’s [Albada](poems/victor-balaguer.txt). Each file includes the full original text, its source and transcription credits.

Each of the ten works has its own [illustration](plates/), generated for Moth. The bilingual anthology in [index.html](index.html) pairs the historical texts with new AI-assisted English verse translations for Moth. The Morse levels use the English text of the Fine Press edition. The eight shorter works are by [Hélène Swarth](https://fr.wikisource.org/wiki/Octobre_en_fleur/2/016), [Arturo Onofri](https://www.filidaquilone.it/num004vigilante.html), [Valery Bryusov](https://ru.wikisource.org/wiki/Я_—_мотылёк_ночной._Послушно_%28Брюсов%29), [Joaquim Vieira Botelho da Costa](https://pt.wikisource.org/wiki/A_mariposa), [Julius Sturm](https://de.wikisource.org/wiki/Motten), [Francisca Clotilde](https://repositorio.ufc.br/bitstream/riufc/56911/7/2021_dis_cpcastro.pdf#page=71), [Masaoka Shiki](https://www2s.biglobe.ne.jp/~shunsei/shikiku.htm) and [Chen Zhongshi](https://zh.wikisource.org/zh/燈蛾賦（以「人皆曰子智」為韻）). Clotilde’s sonnet reconciles variant readings with [a second transcription](https://anameliamota.blogspot.com/2021/09/francisca-clotilde-sonetos-e-poemas.html). Shiki’s haiku follows his draft. Ahlī’s own count of 1,001 in section 44 is retained.

</details>

### Friends rooms

The camera follows the lowest moth still flying. Land on an occupied star to knock the other moth off. A knocked-off moth has 34 steps (just over half a second) to tap for a boost. If the group cannot pay for a bounce, catch the star marked with a cross in the fallen moth’s colour to revive it.

Open **Friends** inside a room to switch rooms. Live rooms appear first, then the rest by level. Coloured dots count the stars eaten by the hole. Select your room’s row to lock it and share the four-digit PIN or a link like `?world=lanterns&pin=1234`. Only the player who set the PIN can unlock it. The lock clears when they leave. Press **Escape** to return to solo play.

## Run locally

Use [Node.js](https://nodejs.org/) 24. The game and server use built-in modules, so you can start immediately.

```sh
npm start
```

Open <http://localhost:8080/>. To try multiplayer, use two separate browser profiles so each moth has its own player ID. Choose **Friends** and join the same room.

| Setting | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | HTTP and WebSocket port |
| `MOTH_DATA` | `data/` | Daily replays, solo records, previous campaign checkpoints, historical World standings and Friends room history |
| `MOTH_COUNT_MS` | `3000` | Friends round countdown in milliseconds |

Fly mounts the persistent `moth_data` volume at `/data`. Use a separate directory for local experiments. The automated checks use temporary data.

## Check a change

Run these from the repository root. The Blazium build goes to `dist/blazium/web/`. The last two commands use Lua 5.4.

```sh
npm run check
npm run blazium
lua5.4 blazium/check-routes.lua
lua5.4 blazium/check-lobby.lua
```

- [check.js](check.js) covers physics, replays, cocoon revivals, menus, Friends rooms, scores and the packaged Blazium page.
- [check-campaign.js](check-campaign.js) checks all 1,590 stages, apex recovery and classic replay results.
- [check-seats.js](check-seats.js) tests public World entry, version mismatches, idle departures, shared clears, save recovery and persistence.
- [blazium/check-live.js](blazium/check-live.js) tests the browser adapter with a simulated SDK and lobby service. The Lua checks exercise the hosted callbacks offline. Test live admission separately.

## How it works

[index.html](index.html) contains the simulation, drawing, controls and sound. [server.js](server.js) serves the game, handles connections and stores scores. [replay.js](replay.js) runs the same game code in a worker thread to verify solo, hosted World and Friends scores from taps. The solo campaign runs locally. The server still supports older public Worlds clients.

The server reads both simulation versions from `index.html`. Change `SIM` for solo or Friends rule changes that invalidate old replays. This starts a fresh solo board. Change `WORLD_SIM` for public World rule changes. Keep both versions unchanged for visual or documentation edits.

## Release

1. Run the checks above from the commit you intend to ship. Deploy the server with `fly deploy` and check [health](https://moth-lanterns.fly.dev/healthz).
2. For itch.io, package `index.html`, `plates/` and `songs/` at the root of a ZIP. Set the packaged page’s `moth:api` value to `https://moth-lanterns.fly.dev/api`. Select that upload for browser play and hide older downloads so they remain available for rollback.
3. For Blazium, push a new `vX.Y.Z` tag. The [release workflow](.github/workflows/blazium.yml) checks the game, publishes the score routes, uploads the web build and publishes the lobby pack. In the dashboard, enable the Scripted API and anonymous calls for scores. Enable lobbies and select Scripted mode for multiplayer. Promote the version to Stable and select it as the browser player’s full game. Follow the [lobby guide](blazium/LOBBIES.md) to verify the settings and pack.
4. Launch each public build. Check a solo score and join the same World from two players. Confirm that leaving frees a spot and both players can cross the wormhole and resume the unlocked stage.

## Licence

The code uses the [MIT licence](LICENSE). The [songs](songs/README.md) were made with Suno and are covered by [Suno’s terms](https://suno.com/terms); adaptations of Moth are welcome to use them with attribution.
