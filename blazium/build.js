// Blazium verifies moth.ratimics.com as an outbound host for the web pack,
// so the browser player shares live Worlds and verified boards with Fly and itch.io.
const fs = require("fs"),
  path = require("path");
const root = path.join(__dirname, ".."),
  out = path.join(root, "dist/blazium/web");

function packedPage() {
  const page = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const meta = 'name="moth:api" content=""';
  if (page.split(meta).length !== 2) throw new Error("expected once: " + meta);
  // Blazium disallows external URLs even in unused bibliographic metadata.
  const packed = page.replace(/, url2?: "https?:\/\/[^"\n]+"/g, "");
  return packed.replace(meta, 'name="moth:api" content="https://moth.ratimics.com/api"');
}

if (require.main === module) {
  const packed = packedPage();
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "index.html"), packed);
  fs.copyFileSync(path.join(__dirname, "addfiles.yml"), path.join(out, "addfiles.yml"));
  for (const dir of ["songs", "plates"]) fs.cpSync(path.join(root, dir), path.join(out, dir), { recursive: true });
}

module.exports = { packedPage };
