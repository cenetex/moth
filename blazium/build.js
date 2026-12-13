// Standings use the Scripted API. Signed-in live games use Scripted lobbies.
const fs = require("fs"),
  path = require("path");
const root = path.join(__dirname, ".."),
  out = path.join(root, "dist/blazium/web");

function packedPage() {
  const page = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const meta = 'name="moth:api" content=""';
  if (page.split(meta).length !== 2) throw new Error("expected once: " + meta);
  const board = "https://sapi.blazium.online/v1/8e4a77a7-0bad-4fef-934c-633a855d296d";
  const live = fs.readFileSync(path.join(__dirname, "live.js"), "utf8");
  if (page.split("<script>").length !== 2) throw new Error("expected a single game script");
  return page.replace(meta, `name="moth:board" content="${board}"`)
    .replace("<script>", () => "<script>\n" + live);
}

if (require.main === module) {
  const packed = packedPage();
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "index.html"), packed);
  fs.copyFileSync(path.join(__dirname, "addfiles.yml"), path.join(out, "addfiles.yml"));
  fs.cpSync(path.join(root, "songs"), path.join(out, "songs"), { recursive: true });
}

module.exports = { packedPage };
