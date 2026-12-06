/* eslint-disable import/no-extraneous-dependencies */
/* eslint-disable no-script-url -- tests that script URLs aren't links */
import { expect, fixture, html, waitUntil } from "@open-wc/testing";
import "../index.js";
import type { ECCClientGa4ghWesRun } from "../run.js";
import type {
  RunLog,
  TaskListResponse,
  WesProvider,
} from "../../../providers/wes-provider.js";
import type { ECCClientGa4ghWesRunOutput } from "../../run-output/run-output.js";
import { PROFILE_ID } from "../../../io-schema/validator.js";

const FILE = { type: "string", "x-ga4gh-file": { kind: "file" } };

const SCHEMA = {
  $schema: PROFILE_ID,
  "x-ga4gh-workflow": { descriptor_type: "WDL", entry_point: "demo" },
  type: "object",
  properties: {
    inputs: { type: "object" },
    outputs: {
      type: "object",
      properties: {
        report: {
          ...FILE,
          title: "Report",
          "x-ga4gh-ui-widget": "html-viewer",
        },
        counts: { type: "integer", title: "Counts" },
        bam: { ...FILE, title: "Reads" },
      },
      required: ["report"],
    },
  },
};

const OUTPUT_DIR = "s3://bucket/runs/7";

/** A run log with the given state and outputs. */
const runLog = (state: string, outputs: unknown): RunLog =>
  ({
    run_id: "run-7",
    state,
    outputs,
    request: {
      workflow_type: "WDL",
      workflow_type_version: "1.1",
      workflow_url: "https://example.org/demo.wdl",
      workflow_params: {},
    },
    run_log: {},
    task_logs: [],
  } as unknown as RunLog);

/** A provider that returns one run log. */
class FakeProvider implements WesProvider {
  private readonly log: RunLog;

  constructor(log: RunLog) {
    this.log = log;
  }

  async getRunLog() {
    return this.log;
  }

  // eslint-disable-next-line class-methods-use-this
  async getServiceInfo(): Promise<never> {
    throw new Error("not used");
  }

  // eslint-disable-next-line class-methods-use-this
  async runWorkflow(): Promise<never> {
    throw new Error("not used");
  }

  // eslint-disable-next-line class-methods-use-this
  async listRuns() {
    return { runs: [] };
  }

  // eslint-disable-next-line class-methods-use-this
  async getRunStatus(): Promise<never> {
    throw new Error("not used");
  }

  // eslint-disable-next-line class-methods-use-this
  async cancelRun(): Promise<never> {
    throw new Error("not used");
  }
}

async function render(
  log: RunLog,
  properties: Partial<ECCClientGa4ghWesRun> = {}
): Promise<ECCClientGa4ghWesRun> {
  const el = await fixture<ECCClientGa4ghWesRun>(
    html`<ecc-client-ga4gh-wes-run
      .runId=${"run-7"}
      .provider=${new FakeProvider(log)}
      .ioSchema=${properties.ioSchema}
      .outputOptions=${properties.outputOptions}
      .allowedSchemes=${properties.allowedSchemes}
    ></ecc-client-ga4gh-wes-run>`
  );
  await waitUntil(
    () =>
      el.shadowRoot?.querySelector(
        "[data-outputs], [data-notice], [data-raw-outputs], [data-loading]"
      ),
    "the outputs weren't shown",
    { timeout: 5000 }
  );
  return el;
}

const shown = (el: ECCClientGa4ghWesRun) =>
  [
    ...(el.shadowRoot?.querySelectorAll<ECCClientGa4ghWesRunOutput>(
      "ecc-client-ga4gh-wes-run-output"
    ) ?? []),
  ].map((output) => ({ name: output.name, value: output.value }));

const notice = (el: ECCClientGa4ghWesRun, kind: string) =>
  el.shadowRoot?.querySelector(`[data-notice="${kind}"]`);

describe("ecc-client-ga4gh-wes-run outputs", () => {
  it("shows the raw outputs without a schema", async () => {
    const el = await render(
      runLog("COMPLETE", { "demo.report": "/work/out/r.html" })
    );
    const raw = el.shadowRoot?.querySelector("[data-raw-outputs]");
    expect(raw?.getAttribute("value")).to.contain("demo.report");
    expect(shown(el)).to.deep.equal([]);
  });

  it("shows the normalised outputs in the schema's order", async () => {
    let given: RunLog | undefined;
    const el = await render(
      runLog("COMPLETE", {
        "demo.counts": 3,
        "demo.report": "/work/out/report/r.html",
        "demo.bam": null,
      }),
      {
        ioSchema: SCHEMA,
        outputOptions: async (log: RunLog) => {
          given = log;
          return { outputDir: OUTPUT_DIR, localDir: "/work/out" };
        },
      }
    );
    await waitUntil(() => shown(el).length > 0);
    expect(given?.run_id).to.equal("run-7");
    expect(shown(el)).to.deep.equal([
      { name: "report", value: `${OUTPUT_DIR}/report/r.html` },
      { name: "counts", value: 3 },
    ]);
    expect(
      el.shadowRoot?.querySelector("[data-absent]")?.textContent
    ).to.contain("bam");
    expect(notice(el, "partial")).to.equal(null);
    expect(notice(el, "non-conformant")).to.equal(null);
  });

  it("passes the schema and the allowed schemes to each output", async () => {
    const el = await render(
      runLog("COMPLETE", { "demo.report": `${OUTPUT_DIR}/r.html` }),
      { ioSchema: SCHEMA, allowedSchemes: ["s3"] }
    );
    await waitUntil(() => shown(el).length > 0);
    const output = el.shadowRoot?.querySelector<ECCClientGa4ghWesRunOutput>(
      "ecc-client-ga4gh-wes-run-output"
    );
    expect(output?.schema?.title).to.equal("Report");
    expect(output?.allowedSchemes).to.deep.equal(["s3"]);
  });

  it("shows outputs declared by reference as files", async () => {
    const el = await render(
      runLog("COMPLETE", {
        "demo.chunks": [`${OUTPUT_DIR}/c1.txt`, `${OUTPUT_DIR}/c2.txt`],
      }),
      {
        ioSchema: {
          ...SCHEMA,
          properties: {
            inputs: { type: "object" },
            outputs: {
              type: "object",
              properties: { chunks: { $ref: "#/$defs/list" } },
            },
          },
          $defs: {
            list: {
              type: "array",
              title: "Chunks",
              items: { $ref: "#/$defs/f" },
            },
            f: FILE,
          },
        },
      }
    );
    await waitUntil(() => shown(el).length > 0);
    const output = el.shadowRoot?.querySelector<ECCClientGa4ghWesRunOutput>(
      "ecc-client-ga4gh-wes-run-output"
    );
    expect(output?.schema).to.deep.equal({
      type: "array",
      title: "Chunks",
      items: FILE,
    });
    await waitUntil(
      () => output?.shadowRoot?.querySelectorAll("[data-entry]").length === 2
    );
  });

  it("passes the default allowed schemes when none are set", async () => {
    const el = await render(
      runLog("COMPLETE", { "demo.report": `${OUTPUT_DIR}/r.html` }),
      { ioSchema: SCHEMA }
    );
    await waitUntil(() => shown(el).length > 0);
    const output = el.shadowRoot?.querySelector<ECCClientGa4ghWesRunOutput>(
      "ecc-client-ga4gh-wes-run-output"
    );
    expect(output?.allowedSchemes).to.deep.equal(["drs", "https"]);
  });

  it("warns about the outputs of a run that didn't complete", async () => {
    const el = await render(
      runLog("EXECUTOR_ERROR", { "demo.report": 42, "demo.counts": 1 }),
      { ioSchema: SCHEMA }
    );
    await waitUntil(() => notice(el, "partial"));
    expect(notice(el, "partial")?.textContent).to.contain("EXECUTOR_ERROR");
    expect(notice(el, "removed")?.textContent).to.contain("report");
    expect(shown(el)).to.deep.equal([{ name: "counts", value: 1 }]);
  });

  it("lists the errors of non-conformant outputs and keeps them", async () => {
    const el = await render(runLog("COMPLETE", { "demo.counts": "many" }), {
      ioSchema: SCHEMA,
    });
    await waitUntil(() => notice(el, "non-conformant"));
    const errors = el.shadowRoot?.querySelectorAll("[data-errors] li");
    expect(errors?.length).to.be.at.least(2);
    expect(shown(el)).to.deep.equal([{ name: "counts", value: "many" }]);
  });

  it("shows undeclared outputs and unmatched files without descriptions", async () => {
    const el = await render(
      runLog("COMPLETE", ["report/r.html", "logs/x.log"]),
      {
        ioSchema: {
          ...SCHEMA,
          properties: {
            inputs: { type: "object" },
            outputs: {
              type: "object",
              properties: {
                report: { ...FILE, "x-ga4gh-output-glob": "report/*.html" },
              },
            },
          },
        },
        outputOptions: { outputDir: OUTPUT_DIR },
      }
    );
    await waitUntil(() => shown(el).length > 1);
    expect(shown(el)).to.deep.equal([
      { name: "report", value: `${OUTPUT_DIR}/report/r.html` },
      { name: "other-files", value: [`${OUTPUT_DIR}/logs/x.log`] },
    ]);
  });

  it("reports ambiguous, unconverted and skipped outputs", async () => {
    const el = await render(
      runLog("COMPLETE", ["a/1.bam", "a/2.bam", "../x.bam"]),
      {
        ioSchema: {
          ...SCHEMA,
          properties: {
            inputs: { type: "object" },
            outputs: {
              type: "object",
              properties: {
                bam: { ...FILE, "x-ga4gh-output-glob": "a/*.bam" },
              },
            },
          },
        },
        outputOptions: { outputDir: OUTPUT_DIR },
      }
    );
    await waitUntil(() => notice(el, "ambiguous"));
    expect(notice(el, "ambiguous")?.textContent).to.contain("bam (2 files)");
    expect(notice(el, "skipped")?.textContent).to.contain("1 listed file was");

    const other = await render(
      runLog("COMPLETE", { "demo.report": "/elsewhere/r.html", x: 1 }),
      { ioSchema: SCHEMA, outputOptions: { outputDir: OUTPUT_DIR } }
    );
    await waitUntil(() => notice(other, "unconverted"));
    expect(notice(other, "unconverted")?.textContent).to.contain("report");
    expect(shown(other)).to.deep.equal([{ name: "x", value: 1 }]);
  });

  it("waits for the run to end", async () => {
    const el = await render(runLog("RUNNING", {}), { ioSchema: SCHEMA });
    expect(notice(el, "running")).to.not.equal(null);
    expect(shown(el)).to.deep.equal([]);
  });

  it("falls back to the raw outputs if they can't be normalised", async () => {
    const el = await render(runLog("COMPLETE", "not outputs"), {
      ioSchema: SCHEMA,
    });
    await waitUntil(() => notice(el, "error"));
    expect(el.shadowRoot?.querySelector("[data-raw-outputs]")).to.not.equal(
      null
    );

    const invalid = await render(runLog("COMPLETE", {}), {
      ioSchema: { $schema: PROFILE_ID, type: "array" },
    });
    await waitUntil(() => notice(invalid, "error"));
    expect(notice(invalid, "error")?.textContent).to.contain("profile");
  });

  it("says when a run has no outputs", async () => {
    const el = await render(runLog("COMPLETE", null), {
      ioSchema: {
        ...SCHEMA,
        properties: {
          inputs: { type: "object" },
          outputs: { type: "object", properties: {} },
        },
      },
    });
    await waitUntil(() => el.shadowRoot?.querySelector("[data-empty]"));
  });

  it("drops the result of an older normalisation", async () => {
    let release: ((options: Record<string, unknown>) => void) | undefined;
    const el = await render(runLog("COMPLETE", { "demo.counts": 1 }), {
      ioSchema: SCHEMA,
      outputOptions: () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    });
    const slow = release as
      | ((options: Record<string, unknown>) => void)
      | undefined;
    el.outputOptions = {};
    await waitUntil(() => shown(el).length > 0);
    slow?.({ outputDir: "nonsense" });
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(notice(el, "error")).to.equal(null);
    expect(shown(el)).to.deep.equal([{ name: "counts", value: 1 }]);
  });
});

describe("ecc-client-ga4gh-wes-run attributes", () => {
  it("takes the run ID from the run-id attribute", async () => {
    const provider = new FakeProvider(runLog("RUNNING", {}));
    const requested: string[] = [];
    const getRunLog = provider.getRunLog.bind(provider);
    provider.getRunLog = async (id: string) => {
      requested.push(id);
      return getRunLog();
    };
    const el = await fixture<ECCClientGa4ghWesRun>(
      html`<ecc-client-ga4gh-wes-run
        run-id="run-9"
        .provider=${provider}
      ></ecc-client-ga4gh-wes-run>`
    );
    expect(el.runId).to.equal("run-9");
    await waitUntil(() => requested.length > 0, "the run wasn't fetched");
    expect(requested[0]).to.equal("run-9");
    el.runId = "run-10";
    await el.updateComplete;
    expect(el.getAttribute("run-id")).to.equal("run-10");
  });

  it("drops the run log of an earlier run ID", async () => {
    const provider = new FakeProvider(runLog("COMPLETE", {}));
    let releaseOld: ((log: RunLog) => void) | undefined;
    provider.getRunLog = (id: string) =>
      id === "run-old"
        ? new Promise<RunLog>((resolve) => {
            releaseOld = resolve;
          })
        : Promise.resolve({ ...runLog("COMPLETE", {}), run_id: id });
    const el = await fixture<ECCClientGa4ghWesRun>(
      html`<ecc-client-ga4gh-wes-run
        .runId=${"run-old"}
        .provider=${provider}
      ></ecc-client-ga4gh-wes-run>`
    );
    await waitUntil(() => releaseOld !== undefined, "run-old wasn't fetched");
    el.runId = "run-new";
    const loaded = () => (el as unknown as { run: RunLog | null }).run?.run_id;
    await waitUntil(() => loaded() === "run-new", "run-new wasn't shown");
    releaseOld?.({ ...runLog("COMPLETE", {}), run_id: "run-old" });
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(loaded()).to.equal("run-new");
  });

  for (const newProvider of [false, true]) {
    it(`drops the run log of a run ID that was cleared${
      newProvider ? " with a new provider" : ""
    }`, async () => {
      const provider = new FakeProvider(runLog("COMPLETE", {}));
      let releaseOld: ((log: RunLog) => void) | undefined;
      provider.getRunLog = () =>
        new Promise<RunLog>((resolve) => {
          releaseOld = resolve;
        });
      const el = await fixture<ECCClientGa4ghWesRun>(
        html`<ecc-client-ga4gh-wes-run
          .runId=${"run-old"}
          .provider=${provider}
        ></ecc-client-ga4gh-wes-run>`
      );
      await waitUntil(() => releaseOld !== undefined, "run-old wasn't fetched");
      el.runId = "";
      if (newProvider) el.provider = new FakeProvider(runLog("COMPLETE", {}));
      await el.updateComplete;
      releaseOld?.({ ...runLog("COMPLETE", {}), run_id: "run-old" });
      await new Promise((resolve) => {
        setTimeout(resolve, 50);
      });
      const state = el as unknown as { run: RunLog | null; error: string };
      expect(state.run).to.equal(null);
      expect(state.error).to.equal("Please provide a run ID.");
    });
  }
});

/** A provider that lists tasks by page and serves logs. */
class TaskProvider extends FakeProvider {
  pages: Record<string, TaskListResponse>;

  calls: (string | undefined)[] = [];

  logs: string[] = [];

  constructor(log: RunLog, pages: Record<string, TaskListResponse>) {
    super(log);
    this.pages = pages;
  }

  async listRunTasks(_runId: string, _pageSize?: number, pageToken?: string) {
    this.calls.push(pageToken);
    const page = this.pages[pageToken ?? ""];
    if (!page) throw new Error("no such page");
    return page;
  }

  async getLog(url: string) {
    this.logs.push(url);
    return `log of ${url}`;
  }
}

/** A run that lists its tasks only by URL (WES 1.1). */
const byUrl = (): RunLog =>
  ({
    ...runLog("COMPLETE", {}),
    task_logs: null,
    task_logs_url: "https://wes.example.org/ga4gh/wes/v1/runs/run-7/tasks",
  } as unknown as RunLog);

async function renderTasks(
  provider: WesProvider
): Promise<ECCClientGa4ghWesRun> {
  const el = await fixture<ECCClientGa4ghWesRun>(
    html`<ecc-client-ga4gh-wes-run
      .runId=${"run-7"}
      .provider=${provider}
    ></ecc-client-ga4gh-wes-run>`
  );
  await waitUntil(
    () =>
      el.shadowRoot?.querySelector(
        "[data-task], [data-tasks-notice], [data-tasks-empty]"
      ) && !el.shadowRoot?.querySelector("[data-tasks-loading]"),
    "the tasks weren't shown",
    { timeout: 5000 }
  );
  return el;
}

const tasks = (el: ECCClientGa4ghWesRun) => [
  ...(el.shadowRoot?.querySelectorAll<HTMLElement>("[data-task]") ?? []),
];

describe("ecc-client-ga4gh-wes-run tasks", () => {
  it("shows inline task logs", async () => {
    const log = {
      ...runLog("COMPLETE", {}),
      task_logs: [{ name: "align", exit_code: 0 }],
    } as unknown as RunLog;
    const el = await renderTasks(new FakeProvider(log));
    expect(tasks(el).map((task) => task.dataset.task)).to.deep.equal(["align"]);
  });

  it("drops the tasks of a run ID that was cleared", async () => {
    const log = {
      ...runLog("COMPLETE", {}),
      task_logs: [{ name: "align", exit_code: 0 }],
    } as unknown as RunLog;
    const el = await renderTasks(new FakeProvider(log));
    el.runId = "";
    await el.updateComplete;
    const state = el as unknown as { tasks: unknown[] };
    expect(state.tasks).to.deep.equal([]);
  });

  it("drops a task page of an earlier run ID", async () => {
    let releaseOld: ((page: TaskListResponse) => void) | undefined;
    const provider = new TaskProvider(byUrl(), {
      "": { task_logs: [{ id: "new", name: "new" }] },
    });
    const listPage = provider.listRunTasks.bind(provider);
    provider.listRunTasks = (runId: string, size?: number, token?: string) =>
      releaseOld === undefined
        ? new Promise<TaskListResponse>((resolve) => {
            releaseOld = resolve;
          })
        : listPage(runId, size, token);
    const el = await fixture<ECCClientGa4ghWesRun>(
      html`<ecc-client-ga4gh-wes-run
        .runId=${"run-7"}
        .provider=${provider}
      ></ecc-client-ga4gh-wes-run>`
    );
    await waitUntil(() => releaseOld !== undefined, "no task listing");
    el.runId = "run-8";
    await waitUntil(
      () => tasks(el).length === 1,
      "run-8's tasks weren't shown"
    );
    releaseOld?.({ task_logs: [{ id: "old", name: "old" }] });
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(tasks(el).map((task) => task.dataset.task)).to.deep.equal(["new"]);
  });

  it("asks for the next task page once while it loads", async () => {
    const provider = new TaskProvider(byUrl(), {
      "": { task_logs: [{ id: "t1", name: "align" }], next_page_token: "p2" },
      p2: { task_logs: [{ id: "t2", name: "count" }] },
    });
    const el = await renderTasks(provider);
    const more = el.shadowRoot?.querySelector<HTMLElement>("[data-load-more]");
    more?.click();
    more?.click();
    await waitUntil(() => tasks(el).length === 2, "no second page");
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(provider.calls).to.deep.equal([undefined, "p2"]);
    expect(tasks(el)).to.have.length(2);
  });

  it("drops a log of an earlier run ID", async () => {
    const log = (id: string) =>
      ({
        ...runLog("COMPLETE", {}),
        run_id: id,
        run_log: { stdout: `https://wes.example.org/logs/${id}` },
      } as unknown as RunLog);
    const provider = new TaskProvider(log("run-7"), {});
    provider.getRunLog = async (id: string) => log(id);
    let releaseOld: ((text: string) => void) | undefined;
    provider.getLog = (url: string) =>
      url.endsWith("run-7")
        ? new Promise<string>((resolve) => {
            releaseOld = resolve;
          })
        : Promise.resolve("log of run-8");
    const el = await fixture<ECCClientGa4ghWesRun>(
      html`<ecc-client-ga4gh-wes-run
        .runId=${"run-7"}
        .provider=${provider}
      ></ecc-client-ga4gh-wes-run>`
    );
    const contents = () =>
      Object.values(
        (el as unknown as { logContents: Record<string, string> }).logContents
      );
    await waitUntil(
      () => releaseOld !== undefined,
      "run-7's log wasn't fetched"
    );
    el.runId = "run-8";
    await waitUntil(
      () => contents().includes("log of run-8"),
      "run-8's log wasn't fetched"
    );
    releaseOld?.("log of run-7");
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(contents()).to.include("log of run-8");
    expect(contents()).to.not.include("log of run-7");
  });

  it("lists the tasks from task_logs_url by page", async () => {
    const provider = new TaskProvider(byUrl(), {
      "": {
        task_logs: [
          {
            id: "t1",
            name: "align",
            exit_code: 0,
            system_logs: ["pulled image"],
            tes_uri: "https://tes.example.org/ga4gh/tes/v1/tasks/abc",
          },
        ],
        next_page_token: "p2",
      },
      p2: { task_logs: [{ id: "t2", name: "count", exit_code: 1 }] },
    });
    const el = await renderTasks(provider);
    expect(tasks(el)).to.have.length(1);
    const [first] = tasks(el);
    expect(
      first.querySelector<HTMLElement & { value: string }>("[data-system-logs]")
        ?.value
    ).to.equal("pulled image");
    const link = first.querySelector<HTMLAnchorElement>("a[data-tes-uri]");
    expect(link?.href).to.equal(
      "https://tes.example.org/ga4gh/tes/v1/tasks/abc"
    );
    const more = el.shadowRoot?.querySelector<HTMLElement>("[data-load-more]");
    expect(more).to.not.equal(null);
    more?.click();
    await waitUntil(() => tasks(el).length === 2, "no second page");
    expect(tasks(el).map((task) => task.dataset.task)).to.deep.equal([
      "align",
      "count",
    ]);
    expect(provider.calls).to.deep.equal([undefined, "p2"]);
    expect(el.shadowRoot?.querySelector("[data-load-more]")).to.equal(null);
  });

  it("shows a TES URI that isn't a web address as text", async () => {
    const provider = new TaskProvider(byUrl(), {
      "": {
        task_logs: [
          { id: "t1", name: "align", tes_uri: "javascript:alert(1)" },
        ],
      },
    });
    const el = await renderTasks(provider);
    const [first] = tasks(el);
    expect(first.querySelector("a[data-tes-uri]")).to.equal(null);
    expect(first.textContent).to.contain("javascript:alert(1)");
  });

  it("says when the provider can't list tasks", async () => {
    const el = await renderTasks(new FakeProvider(byUrl()));
    expect(
      el.shadowRoot?.querySelector("[data-tasks-notice]")?.textContent
    ).to.contain("can't list");
  });

  it("reports tasks that can't be listed", async () => {
    const el = await renderTasks(new TaskProvider(byUrl(), {}));
    expect(
      el.shadowRoot?.querySelector("[data-tasks-notice]")?.textContent
    ).to.contain("no such page");
  });

  it("fetches log URLs through the provider", async () => {
    const provider = new TaskProvider(
      {
        ...runLog("COMPLETE", {}),
        run_log: { stdout: "https://wes.example.org/logs/run-7/stdout" },
      } as unknown as RunLog,
      {}
    );
    const el = await fixture<ECCClientGa4ghWesRun>(
      html`<ecc-client-ga4gh-wes-run
        .runId=${"run-7"}
        .provider=${provider}
      ></ecc-client-ga4gh-wes-run>`
    );
    await waitUntil(() => provider.logs.length > 0, "no log fetched");
    expect(provider.logs).to.deep.equal([
      "https://wes.example.org/logs/run-7/stdout",
    ]);
    await el.updateComplete;
  });

  it("shows log values that aren't URLs as text, with a hint", async () => {
    const el = await fixture<ECCClientGa4ghWesRun>(
      html`<ecc-client-ga4gh-wes-run
        .runId=${"run-7"}
        .provider=${new FakeProvider({
          ...runLog("COMPLETE", {}),
          run_log: { stdout: "plain text" },
        } as unknown as RunLog)}
      ></ecc-client-ga4gh-wes-run>`
    );
    await waitUntil(
      () => el.shadowRoot?.querySelector("[data-log-hint]"),
      "no hint"
    );
    expect(
      el.shadowRoot?.querySelector<HTMLElement & { value: string }>(
        "[data-stdout]"
      )?.value
    ).to.equal("plain text");
  });

  it("offers a retry when the task listing fails", async () => {
    const provider = new TaskProvider(byUrl(), {});
    const el = await renderTasks(provider);
    provider.pages[""] = { task_logs: [{ id: "t1", name: "align" }] };
    el.shadowRoot?.querySelector<HTMLElement>("[data-tasks-retry]")?.click();
    await waitUntil(() => tasks(el).length === 1, "the retry listed nothing");
    expect(el.shadowRoot?.querySelector("[data-tasks-notice]")).to.equal(null);
  });

  it("offers the next page after an empty page", async () => {
    const provider = new TaskProvider(byUrl(), {
      "": { task_logs: [], next_page_token: "p2" },
      p2: { task_logs: [{ id: "t2", name: "count" }] },
    });
    const el = await renderTasks(provider);
    el.shadowRoot?.querySelector<HTMLElement>("[data-load-more]")?.click();
    await waitUntil(() => tasks(el).length === 1, "no second page");
  });

  it("fetches a task's logs only when it is opened", async () => {
    const provider = new TaskProvider(byUrl(), {
      "": {
        task_logs: [
          { id: "t1", name: "align", stdout: "https://wes.example.org/l/1" },
        ],
      },
    });
    const el = await renderTasks(provider);
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(provider.logs).to.deep.equal([]);
    (tasks(el)[0] as HTMLElement & { toggleOpen(): void }).toggleOpen();
    await waitUntil(() => provider.logs.length > 0, "no log fetched");
    expect(provider.logs).to.deep.equal(["https://wes.example.org/l/1"]);
  });
});
