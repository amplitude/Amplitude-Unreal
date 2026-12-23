import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const filename = "AmplitudeUnreal.zip";
const repo = "amplitude/Amplitude-Unreal";

// The tag endpoint for releases only finds published releases. Include drafts on retry.
async function findRelease(api, tag) {
  const matches = [];
  for (let page = 1; ; page++) {
    const releases = await api("/releases?per_page=100&page=" + page);
    matches.push(...releases.filter(r => r.tag_name === tag));
    if (releases.length < 100) break;
  }
  assert(matches.length <= 1, "Multiple releases for " + tag);
  return matches[0];
}

async function write(url, method, type, body) {
  const response = await fetch(url, {
    method, body, redirect: "error", signal: AbortSignal.timeout(120000),
    headers: { Authorization: "Bearer " + process.env.SDK_TOKEN, "Content-Type": type },
  });
  assert(response.ok, method + " failed with HTTP " + response.status);
}

export async function publishZip(api, { tag, merge, record, zip, notes, recovery }) {
  const digest = "sha256:" + createHash("sha256").update(zip).digest("hex");
  const message = JSON.stringify(record);
  async function checkTag() {
    const ref = await api("/git/ref/tags/" + tag);
    assert(ref.ref === "refs/tags/" + tag && ref.object.type === "tag");
    const object = await api("/git/tags/" + ref.object.sha);
    assert(object.tag === tag && object.object.type === "commit" && object.object.sha === merge &&
      object.message.trim() === message, "Tag does not match the original release receipt");
  }

  let release = await findRelease(api, tag);
  if (!recovery) {
    assert(!release, "Existing GitHub release or draft");
    const object = await api("/git/tags", { tag, message, object: merge, type: "commit" });
    // Creating the ref reserves the version. Never move it or recreate it during recovery.
    await api("/git/refs", { ref: "refs/tags/" + tag, sha: object.sha });
  }
  await checkTag();
  release ??= await api("/releases", {
    tag_name: tag, target_commitish: merge, name: tag, body: notes, draft: true, prerelease: false,
  });
  const { id } = release;
  assert(Number.isSafeInteger(id) && id > 0);
  const path = "/releases/" + id;
  function verifyMetadata(r) {
    assert(r.id === id && r.tag_name === tag && r.name === tag && r.prerelease === false &&
      r.body.replaceAll("\r\n", "\n").trim() === notes, "Unexpected release metadata");
  }
  function verifyAsset(r) {
    verifyMetadata(r);
    const [asset] = r.assets;
    assert(r.assets.length === 1 && Number.isSafeInteger(asset.id) && asset.id > 0 &&
      asset.name === filename && asset.state === "uploaded" &&
      asset.size === zip.length && asset.digest === digest, "Missing or conflicting Unreal release asset");
    return asset.id;
  }

  verifyMetadata(release);
  if (release.draft && !release.assets.length) {
    const upload = "https://uploads.github.com/repos/" + repo + path + "/assets";
    assert(release.upload_url === upload + "{?name,label}");
    await write(upload + "?name=" + filename, "POST", "application/zip", zip);
    release = await api(path);
  }
  const assetId = verifyAsset(release);
  if (release.draft) {
    await checkTag();
    await write("https://api.github.com/repos/" + repo + path, "PATCH", "application/json", '{"draft":false}');
  }
  const published = await api("/releases/tags/" + tag);
  assert(!published.draft && published.published_at && verifyAsset(published) === assetId);
  await checkTag();
  return { releaseId: id, assetId, digest };
}
