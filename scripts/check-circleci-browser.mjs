import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [reportPath, mode, ...projects] = process.argv.slice(2);
assert.ok(["smoke", "release", "full"].includes(mode), `Unknown browser suite: ${mode}`);
const report = JSON.parse(await readFile(reportPath, "utf8"));
const smokeTitles = [
  "a failed continuation keeps imported rows in their original positions",
  "listening views share uninterrupted demo playback and fit the viewport",
  "Settings waits for session restoration before accepting edits",
  "timed lyrics glide upward across a late frame and settle immediately on seek",
].sort();
const releaseTitles = [
  ...smokeTitles,
  "an imported row keeps its title and local audio action reachable at 200% text size",
  "only plays an eligible YouTube video in its visible native player",
];
const observed = new Map(projects.map((project) => [project, []]));

function visit(suite) {
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests) {
      assert.ok(observed.has(test.projectName), `Unexpected browser project: ${test.projectName}`);
      if (mode === "smoke") {
        assert.equal(test.status, "expected", `Smoke case did not pass: ${test.projectName} / ${spec.title}`);
      }
      observed.get(test.projectName).push({ title: spec.title, status: test.status });
    }
  }
  for (const child of suite.suites ?? []) visit(child);
}

for (const suite of report.suites) visit(suite);
for (const [project, cases] of observed) {
  if (mode === "smoke") {
    assert.deepEqual(cases.map(({ title }) => title).sort(), smokeTitles, `Missing or extra smoke cases in ${project}`);
  } else {
    for (const title of releaseTitles) {
      assert.ok(cases.some((test) => test.title === title && test.status === "expected"),
        `Required release case did not pass: ${project} / ${title}`);
    }
  }
}
console.log(`Verified browser evidence for ${projects.join(", ")}`);
