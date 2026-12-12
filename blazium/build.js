// Blazium custom web packs cannot contact Fly. Leave the score server empty for solo play.
const fs = require("fs"),
  path = require("path");
const root = path.join(__dirname, ".."),
  out = path.join(root, "dist/blazium/web");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const page = fs.readFileSync(path.join(root, "index.html"), "utf8");
const meta = 'name="moth:api" content=""';
if (page.split(meta).length !== 2) throw new Error("expected once: " + meta);
fs.writeFileSync(path.join(out, "index.html"), page);
fs.copyFileSync(path.join(__dirname, "addfiles.yml"), path.join(out, "addfiles.yml"));
fs.cpSync(path.join(root, "songs"), path.join(out, "songs"), { recursive: true });
