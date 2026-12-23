import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

// Only package regular files from the protected checkout. Never execute SDK source.
const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const sourceSha = process.env.REVISION;
assert.equal(git("rev-parse", "HEAD").trim(), sourceSha);
const paths = ["Source", "Amplitude.uplugin", "Resources"];
git("diff", "--quiet", "HEAD", "--", ...paths, "CHANGELOG.md");
const entries = git("ls-files", "--stage", "-z", "--", ...paths).split("\0").filter(Boolean);
const files = entries.map(entry => {
  const [, file] = entry.match(/^100(?:644|755) [a-f0-9]{40} 0\t([^\r\n\\]+)$/) ?? [];
  assert(file && lstatSync(file).isFile() && realpathSync(file) === resolve(file), "Unsafe plugin path");
  return file;
});
assert(files.includes("Amplitude.uplugin") && files.some(f => f.startsWith("Source/")) &&
  files.some(f => f.startsWith("Resources/")), "Incomplete Unreal plugin");

// The clean runner owns both PR files. The notes reviewed in the changelog are the release body.
const proposal = JSON.parse(process.env.PROPOSAL);
if (proposal !== null) {
  const { version, notes } = proposal;
  assert.deepEqual(proposal, { version, notes });
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert(typeof notes === "string" && notes && notes === notes.trim(), "Expected release notes");
  const plugin = readFileSync("Amplitude.uplugin", "utf8");
  const previousVersion = JSON.parse(plugin).VersionName;
  assert.match(previousVersion, /^\d+\.\d+\.\d+$/);
  const field = '"VersionName": "' + previousVersion + '"';
  assert(plugin.match(/"VersionName"\s*:/g)?.length === 1 && plugin.includes(field) && version !== previousVersion);
  const updated = plugin.replace(field, '"VersionName": "' + version + '"');
  assert.equal(JSON.parse(updated).VersionName, version);
  writeFileSync("Amplitude.uplugin", updated);
  assert(lstatSync("CHANGELOG.md").isFile(), "Expected a regular changelog");
  const history = readFileSync("CHANGELOG.md", "utf8").trim();
  const changelog = notes + "\n" + (history ? "\n" + history + "\n" : "");
  const candidate = { sourceSha, previousVersion, version, notes, files: {
    "Amplitude.uplugin": Buffer.from(updated).toString("base64"),
    "CHANGELOG.md": Buffer.from(changelog).toString("base64"),
  } };
  writeFileSync("../candidate.json", JSON.stringify(candidate), { flag: "wx" });
}

const archive = "../AmplitudeUnreal.zip";
execFileSync("zip", ["-qX", archive, ...files]);
execFileSync("unzip", ["-tq", archive]);
const listing = execFileSync("unzip", ["-Z1", archive], { encoding: "utf8" });
assert.deepEqual(listing.trimEnd().split("\n"), files);
