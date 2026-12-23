import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { analyzeCommits } from "@semantic-release/commit-analyzer";
import { generateNotes } from "@semantic-release/release-notes-generator";
import semver from "semver";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).trimEnd();
const { REVISION, GITHUB_OUTPUT } = process.env;
assert.equal(git("rev-parse", "--is-shallow-repository"), "false");
assert.equal(git("rev-parse", "HEAD"), REVISION);
assert.equal(git("rev-parse", "refs/remotes/origin/main"), REVISION);
assert.equal(git("status", "--porcelain"), "", "Expected a clean source checkout");
const tag = git("tag", "--merged", "HEAD", "--list", "v*").split("\n")
  .filter(t => /^v\d+\.\d+\.\d+$/.test(t) && semver.valid(t)).sort(semver.rcompare)[0];
assert(tag, "Missing stable Unreal release tag");
const previousVersion = tag.slice(1);
assert.equal(JSON.parse(git("show", "HEAD:Amplitude.uplugin")).VersionName, previousVersion, "Finish the previous release first");

// Run only the semantic-release analysis and notes plugins. No push access is needed.
const log = git("log", "--no-show-signature", "-z", "--format=%H%x00%B", "refs/tags/" + tag + "..HEAD", "--");
const commits = Array.from(log.matchAll(/([0-9a-f]{40})\0([^\0]*)\0/g), ([, hash, message]) => ({ hash, message: message.trim() }));
const context = {
  cwd: resolve(import.meta.dirname, ".."), logger: { log() {} },
  options: { repositoryUrl: "https://github.com/amplitude/Amplitude-Unreal" },
  lastRelease: { version: previousVersion, gitTag: tag },
};
const type = await analyzeCommits({
  preset: "angular", parserOpts: { noteKeywords: ["BREAKING CHANGE", "BREAKING CHANGES", "BREAKING"] },
}, { ...context, commits: commits.filter(c => !/\[skip\s+release\]|\[release\s+skip\]/i.test(c.message)) });

let proposal = null;
if (type) {
  const version = semver.inc(previousVersion, type);
  assert(version && !git("tag", "--list", "v" + version), "Invalid or existing version");
  const nextRelease = { version, gitTag: "v" + version, gitHead: REVISION };
  const notes = await generateNotes({ preset: "angular" }, { ...context, commits, nextRelease });
  proposal = { version, notes: notes.trim() };
}
appendFileSync(GITHUB_OUTPUT, "proposal=" + JSON.stringify(proposal) + "\n");
