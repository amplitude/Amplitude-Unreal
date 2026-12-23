import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { publishZip } from "./github-release.mjs";

const env = process.env;
const { bindRelease, requireArtifact } = await import(env.SDK_PUBLISHER_API);
const release = bindRelease({ repository: "amplitude/Amplitude-Unreal", repositoryId: 331073158, branch: "main" });
const { MODE, REVISION, PREPARE_RUN_ID, RECEIPT_RUN_ID, GITHUB_RUN_ID } = env;
const stable = /^\d+\.\d+\.\d+$/;
const id = /^[1-9]\d{0,14}$/;
const read = path => JSON.parse(readFileSync(path, "utf8"));
const save = (path, data) => writeFileSync(path, JSON.stringify(data), { flag: "wx" });
const output = (key, value) => appendFileSync(env.GITHUB_OUTPUT, key + "=" + value + "\n");
const archive = () => readFileSync("candidate/AmplitudeUnreal.zip");

switch (process.argv[2]) {
  case "request": {
    await release.validateRequest();
    if (MODE === "dry-run" || MODE === "prepare") {
      assert(!env.RELEASE_PR && !PREPARE_RUN_ID && !RECEIPT_RUN_ID);
      break;
    }
    assert(id.test(env.RELEASE_PR) && id.test(PREPARE_RUN_ID));
    const plan = MODE === "recover" ? (await release.receipt(RECEIPT_RUN_ID)).plan : await release.plan();
    assert(stable.test(plan.version) && id.test(plan.artifact));
    if (MODE !== "recover") {
      assert(MODE === "publish" && !RECEIPT_RUN_ID);
      await release.verifyMerge(plan);
      assert(!await release.api("/git/ref/tags/v" + plan.version, null, true), "Version reserved. Use recover.");
      save("release-receipt.json", { plan, merge: REVISION });
    }
    output("artifact", plan.artifact);
    break;
  }
  case "prepare": {
    assert(MODE === "prepare");
    await requireArtifact(env.CANDIDATE_ID, "unreal-candidate");
    const { sourceSha, version, previousVersion, notes, files } = read("candidate/candidate.json");
    assert(sourceSha === REVISION && stable.test(version) && stable.test(previousVersion) && notes);
    const previous = await release.api("/releases/tags/v" + previousVersion);
    assert(previous.published_at && !previous.draft && !previous.prerelease, "Finish the previous release first");
    const plan = await release.openRelease({
      sourceSha, version, notes, files, paths: ["Amplitude.uplugin", "CHANGELOG.md"],
      head: "sdk-publisher/stable/v" + version + "/" + GITHUB_RUN_ID + "/" + sourceSha,
      title: "chore(release): v" + version,
      artifact: env.CANDIDATE_ID, digest: hash("sha256", archive()),
    });
    save("release-plan.json", plan);
    output("pr", plan.releasePr);
    appendFileSync(env.GITHUB_STEP_SUMMARY, "https://github.com/amplitude/Amplitude-Unreal/pull/" + plan.releasePr + "\n");
    break;
  }
  case "ready":
    await release.markPrepared(read("release-plan.json"), env.PLAN_ID);
    break;
  case "publish": {
    const recovery = MODE === "recover";
    assert(recovery ? id.test(RECEIPT_RUN_ID) : MODE === "publish" && !RECEIPT_RUN_ID);
    if (!recovery) await requireArtifact(env.RECEIPT_ID, "release-receipt-331073158");
    const run = RECEIPT_RUN_ID || GITHUB_RUN_ID;
    const saved = await release.receipt(run);
    const { plan, merge } = saved;
    const zip = archive();
    assert(stable.test(plan.version) && plan.digest === hash("sha256", zip), "Unexpected Unreal ZIP");
    const record = { run, prepare: PREPARE_RUN_ID, receiptHash: hash("sha256", JSON.stringify(saved)) };
    const tag = "v" + plan.version;
    const result = await publishZip(release.api, { tag, merge, record, zip, notes: plan.notes, recovery });
    save("verified.json", { tag, merge, ...record, ...result });
    break;
  }
  default: throw new Error("Unknown Unreal release step");
}
