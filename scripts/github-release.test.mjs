import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { publishZip } from "./github-release.mjs";

test("a lost upload response can be recovered without overwriting an asset or moving a tag", async t => {
  const tag = "v0.1.1", merge = "a".repeat(40), zip = Buffer.from("reviewed bytes");
  const digest = "sha256:" + createHash("sha256").update(zip).digest("hex");
  const target = { tag, merge, record: { run: "123" }, notes: "Fix", zip };
  const upload = "https://uploads.github.com/repos/amplitude/Amplitude-Unreal/releases/7/assets";
  let release, annotation, ref;
  const writes = [];
  async function api(path, data) {
    if (data) writes.push(path);
    switch (path) {
      case "/releases?per_page=100&page=1": return release ? [release] : [];
      case "/git/tags":
        annotation = { tag, object: { type: data.type, sha: data.object }, message: data.message };
        return { sha: "b".repeat(40) };
      case "/git/refs": ref = { ref: data.ref, object: { type: "tag", sha: data.sha } }; return ref;
      case "/git/ref/tags/" + tag: return ref;
      case "/git/tags/" + "b".repeat(40): return annotation;
      case "/releases":
        release = { ...data, id: 7, upload_url: upload + "{?name,label}", assets: [] };
        return release;
      case "/releases/7": return release;
      case "/releases/tags/" + tag: return release;
      default: assert.fail(path);
    }
  }
  t.mock.method(globalThis, "fetch", async (url, { method, body }) => {
    writes.push(method);
    assert(release.draft);
    if (method === "POST") {
      assert.equal(url, upload + "?name=AmplitudeUnreal.zip");
      assert.deepEqual(body, zip);
      release.assets.push({ id: 8, name: "AmplitudeUnreal.zip", state: "uploaded", digest, size: zip.length });
      throw new Error("lost response");
    }
    assert.equal(method, "PATCH");
    assert.equal(url, "https://api.github.com/repos/amplitude/Amplitude-Unreal/releases/7");
    assert.deepEqual(JSON.parse(body), { draft: false });
    release.draft = false;
    release.published_at = "2026-01-01T00:00:00Z";
    return { ok: true };
  });

  await assert.rejects(publishZip(api, target), /lost response/);
  const retry = { ...target, recovery: true };
  await assert.rejects(publishZip(api, { ...retry, merge: "c".repeat(40) }), /Tag does not match/);
  await assert.rejects(publishZip(api, { ...retry, zip: Buffer.from("other") }), /conflicting/);
  assert(release.draft);
  const proof = await publishZip(api, retry);
  assert.deepEqual(proof, { releaseId: 7, assetId: 8, digest });
  assert.deepEqual(await publishZip(api, retry), proof);
  assert.deepEqual(writes, ["/git/tags", "/git/refs", "/releases", "POST", "PATCH"]);
});
