# Commander Keen 3D — Marooned on Mars

A fan-made 3D remake of Commander Keen: Episode One, built with three.js.

Eight-year-old genius Billy Blaze has crash-landed on Mars. The sneaky
Vorticons stole four parts of his ship — the JOYSTICK, BATTERY, VACUUM
CLEANER and FUEL FLASK. Grab your pogo stick and neural ray gun, get them
back, and blast off home.

## Play

Double-click **PLAY.bat** (needs Node.js) — it starts a tiny local web
server on port 8321 and opens the game in your browser.

Or serve the folder with anything else, e.g. `python -m http.server 8321`.
Opening index.html directly from disk won't work — browsers block ES
modules on file:// pages.

## Controls

| Key | Action |
|---|---|
| WASD | Move |
| Mouse | Look |
| Space | Jump / pogo bounce (hold = higher) |
| Q | Toggle pogo stick |
| Click | Fire ray gun |
| P | Wrist computer (pause menu) |

Yorps shove you around. Gargs flatten you. Don't fall off Mars.
