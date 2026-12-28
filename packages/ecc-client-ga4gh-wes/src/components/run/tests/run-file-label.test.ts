/* eslint-disable import/no-extraneous-dependencies */
import { expect } from "@open-wc/testing";
import { runFileLabel } from "../run-file-label.js";

const FILES = "https://wes.example.org/ga4gh/wes/v1/runs/run-7/files";

describe("runFileLabel", () => {
  const labels: [string, string, string][] = [
    [
      "a provenance record",
      "outputs/provenance/task-1/attempt-000.json",
      "provenance (task task-1, attempt 0)",
    ],
    [
      "a usage record",
      "outputs/usage/task-1/attempt-012.json",
      "usage (task task-1, attempt 12)",
    ],
    [
      "a task log",
      "logs/tasks/task-1/attempt-1000/executor-0.stdout.log",
      "executor-0.stdout.log (task task-1, attempt 1000)",
    ],
    [
      "escaped characters",
      "logs/tasks/task%201%2Fa/attempt-001/std%C3%A9rr.log",
      "stdérr.log (task task 1/a, attempt 1)",
    ],
    [
      "a malformed escape",
      "outputs/usage/100%/attempt-000.json",
      "usage (task 100%, attempt 0)",
    ],
    [
      "a query and a fragment",
      "outputs/usage/task-1/attempt-000.json?inline=1#top",
      "usage (task task-1, attempt 0)",
    ],
  ];
  labels.forEach(([name, key, label]) => {
    it(`names the task and attempt of ${name}`, () => {
      expect(runFileLabel(`${FILES}/${key}`)).to.equal(label);
    });
  });

  const others: [string, string][] = [
    ["outputs/report.html", "report.html"],
    ["outputs/usage/report.json", "report.json"],
    ["outputs/other/task-1/attempt-000.json", "attempt-000.json"],
    ["outputs/usage/task-1/attempt-00.json", "attempt-00.json"],
    ["outputs/usage/task-1/attempt-000.txt", "attempt-000.txt"],
    ["outputs/usage//attempt-000.json", "attempt-000.json"],
    ["outputs/usage/a/b/attempt-000.json", "attempt-000.json"],
    ["results/outputs/usage/task-1/attempt-000.json", "attempt-000.json"],
    ["logs/tasks/task-1/attempt-000/a/b.log", "b.log"],
    ["logs/tasks/task-1/attempt-000/", "attempt-000"],
    ["logs/tasks/task-1/stdout.log", "stdout.log"],
  ];
  others.forEach(([key, label]) => {
    it(`falls back to the file name for ${key}`, () => {
      expect(runFileLabel(`${FILES}/${key}`)).to.equal(label);
    });
  });

  it("falls back to the file name for URLs of other routes", () => {
    expect(
      runFileLabel(
        "https://storage.example.org/outputs/usage/task-1/attempt-000.json"
      )
    ).to.equal("attempt-000.json");
  });

  it("falls back to the URL without a file name", () => {
    expect(runFileLabel("")).to.equal("");
    expect(runFileLabel("?a=b")).to.equal("?a=b");
  });
});
