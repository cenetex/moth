// Blazium uses hosted routes for standings and one-moth World rounds. Live rooms need Fly.
const fs = require("fs"),
  path = require("path");
const root = path.join(__dirname, ".."),
  out = path.join(root, "dist/blazium/web");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const page = fs.readFileSync(path.join(root, "index.html"), "utf8");
const meta = 'name="moth:api" content=""';
if (page.split(meta).length !== 2) throw new Error("expected once: " + meta);
const board = "https://sapi.blazium.online/v1/8e4a77a7-0bad-4fef-934c-633a855d296d";
fs.writeFileSync(path.join(out, "index.html"), page.replace(meta, `name="moth:board" content="${board}"`));
fs.copyFileSync(path.join(__dirname, "addfiles.yml"), path.join(out, "addfiles.yml"));
fs.cpSync(path.join(root, "songs"), path.join(out, "songs"), { recursive: true });
