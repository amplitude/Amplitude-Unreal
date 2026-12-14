const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

module.exports = {
  branches: ["main"],
  plugins: [
    [
      "@semantic-release/commit-analyzer",
      {
        preset: "angular",
        parserOpts: {
          noteKeywords: ["BREAKING CHANGE", "BREAKING CHANGES", "BREAKING"],
        },
      },
    ],
    [
      "@semantic-release/release-notes-generator",
      {
        preset: "angular",
      },
    ],
    [
      "@semantic-release/changelog",
      {
        changelogFile: "CHANGELOG.md",
      },
    ],
    {
      prepare(_, { cwd, nextRelease, logger }) {
        const descriptor = join(cwd, "Amplitude.uplugin");
        const contents = readFileSync(descriptor, "utf8");
        const versionField = /"VersionName": "[^"\r\n]*"/g;
        if (contents.match(versionField)?.length !== 1) {
          throw new Error("Expected one VersionName in Amplitude.uplugin");
        }

        const updated = contents.replace(versionField, `"VersionName": "${nextRelease.version}"`);
        if (updated === contents) {
          throw new Error("Amplitude.uplugin already has the release version");
        }

        writeFileSync(descriptor, updated);
        logger.log("Updated Amplitude.uplugin to %s", nextRelease.version);
      },
    },
    [
      "@semantic-release/git",
      {
        assets: ["Amplitude.uplugin", "CHANGELOG.md"],
        message:
          "chore(release): ${nextRelease.version} [skip ci]\n\n${nextRelease.notes}",
      },
    ],
    [
      "@semantic-release/exec",
      {
        publishCmd: `
          zip -vr AmplitudeUnreal.zip Source Amplitude.uplugin Resources
        `,
      },
    ],
    [
      "@semantic-release/github",
      {
        assets: [{ path: "AmplitudeUnreal.zip" }],
      },
    ],
  ],
};
