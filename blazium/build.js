// Makes the Phaser build of Moth for Blazium from the live page.
const fs = require("fs"),
  path = require("path"),
  { execFileSync } = require("child_process");
const PHASER = "4.2.1";
const root = path.join(__dirname, ".."),
  out = path.join(root, "dist/blazium/phaser");
fs.mkdirSync(out, { recursive: true });
const page = fs.readFileSync(path.join(root, "index.html"), "utf8");
const swap = (s, a, b) => {
  if (s.split(a).length !== 2) throw new Error("expected once: " + a);
  return s.replace(a, () => b);
};
const [, head, js, tail] = page.match(/^([\s\S]*?)<script>([\s\S]*?)<\/script>([\s\S]*)$/);
let s = js;
// Blazium refuses an index.html that names an outside address, so the score server goes in the script.
s = swap(s, `(document.querySelector('meta[name="moth:api"]') || {}).content || ""`, '"https://moth-lanterns.fly.dev/api"');
s = swap(s, "OX = (W - 400 * S) / 2;", "OX = (W - 400 * S) / 2;\n        if (window.fitPhaser) fitPhaser();");
s = swap(s, 'cv.addEventListener("pointerdown", (e) => {', "const onPoint = (e) => {");
s = swap(s, '        press();\n      });\n      addEventListener("keydown", (e) => {\n        if (e.repeat)', '        press();\n      };\n      const onKey = (e) => {\n        if (e.repeat)');
s = swap(s, '          press();\n        }\n      });\n', '          press();\n        }\n      };\n');
s = swap(s, "        draw();\n        requestAnimationFrame(frame);\n", "");
s = swap(s, "      requestAnimationFrame(frame);\n", "");
fs.writeFileSync(path.join(out, "moth.js"), s);
fs.writeFileSync(path.join(out, "index.html"),
  head +
  '<script src="phaser.min.js"></script>\n    <script src="moth.js"></script>\n    <script src="game.js"></script>' + tail);
for (const f of ["game.js", "addfiles.yml"])
  fs.copyFileSync(path.join(__dirname, f), path.join(out, f));
fs.cpSync(path.join(root, "songs"), path.join(out, "songs"), { recursive: true });
if (!fs.existsSync(path.join(out, "phaser.min.js"))) {
  const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "phaser-"));
  execFileSync("npm", ["pack", "phaser@" + PHASER, "--silent"], { cwd: tmp });
  execFileSync("tar", ["xzf", `phaser-${PHASER}.tgz`], { cwd: tmp });
  fs.copyFileSync(path.join(tmp, "package/dist/phaser.min.js"), path.join(out, "phaser.min.js"));
  fs.copyFileSync(path.join(tmp, "package/LICENSE.md"), path.join(out, "phaser-license.txt"));
}
