/* eslint-disable import/no-extraneous-dependencies */
/* eslint-disable no-script-url -- tests that script URLs aren't links */
import { expect, fixture, html, waitUntil } from "@open-wc/testing";
import sinon from "sinon";
import "../index.js";
import { HttpError } from "../../../providers/http-error.js";
import type { WesOutputProvider } from "../../../providers/wes-output-provider.js";
import type { ECCClientGa4ghWesRun } from "../run.js";
import type {
  LogText,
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

  async getLog(url: string): Promise<string | LogText> {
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
    // As text: a TES task that a gateway owns can't be read with the
    // user's token
    expect(first.querySelector("a[data-tes-uri], [data-tes-uri] a")).to.equal(
      null
    );
    expect(first.querySelector("[data-tes-uri]")?.textContent?.trim()).to.equal(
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
    expect(first.querySelector("a")).to.equal(null);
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

const STDOUT = "https://wes.example.org/logs/run-7/stdout";

/** A run in `state` whose run log has a stdout URL. */
const withStdout = (state: string): RunLog =>
  ({
    ...runLog(state, {}),
    run_log: { stdout: STDOUT },
  } as unknown as RunLog);

/** A provider whose `getLog()` answers with `answers`, one per call. */
class LogProvider extends TaskProvider {
  answers: (string | LogText | Error)[];

  constructor(log: RunLog, answers: (string | LogText | Error)[]) {
    super(log, {});
    this.answers = answers;
  }

  async getLog(url: string) {
    this.logs.push(url);
    const answer = this.answers.shift() ?? "no more answers";
    if (answer instanceof Error) throw answer;
    return answer;
  }
}

async function renderRun(
  provider: WesProvider,
  outputProvider?: WesOutputProvider,
  allowedSchemes?: string[]
): Promise<ECCClientGa4ghWesRun> {
  const el = await fixture<ECCClientGa4ghWesRun>(
    html`<ecc-client-ga4gh-wes-run
      .runId=${"run-7"}
      .provider=${provider}
      .outputProvider=${outputProvider}
      .allowedSchemes=${allowedSchemes}
    ></ecc-client-ga4gh-wes-run>`
  );
  await waitUntil(
    () => el.shadowRoot?.querySelector("ecc-utils-design-tabs"),
    "the run wasn't shown",
    { timeout: 5000 }
  );
  return el;
}

const stdout = (el: ECCClientGa4ghWesRun) =>
  el.shadowRoot?.querySelector<HTMLElement & { value: string }>("[data-stdout]")
    ?.value;

/** The note that standard output isn't available yet, if shown. */
const pending = (el: ECCClientGa4ghWesRun) =>
  el.shadowRoot?.querySelector<HTMLElement>(
    '[data-log-pending][data-log-stream="stdout"]'
  ) ?? null;

describe("ecc-client-ga4gh-wes-run logs not available yet", () => {
  afterEach(() => {
    sinon.restore();
  });

  it("says that a log of a running run isn't available yet", async () => {
    const provider = new LogProvider(withStdout("RUNNING"), [
      new HttpError(404, "HTTP 404: Not Found"),
    ]);
    const el = await renderRun(provider);
    await waitUntil(() => pending(el), "no pending notice");
    expect(pending(el)?.textContent).to.contain("Log not available yet");
    expect(pending(el)?.className).to.not.contain("destructive");
    expect(el.shadowRoot?.innerHTML).to.not.contain("Error loading log");
  });

  it("takes a status from errors of other providers too", async () => {
    const error = Object.assign(new Error("gone"), { status: 404 });
    const el = await renderRun(new LogProvider(withStdout("QUEUED"), [error]));
    await waitUntil(() => pending(el), "no pending notice");
  });

  it("says so for a 404 without the provider's getLog()", async () => {
    sinon
      .stub(window, "fetch")
      .callsFake(async () => new Response("", { status: 404 }));
    const el = await renderRun(new FakeProvider(withStdout("RUNNING")));
    await waitUntil(() => pending(el), "no pending notice");
  });

  it("reports a missing log of a run that has ended as an error", async () => {
    const el = await renderRun(
      new LogProvider(withStdout("COMPLETE"), [
        new HttpError(404, "HTTP 404: Not Found"),
      ])
    );
    await waitUntil(
      () => stdout(el)?.startsWith("Error loading log"),
      "no error"
    );
    expect(stdout(el)).to.contain("HTTP 404");
    expect(pending(el)?.textContent).to.equal(undefined);
  });

  it("reports other errors of a running run as errors", async () => {
    const el = await renderRun(
      new LogProvider(withStdout("RUNNING"), [new HttpError(500, "HTTP 500")])
    );
    await waitUntil(
      () => stdout(el)?.startsWith("Error loading log"),
      "no error"
    );
    expect(pending(el)?.textContent).to.equal(undefined);
  });
});

describe("ecc-client-ga4gh-wes-run refresh", () => {
  it("fetches a log that wasn't available yet again", async () => {
    const provider = new LogProvider(withStdout("RUNNING"), [
      new HttpError(404, "HTTP 404"),
      "hello",
    ]);
    const el = await renderRun(provider);
    await waitUntil(() => pending(el), "no pending notice");
    await el.refresh();
    await waitUntil(() => stdout(el) === "hello", "the log wasn't fetched");
    expect(provider.logs).to.deep.equal([STDOUT, STDOUT]);
    expect(pending(el)?.textContent).to.equal(undefined);
  });

  it("shows the run's new state and reports the run log again", async () => {
    const provider = new LogProvider(withStdout("RUNNING"), ["a", "b"]);
    const el = await renderRun(provider);
    const reported: RunLog[] = [];
    el.addEventListener("ecc-run-log-changed", (event) => {
      reported.push((event as CustomEvent<{ runLog: RunLog }>).detail.runLog);
    });
    provider.getRunLog = async () => withStdout("COMPLETE");
    await el.refresh();
    await el.updateComplete;
    expect(reported.map((log) => log.state)).to.deep.equal(["COMPLETE"]);
    expect((el as unknown as { run: RunLog }).run.state).to.equal("COMPLETE");
    // In place: the tabs stay, no loading skeleton
    expect(el.shadowRoot?.querySelector("ecc-utils-design-tabs")).to.not.equal(
      null
    );
  });

  it("lists the tasks again from the first page, keeping open tasks", async () => {
    const provider = new TaskProvider(byUrl(), {
      "": {
        task_logs: [
          { id: "t1", name: "align", stdout: "https://wes.example.org/l/1" },
        ],
        next_page_token: "p2",
      },
      p2: { task_logs: [{ id: "t2", name: "count" }] },
    });
    const el = await renderTasks(provider);
    (tasks(el)[0] as HTMLElement & { toggleOpen(): void }).toggleOpen();
    await waitUntil(() => provider.logs.length === 1, "no log fetched");
    el.shadowRoot?.querySelector<HTMLElement>("[data-load-more]")?.click();
    await waitUntil(() => tasks(el).length === 2, "no second page");
    await el.refresh();
    await waitUntil(() => tasks(el).length === 1, "not listed again");
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    // The run had ended: its logs are kept
    expect(provider.logs).to.have.length(1);
    expect(provider.calls).to.deep.equal([undefined, "p2", undefined]);
    expect(
      (el as unknown as { openTasks: Set<number> }).openTasks.has(0)
    ).to.equal(true);
  });

  it("shows an error if the run log can't be loaded again", async () => {
    const provider = new LogProvider(withStdout("RUNNING"), ["a"]);
    const el = await renderRun(provider);
    provider.getRunLog = async () => {
      throw new Error("service down");
    };
    const tabs = el.shadowRoot?.querySelector("ecc-utils-design-tabs");
    await el.refresh();
    await el.updateComplete;
    // A notice; the run stays shown as it was
    expect(
      el.shadowRoot?.querySelector('[data-notice="refresh-error"]')?.textContent
    ).to.contain("service down");
    expect(el.shadowRoot?.querySelector("ecc-utils-design-tabs")).to.equal(
      tabs
    );
    // The next refresh that succeeds clears the notice
    provider.getRunLog = async () => withStdout("COMPLETE");
    await el.refresh();
    await el.updateComplete;
    expect(
      el.shadowRoot?.querySelector('[data-notice="refresh-error"]')
    ).to.equal(null);
  });

  it("keeps the logs of a run that had ended", async () => {
    const provider = new LogProvider(withStdout("COMPLETE"), ["done"]);
    const el = await renderRun(provider);
    await waitUntil(() => stdout(el) === "done", "the log wasn't fetched");
    await el.refresh();
    await el.updateComplete;
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(provider.logs).to.have.length(1);
    expect(stdout(el)).to.equal("done");
  });

  it("fetches the logs of a running run again, keeping the old text", async () => {
    const provider = new LogProvider(withStdout("RUNNING"), ["line 1"]);
    const el = await renderRun(provider);
    await waitUntil(() => stdout(el) === "line 1", "the log wasn't fetched");
    let release: ((text: string) => void) | undefined;
    provider.getLog = (url: string) => {
      provider.logs.push(url);
      return new Promise<string>((resolve) => {
        release = resolve;
      });
    };
    await el.refresh();
    await waitUntil(() => release !== undefined, "not fetched again");
    expect(stdout(el)).to.equal("line 1");
    release?.("line 1\nline 2");
    await waitUntil(() => stdout(el) === "line 1\nline 2", "not updated");
  });

  it("drops the tasks of a run that has none any more", async () => {
    const provider = new LogProvider(
      {
        ...runLog("RUNNING", {}),
        task_logs: [{ name: "align" }],
      } as unknown as RunLog,
      []
    );
    const el = await renderRun(provider);
    provider.getRunLog = async () => runLog("RUNNING", {});
    await el.refresh();
    await el.updateComplete;
    expect(tasks(el)).to.have.length(0);
  });

  it("offers a retry when listing the tasks again fails", async () => {
    const provider = new TaskProvider(byUrl(), {
      "": { task_logs: [{ id: "t1", name: "align" }] },
    });
    const el = await renderTasks(provider);
    delete provider.pages[""];
    await el.refresh();
    await waitUntil(
      () => el.shadowRoot?.querySelector("[data-tasks-retry]"),
      "no retry"
    );
    expect(tasks(el)).to.have.length(0);
  });

  it("fetches the log of a task that takes another's position", async () => {
    const provider = new TaskProvider(byUrl(), {
      "": {
        task_logs: [
          { id: "t1", name: "align", stdout: "https://wes.example.org/l/1" },
        ],
      },
    });
    const el = await renderTasks(provider);
    (tasks(el)[0] as HTMLElement & { toggleOpen(): void }).toggleOpen();
    await waitUntil(() => provider.logs.length === 1, "no log fetched");
    provider.pages[""] = {
      task_logs: [
        { id: "t0", name: "fetch", stdout: "https://wes.example.org/l/0" },
      ],
    };
    await el.refresh();
    await waitUntil(
      () =>
        tasks(el)[0]?.querySelector<HTMLElement & { value: string }>(
          "[data-stdout]"
        )?.value === "log of https://wes.example.org/l/0",
      "the new task's log wasn't shown"
    );
    expect(provider.logs).to.include("https://wes.example.org/l/0");
  });

  it("drops the notice of a failed refresh when another run loads", async () => {
    const provider = new LogProvider(withStdout("RUNNING"), ["a"]);
    const el = await renderRun(provider);
    const getRunLog = provider.getRunLog.bind(provider);
    provider.getRunLog = async () => {
      throw new Error("service down");
    };
    await el.refresh();
    await el.updateComplete;
    provider.getRunLog = async (id: string) => ({
      ...(await getRunLog()),
      run_id: id,
    });
    el.runId = "run-8";
    await waitUntil(
      () =>
        (el as unknown as { run: RunLog | null }).run?.run_id === "run-8" &&
        el.shadowRoot?.querySelector("ecc-utils-design-tabs"),
      "run-8 wasn't shown"
    );
    expect(
      el.shadowRoot?.querySelector('[data-notice="refresh-error"]')
    ).to.equal(null);
  });

  it("fetches a log of a closed task that changed while the run ran", async () => {
    const task = (state: string) =>
      ({
        ...runLog(state, {}),
        task_logs: [{ name: "align", stdout: "https://wes.example.org/l/1" }],
      } as unknown as RunLog);
    const provider = new LogProvider(task("RUNNING"), ["partial", "full"]);
    const el = await renderRun(provider);
    const toggle = () =>
      (tasks(el)[0] as HTMLElement & { toggleOpen(): void }).toggleOpen();
    const taskLog = () =>
      tasks(el)[0]?.querySelector<HTMLElement & { value: string }>(
        "[data-stdout]"
      )?.value;
    toggle();
    await waitUntil(() => taskLog() === "partial", "no log");
    toggle();
    await el.updateComplete;
    provider.getRunLog = async () => task("COMPLETE");
    await el.refresh();
    await el.refresh();
    toggle();
    await waitUntil(() => taskLog() === "full", "the log wasn't fetched again");
  });

  it("loads the run if none is shown yet", async () => {
    const provider = new LogProvider(withStdout("RUNNING"), ["a"]);
    const getRunLog = provider.getRunLog.bind(provider);
    provider.getRunLog = async () => {
      throw new Error("service down");
    };
    const el = await fixture<ECCClientGa4ghWesRun>(
      html`<ecc-client-ga4gh-wes-run
        .runId=${"run-7"}
        .provider=${provider}
      ></ecc-client-ga4gh-wes-run>`
    );
    await waitUntil(
      () => el.shadowRoot?.textContent?.includes("service down"),
      "the first load didn't fail"
    );
    let calls = 0;
    provider.getRunLog = async () => {
      calls += 1;
      return getRunLog();
    };
    // Only refresh() loads it: nothing else changed
    await el.refresh();
    await el.updateComplete;
    expect(calls).to.equal(1);
    expect((el as unknown as { run: RunLog }).run.run_id).to.equal("run-7");
    expect(el.shadowRoot?.querySelector("ecc-utils-design-tabs")).to.not.equal(
      null
    );
  });

  it("asks for the run log once while a refresh is on its way", async () => {
    const provider = new LogProvider(withStdout("COMPLETE"), ["a"]);
    const el = await renderRun(provider);
    let calls = 0;
    let release: (() => void) | undefined;
    provider.getRunLog = () => {
      calls += 1;
      return new Promise<RunLog>((resolve) => {
        release = () => resolve(withStdout("COMPLETE"));
      });
    };
    const first = el.refresh();
    const second = el.refresh();
    release?.();
    await Promise.all([first, second]);
    expect(calls).to.equal(1);
  });

  it("fetches a log again whose fetch a failed refresh dropped", async () => {
    const provider = new LogProvider(withStdout("RUNNING"), []);
    let first = true;
    provider.getLog = (url: string) => {
      provider.logs.push(url);
      if (first) {
        first = false;
        return new Promise<string>(() => {
          // the answer that the refresh drops: never comes
        });
      }
      return Promise.resolve("ok");
    };
    const el = await renderRun(provider);
    await waitUntil(() => provider.logs.length === 1, "not fetched");
    provider.getRunLog = async () => {
      throw new Error("service down");
    };
    await el.refresh();
    await waitUntil(() => stdout(el) === "ok", "stuck loading");
  });

  it("keeps a log's text if fetching it again fails", async () => {
    const provider = new LogProvider(withStdout("RUNNING"), [
      "line 1",
      new HttpError(500, "HTTP 500"),
    ]);
    const el = await renderRun(provider);
    await waitUntil(() => stdout(el) === "line 1", "no log");
    await el.refresh();
    await waitUntil(() => provider.logs.length === 2, "not fetched again");
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(stdout(el)).to.equal("line 1");
  });

  it("reports a log still missing after the run ended as an error", async () => {
    const provider = new LogProvider(withStdout("RUNNING"), [
      new HttpError(404, "HTTP 404"),
      new HttpError(404, "HTTP 404"),
    ]);
    const el = await renderRun(provider);
    await waitUntil(() => pending(el), "no pending notice");
    provider.getRunLog = async () => withStdout("COMPLETE");
    await el.refresh();
    await waitUntil(
      () => stdout(el)?.startsWith("Error loading log"),
      "no error"
    );
    expect(pending(el)?.textContent).to.equal(undefined);
  });
});

const RUN_FILE =
  "https://wes.example.org/ga4gh/wes/v1/runs/run-7/files/outputs/provenance/t1.json";

/** An output provider that accepts the service's run files. */
const runFileProvider = (
  response: () => Response = () => new Response('{"a":1}', { status: 200 })
) => ({
  accepts: sinon.spy((uri: string) =>
    uri.startsWith("https://wes.example.org/ga4gh/wes/v1/runs/")
  ),
  // Spies take the arguments as they are called (`firstCall.args`)
  fetchOutput: sinon.spy(async () => response()),
  getDownloadUrl: sinon.spy(async () => "https://storage.example.org/signed"),
});

/** A run with one task whose system logs name files. */
const withSystemLogs = (lines: string[], state = "COMPLETE"): RunLog =>
  ({
    ...runLog(state, {}),
    task_logs: [{ id: "t1", name: "align", system_logs: lines }],
  } as unknown as RunLog);

const runFiles = (el: ECCClientGa4ghWesRun) => [
  ...(el.shadowRoot?.querySelectorAll<HTMLElement>("[data-run-file]") ?? []),
];

const runFileLabels = (el: ECCClientGa4ghWesRun) =>
  runFiles(el).map((file) =>
    file.querySelector("[data-run-file-label]")?.textContent?.trim()
  );

/** Renders a run and opens its first task (files show for open tasks). */
async function renderFiles(
  provider: WesProvider,
  outputProvider?: WesOutputProvider,
  allowedSchemes?: string[]
): Promise<ECCClientGa4ghWesRun> {
  const el = await renderRun(provider, outputProvider, allowedSchemes);
  (tasks(el)[0] as HTMLElement & { toggleOpen(): void }).toggleOpen();
  await el.updateComplete;
  return el;
}

const button = (el: ECCClientGa4ghWesRun, name: string) =>
  runFiles(el)[0].querySelector<HTMLElement>(`[data-run-file-${name}]`);

const content = (el: ECCClientGa4ghWesRun) =>
  runFiles(el)[0]?.querySelector<HTMLElement & { value: string }>(
    "[data-run-file-content]"
  )?.value;

describe("ecc-client-ga4gh-wes-run files in system logs", () => {
  afterEach(() => {
    sinon.restore();
  });

  it("offers the files that the output provider accepts", async () => {
    const lines = [
      `provenance: ${RUN_FILE}`,
      "elsewhere: https://other.example.org/x.json.",
      `again (${RUN_FILE}).`,
    ];
    const provider = runFileProvider();
    const el = await renderFiles(
      new FakeProvider(withSystemLogs(lines)),
      provider
    );
    // Once, without the punctuation around it
    expect(runFiles(el).map((file) => file.dataset.runFile)).to.deep.equal([
      RUN_FILE,
    ]);
    expect((provider.accepts.firstCall.args as unknown[])[1]).to.deep.equal({
      runId: "run-7",
    });
    // The raw text stays
    expect(
      el.shadowRoot?.querySelector<HTMLElement & { value: string }>(
        "[data-system-logs]"
      )?.value
    ).to.equal(lines.join("\n"));
  });

  it("labels files by task and attempt, others by name", async () => {
    const files = "https://wes.example.org/ga4gh/wes/v1/runs/run-7/files";
    const el = await renderFiles(
      new FakeProvider(
        withSystemLogs([
          `provenance: ${files}/outputs/provenance/t1/attempt-000.json`,
          `usage: ${files}/outputs/usage/t1/attempt-000.json`,
          `log: ${files}/logs/tasks/t1/attempt-000/executor-0.stdout.log`,
          `report: ${files}/outputs/report.html`,
        ])
      ),
      runFileProvider()
    );
    expect(runFileLabels(el)).to.deep.equal([
      "provenance (task t1, attempt 0)",
      "usage (task t1, attempt 0)",
      "executor-0.stdout.log (task t1, attempt 0)",
      "report.html",
    ]);
  });

  it("shows markup in a file's key as text", async () => {
    const el = await renderFiles(
      new FakeProvider(
        withSystemLogs([
          "https://wes.example.org/ga4gh/wes/v1/runs/run-7/files/outputs/usage/%3Cimg%20src=x%3E/attempt-000.json",
        ])
      ),
      runFileProvider()
    );
    expect(runFileLabels(el)).to.deep.equal([
      "usage (task <img src=x>, attempt 0)",
    ]);
    expect(runFiles(el)[0].querySelector("img")).to.equal(null);
  });

  it("offers files only for open tasks", async () => {
    const provider = runFileProvider();
    const el = await renderRun(
      new FakeProvider(withSystemLogs([RUN_FILE])),
      provider
    );
    expect(runFiles(el)).to.have.length(0);
    expect(provider.accepts.callCount).to.equal(0);
  });

  it("offers at most 20 files of a task", async () => {
    const lines = Array.from(
      { length: 25 },
      (_, i) => `https://wes.example.org/ga4gh/wes/v1/runs/run-7/files/f${i}`
    );
    const el = await renderFiles(
      new FakeProvider(withSystemLogs(lines)),
      runFileProvider()
    );
    expect(runFiles(el)).to.have.length(20);
  });

  it("points to the files from the system logs", async () => {
    const el = await renderFiles(
      new FakeProvider(withSystemLogs([`provenance: ${RUN_FILE}`])),
      runFileProvider()
    );
    const hint = el.shadowRoot?.querySelector("[data-system-logs-hint]");
    expect(hint?.textContent).to.contain("from this list");
    expect(hint?.textContent).to.contain("login");
  });

  it("gives no such hint without files to offer", async () => {
    const { fetchOutput, getDownloadUrl } = runFileProvider();
    const el = await renderFiles(new FakeProvider(withSystemLogs([RUN_FILE])), {
      fetchOutput,
      getDownloadUrl,
    });
    expect(el.shadowRoot?.querySelector("[data-system-logs-hint]")).to.equal(
      null
    );
  });

  it("offers nothing if the output provider has no accepts()", async () => {
    const { fetchOutput, getDownloadUrl } = runFileProvider();
    const el = await renderFiles(new FakeProvider(withSystemLogs([RUN_FILE])), {
      fetchOutput,
      getDownloadUrl,
    });
    expect(runFiles(el)).to.have.length(0);
  });

  it("offers nothing whose scheme isn't allowed", async () => {
    const el = await renderFiles(
      new FakeProvider(
        withSystemLogs(["http://wes.example.org/ga4gh/wes/v1/runs/x/files/y"])
      ),
      runFileProvider()
    );
    expect(runFiles(el)).to.have.length(0);
  });

  it("offers nothing if accepts() throws", async () => {
    const provider = {
      ...runFileProvider(),
      accepts: () => {
        throw new Error("broken");
      },
    };
    const el = await renderFiles(
      new FakeProvider(withSystemLogs([RUN_FILE])),
      provider
    );
    expect(runFiles(el)).to.have.length(0);
  });

  it("shows a file through the output provider", async () => {
    const provider = runFileProvider();
    const el = await renderFiles(
      new FakeProvider(withSystemLogs([RUN_FILE])),
      provider
    );
    button(el, "view")?.click();
    await waitUntil(() => content(el), "the file wasn't shown");
    expect(content(el)).to.equal('{\n  "a": 1\n}');
    expect(provider.fetchOutput.firstCall.args[0]).to.equal(RUN_FILE);
    // Hidden again with the same button
    button(el, "view")?.click();
    await el.updateComplete;
    expect(content(el)).to.equal(undefined);
  });

  it("shows invalid JSON as it is", async () => {
    const el = await renderFiles(
      new FakeProvider(withSystemLogs([RUN_FILE])),
      runFileProvider(() => new Response("{not json", { status: 200 }))
    );
    button(el, "view")?.click();
    await waitUntil(() => content(el), "the file wasn't shown");
    expect(content(el)).to.equal("{not json");
  });

  it("shows the start of a large file, with a hint", async () => {
    const big = "x".repeat(1024 * 1024 + 10);
    const el = await renderFiles(
      new FakeProvider(
        withSystemLogs([
          "https://wes.example.org/ga4gh/wes/v1/runs/run-7/files/big.log",
        ])
      ),
      runFileProvider(() => new Response(big, { status: 200 }))
    );
    button(el, "view")?.click();
    await waitUntil(() => content(el), "the file wasn't shown");
    expect(content(el)).to.have.length(1024 * 1024);
    expect(runFiles(el)[0].textContent).to.contain("Only the first");
  });

  it("drops a file that arrives after it was hidden", async () => {
    let release: ((response: Response) => void) | undefined;
    let signal: AbortSignal | undefined;
    const provider = {
      ...runFileProvider(),
      fetchOutput: (_uri: string, init?: { signal?: AbortSignal }) => {
        signal = init?.signal;
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      },
    };
    const el = await renderFiles(
      new FakeProvider(withSystemLogs([RUN_FILE])),
      provider
    );
    button(el, "view")?.click();
    await waitUntil(() => release !== undefined, "not fetched");
    button(el, "view")?.click();
    await el.updateComplete;
    expect(signal?.aborted).to.equal(true);
    release?.(new Response('{"late":true}', { status: 200 }));
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    expect(content(el)).to.equal(undefined);
    expect(button(el, "view")?.textContent).to.contain("View");
  });

  it("reports a file that can't be fetched", async () => {
    const el = await renderFiles(
      new FakeProvider(withSystemLogs([RUN_FILE])),
      runFileProvider(() => new Response("", { status: 403 }))
    );
    button(el, "view")?.click();
    await waitUntil(
      () => runFiles(el)[0].querySelector("[data-run-file-error]"),
      "no error"
    );
    expect(
      runFiles(el)[0].querySelector("[data-run-file-error]")?.textContent
    ).to.contain("HTTP 403");
  });

  it("keeps a file shown on refresh()", async () => {
    const provider = runFileProvider();
    const wes = new FakeProvider(withSystemLogs([RUN_FILE], "RUNNING"));
    const el = await renderFiles(wes, provider);
    button(el, "view")?.click();
    await waitUntil(() => content(el), "the file wasn't shown");
    await el.refresh();
    await el.updateComplete;
    expect(content(el)).to.equal('{\n  "a": 1\n}');
  });

  it("hides the files of an output provider that was replaced", async () => {
    const el = await renderFiles(
      new FakeProvider(withSystemLogs([RUN_FILE])),
      runFileProvider()
    );
    button(el, "view")?.click();
    await waitUntil(() => content(el), "the file wasn't shown");
    el.outputProvider = runFileProvider(
      () => new Response("other", { status: 200 })
    );
    await el.updateComplete;
    expect(content(el)).to.equal(undefined);
  });

  it("aborts files that load when the element is removed", async () => {
    let signal: AbortSignal | undefined;
    const provider = {
      ...runFileProvider(),
      fetchOutput: (_uri: string, init?: { signal?: AbortSignal }) => {
        signal = init?.signal;
        return new Promise<Response>(() => {
          // never answers
        });
      },
    };
    const el = await renderFiles(
      new FakeProvider(withSystemLogs([RUN_FILE])),
      provider
    );
    button(el, "view")?.click();
    await waitUntil(() => signal !== undefined, "not fetched");
    el.remove();
    expect(signal?.aborted).to.equal(true);
  });

  describe("download", () => {
    let clicked: string[];

    beforeEach(() => {
      clicked = [];
      sinon
        .stub(HTMLAnchorElement.prototype, "click")
        .callsFake(function record(this: HTMLAnchorElement) {
          clicked.push(this.href);
          expect(this.hasAttribute("download")).to.equal(true);
        });
    });

    it("downloads a file by the URL that the output provider returns", async () => {
      const provider = runFileProvider();
      const el = await renderFiles(
        new FakeProvider(withSystemLogs([RUN_FILE])),
        provider
      );
      button(el, "download")?.click();
      await waitUntil(() => clicked.length === 1, "no download");
      expect(provider.getDownloadUrl.firstCall.args[0]).to.equal(RUN_FILE);
      expect(clicked[0]).to.equal("https://storage.example.org/signed");
    });

    it("downloads by a download link with an expiry", async () => {
      const provider = {
        ...runFileProvider(),
        getDownloadUrl: async () => ({
          url: "https://storage.example.org/signed?x=1",
          expiresAt: "2026-12-08T13:15:00Z",
        }),
      };
      const el = await renderFiles(
        new FakeProvider(withSystemLogs([RUN_FILE])),
        provider
      );
      button(el, "download")?.click();
      await waitUntil(() => clicked.length === 1, "no download");
      expect(clicked[0]).to.equal("https://storage.example.org/signed?x=1");
    });

    it("refuses download URLs that aren't http or https", async () => {
      const provider = {
        ...runFileProvider(),
        // eslint-disable-next-line no-script-url
        getDownloadUrl: async () => "javascript:alert(1)",
      };
      const el = await renderFiles(
        new FakeProvider(withSystemLogs([RUN_FILE])),
        provider
      );
      button(el, "download")?.click();
      await waitUntil(
        () => runFiles(el)[0].querySelector("[data-run-file-error]"),
        "no error"
      );
      expect(clicked).to.deep.equal([]);
    });

    it("reports a download URL that can't be had", async () => {
      const provider = {
        ...runFileProvider(),
        getDownloadUrl: async () => {
          throw new Error("no link");
        },
      };
      const el = await renderFiles(
        new FakeProvider(withSystemLogs([RUN_FILE])),
        provider
      );
      button(el, "download")?.click();
      await waitUntil(
        () => runFiles(el)[0].querySelector("[data-run-file-error]"),
        "no error"
      );
      expect(
        runFiles(el)[0].querySelector("[data-run-file-error]")?.textContent
      ).to.contain("Download failed: no link");
    });

    it("downloads a file although the run was refreshed meanwhile", async () => {
      let release: ((url: string) => void) | undefined;
      const provider = {
        ...runFileProvider(),
        getDownloadUrl: () =>
          new Promise<string>((resolve) => {
            release = resolve;
          }),
      };
      const el = await renderFiles(
        new FakeProvider(withSystemLogs([RUN_FILE], "RUNNING")),
        provider
      );
      button(el, "download")?.click();
      await waitUntil(() => release !== undefined, "not asked");
      await el.refresh();
      release?.("https://storage.example.org/signed");
      await waitUntil(() => clicked.length === 1, "no download");
    });

    it("drops a download URL of an earlier run", async () => {
      let release: ((url: string) => void) | undefined;
      const provider = {
        ...runFileProvider(),
        getDownloadUrl: () =>
          new Promise<string>((resolve) => {
            release = resolve;
          }),
      };
      const wes = new FakeProvider(withSystemLogs([RUN_FILE]));
      const el = await renderFiles(wes, provider);
      button(el, "download")?.click();
      await waitUntil(() => release !== undefined, "not asked");
      el.runId = "run-8";
      await el.updateComplete;
      release?.("https://storage.example.org/late");
      await new Promise((resolve) => {
        setTimeout(resolve, 50);
      });
      expect(clicked).to.deep.equal([]);
    });
  });
});

/** The note shown in place of a log stream, if any. */
const logNote = (el: ECCClientGa4ghWesRun, stream: "stdout" | "stderr") =>
  el.shadowRoot?.querySelector<HTMLElement>(
    `[data-log-note][data-log-stream="${stream}"]`
  );

/** A run in `state` whose run log is `log`. */
const withRunLog = (state: string, log: Record<string, unknown>): RunLog =>
  ({ ...runLog(state, {}), run_log: log } as unknown as RunLog);

/**
 * A run in `state` with one task whose log is `task`, and no run log (so
 * that the streams shown are the task's).
 */
const withTask = (state: string, task: Record<string, unknown>): RunLog =>
  ({
    ...runLog(state, {}),
    run_log: null,
    task_logs: [{ name: "align", ...task }],
  } as unknown as RunLog);

/** Renders a run and opens its first task. */
async function renderOpenTask(provider: WesProvider) {
  const el = await renderRun(provider);
  (tasks(el)[0] as HTMLElement & { toggleOpen(): void }).toggleOpen();
  await el.updateComplete;
  return el;
}

describe("ecc-client-ga4gh-wes-run log streams", () => {
  it("says that missing streams of a running run aren't available yet", async () => {
    const el = await renderRun(new FakeProvider(withRunLog("RUNNING", {})));
    for (const stream of ["stdout", "stderr"] as const) {
      expect(logNote(el, stream)?.textContent?.trim()).to.equal(
        "Log not available yet."
      );
      expect(logNote(el, stream)?.dataset.logNote).to.equal("pending");
    }
  });

  it("says the same for a stream whose URL answers 404 while running", async () => {
    const el = await renderRun(
      new LogProvider(withRunLog("RUNNING", { stderr: STDOUT }), [
        new HttpError(404, "HTTP 404"),
      ])
    );
    await waitUntil(
      () => logNote(el, "stderr")?.dataset.logNote === "pending",
      "no pending notice"
    );
    expect(logNote(el, "stderr")?.textContent?.trim()).to.equal(
      "Log not available yet."
    );
    expect(logNote(el, "stdout")?.textContent?.trim()).to.equal(
      "Log not available yet."
    );
  });

  it("says that a run that has ended has no stream", async () => {
    const el = await renderRun(
      new LogProvider(withRunLog("COMPLETE", { stdout: STDOUT }), ["hi"])
    );
    await waitUntil(() => stdout(el) === "hi", "the log wasn't shown");
    expect(logNote(el, "stdout")?.dataset.logNote).to.equal(undefined);
    expect(logNote(el, "stderr")?.textContent?.trim()).to.equal(
      "No standard error."
    );
    expect(logNote(el, "stderr")?.dataset.logNote).to.equal("missing");
  });

  it("says that a log is empty", async () => {
    const el = await renderRun(
      new LogProvider(withRunLog("RUNNING", { stdout: STDOUT }), [""])
    );
    await waitUntil(
      () => logNote(el, "stdout")?.dataset.logNote === "empty",
      "no empty note"
    );
    expect(logNote(el, "stdout")?.textContent?.trim()).to.equal(
      "The log is empty."
    );
  });

  it("shows a stream that appears on refresh()", async () => {
    const provider = new LogProvider(withRunLog("RUNNING", {}), ["hello"]);
    const el = await renderRun(provider);
    expect(logNote(el, "stdout")?.dataset.logNote).to.equal("pending");
    provider.getRunLog = async () => withRunLog("RUNNING", { stdout: STDOUT });
    await el.refresh();
    await waitUntil(() => stdout(el) === "hello", "the log wasn't shown");
    expect(logNote(el, "stdout")?.dataset.logNote).to.equal(undefined);
  });

  it("says that a task's streams aren't available yet while it runs", async () => {
    const el = await renderOpenTask(
      new FakeProvider(
        withTask("RUNNING", { start_time: "2026-12-07T10:00:00Z" })
      )
    );
    expect(logNote(el, "stdout")?.dataset.logNote).to.equal("pending");
    expect(logNote(el, "stderr")?.dataset.logNote).to.equal("pending");
  });

  it("says that a task that has ended has no stream", async () => {
    const el = await renderOpenTask(
      new FakeProvider(
        withTask("RUNNING", {
          start_time: "2026-12-07T10:00:00Z",
          end_time: "2026-12-07T10:01:00Z",
        })
      )
    );
    expect(logNote(el, "stdout")?.textContent?.trim()).to.equal(
      "No standard output."
    );
    expect(logNote(el, "stderr")?.textContent?.trim()).to.equal(
      "No standard error."
    );
  });

  it("reports a 404 of a task that has ended as an error", async () => {
    const el = await renderOpenTask(
      new LogProvider(
        withTask("RUNNING", {
          start_time: "2026-12-07T10:00:00Z",
          end_time: "2026-12-07T10:01:00Z",
          stdout: STDOUT,
        }),
        [new HttpError(404, "HTTP 404")]
      )
    );
    await waitUntil(
      () => stdout(el)?.startsWith("Error loading log"),
      "no error"
    );
    expect(pending(el)?.textContent).to.equal(undefined);
  });

  it("says that a task that never started didn't run", async () => {
    const el = await renderOpenTask(
      new FakeProvider(withTask("SYSTEM_ERROR", {}))
    );
    for (const stream of ["stdout", "stderr"] as const) {
      expect(logNote(el, stream)?.textContent?.trim()).to.equal(
        "No output: the task didn't run."
      );
      expect(logNote(el, stream)?.dataset.logNote).to.equal("not-run");
    }
  });

  it("says that a task with an end time but no start time didn't run", async () => {
    const el = await renderOpenTask(
      new FakeProvider(
        withTask("RUNNING", { end_time: "2026-12-07T10:01:00Z" })
      )
    );
    expect(logNote(el, "stdout")?.dataset.logNote).to.equal("not-run");
  });

  it("takes a task of a run that has ended as ended", async () => {
    const el = await renderOpenTask(
      new FakeProvider(
        withTask("COMPLETE", { start_time: "2026-12-07T10:00:00Z" })
      )
    );
    expect(logNote(el, "stdout")?.textContent?.trim()).to.equal(
      "No standard output."
    );
    expect(logNote(el, "stderr")?.dataset.logNote).to.equal("missing");
  });

  it("says that a running task's log isn't available yet on a 404", async () => {
    const el = await renderOpenTask(
      new LogProvider(
        withTask("RUNNING", {
          start_time: "2026-12-07T10:00:00Z",
          stdout: STDOUT,
        }),
        [new HttpError(404, "HTTP 404")]
      )
    );
    await waitUntil(
      () => logNote(el, "stdout")?.dataset.logNote === "pending",
      "no pending notice"
    );
  });

  it("reports a 404 as an error once a running task has ended", async () => {
    const task = { start_time: "2026-12-07T10:00:00Z", stdout: STDOUT };
    const provider = new LogProvider(withTask("RUNNING", task), [
      new HttpError(404, "HTTP 404"),
      new HttpError(404, "HTTP 404"),
    ]);
    const el = await renderOpenTask(provider);
    await waitUntil(
      () => logNote(el, "stdout")?.dataset.logNote === "pending",
      "no pending notice"
    );
    provider.getRunLog = async () =>
      withTask("RUNNING", { ...task, end_time: "2026-12-07T10:01:00Z" });
    await el.refresh();
    await waitUntil(
      () => stdout(el)?.startsWith("Error loading log"),
      "no error"
    );
  });

  it("shows a task's new inline log when it ends with other text", async () => {
    const provider = new FakeProvider(
      withTask("COMPLETE", {
        start_time: "2026-12-07T10:00:00Z",
        stdout: "x ended",
      })
    );
    const el = await renderOpenTask(provider);
    expect(stdout(el)).to.equal("x ended");
    provider.getRunLog = async () =>
      withTask("COMPLETE", {
        start_time: "2026-12-07T10:00:00Z",
        end_time: "2026-12-07T10:01:00Z",
        stdout: "x",
      });
    await el.refresh();
    await el.updateComplete;
    expect(stdout(el)).to.equal("x");
  });

  it("takes a log of only whitespace as empty", async () => {
    const el = await renderRun(
      new LogProvider(withRunLog("COMPLETE", { stdout: STDOUT }), ["\n"])
    );
    await waitUntil(
      () => logNote(el, "stdout")?.dataset.logNote === "empty",
      "no empty note"
    );
  });

  it("says that a task's log is empty", async () => {
    const el = await renderOpenTask(
      new LogProvider(
        withTask("COMPLETE", {
          start_time: "2026-12-07T10:00:00Z",
          stdout: STDOUT,
        }),
        [""]
      )
    );
    await waitUntil(
      () => logNote(el, "stdout")?.dataset.logNote === "empty",
      "no empty note"
    );
  });
});

/** The outputs shown, with the schema each one got. */
const shownWithSchema = (el: ECCClientGa4ghWesRun) =>
  [
    ...(el.shadowRoot?.querySelectorAll<ECCClientGa4ghWesRunOutput>(
      "ecc-client-ga4gh-wes-run-output"
    ) ?? []),
  ].map((output) => ({
    name: output.name,
    value: output.value,
    schema: output.schema,
  }));

const rawOutputs = (el: ECCClientGa4ghWesRun) =>
  el.shadowRoot?.querySelector<HTMLElement & { value: string }>(
    "[data-raw-outputs]"
  )?.value;

describe("ecc-client-ga4gh-wes-run outputs without a schema", () => {
  const FILES = "https://wes.example.org/ga4gh/wes/v1/runs/run-7/files";
  const REPORT = `${FILES}/r.html`;
  const BAM = `${FILES}/a.bam`;
  const TABLE = `${FILES}/t.tsv`;

  /** Renders a run with `outputs` and an output provider. */
  const renderOutputs = (
    outputs: unknown,
    {
      state = "COMPLETE",
      outputProvider = runFileProvider(),
      allowedSchemes,
    }: {
      state?: string;
      outputProvider?: WesOutputProvider;
      allowedSchemes?: string[];
    } = {}
  ) =>
    renderRun(
      new FakeProvider(runLog(state, outputs)),
      outputProvider,
      allowedSchemes
    );

  afterEach(() => {
    sinon.restore();
  });

  it("lists outputs that are file URLs, and others as values", async () => {
    const el = await renderOutputs({
      report: REPORT,
      reads: [BAM, BAM],
      tables: [TABLE, TABLE],
      counts: 3,
    });
    await waitUntil(() => shownWithSchema(el).length === 4, "not listed");
    const file = { type: "string", "x-ga4gh-file": { kind: "file" } };
    expect(shownWithSchema(el)).to.deep.equal([
      {
        name: "report",
        value: REPORT,
        schema: {
          ...file,
          title: "report",
          "x-ga4gh-ui-widget": "html-viewer",
        },
      },
      {
        name: "reads",
        value: [BAM, BAM],
        schema: { type: "array", title: "reads", items: file },
      },
      {
        name: "tables",
        value: [TABLE, TABLE],
        schema: {
          type: "array",
          title: "tables",
          items: { ...file, "x-ga4gh-ui-widget": "table-viewer" },
        },
      },
      { name: "counts", value: 3, schema: { title: "counts" } },
    ]);
    expect(rawOutputs(el)).to.equal(undefined);
  });

  it("gives a list of files of different kinds no viewer", async () => {
    const el = await renderOutputs({ mixed: [REPORT, TABLE] });
    await waitUntil(() => shownWithSchema(el).length === 1, "not listed");
    expect(shownWithSchema(el)[0].schema).to.deep.equal({
      type: "array",
      title: "mixed",
      items: { type: "string", "x-ga4gh-file": { kind: "file" } },
    });
  });

  it("shows a report through the output provider", async () => {
    const outputProvider = runFileProvider(
      () => new Response("<p>hi</p>", { status: 200 })
    );
    const el = await renderOutputs({ report: REPORT }, { outputProvider });
    await waitUntil(() => shownWithSchema(el).length === 1, "not listed");
    const output = el.shadowRoot?.querySelector<ECCClientGa4ghWesRunOutput>(
      "ecc-client-ga4gh-wes-run-output"
    );
    expect(output?.provider).to.equal(outputProvider);
    expect(output?.allowedSchemes).to.deep.equal(["drs", "https"]);
    await waitUntil(
      () => outputProvider.fetchOutput.callCount > 0,
      "not fetched"
    );
    expect(
      (outputProvider.fetchOutput.firstCall.args as unknown[])[0]
    ).to.equal(REPORT);
  });

  it("shows the raw outputs as JSON on request, and the list again", async () => {
    const el = await renderOutputs({ report: REPORT });
    await waitUntil(() => shownWithSchema(el).length === 1, "not listed");
    const toggle = () =>
      el.shadowRoot?.querySelector<HTMLElement>("[data-show-json]");
    toggle()?.click();
    await el.updateComplete;
    expect(rawOutputs(el)).to.contain(REPORT);
    expect(shownWithSchema(el)).to.deep.equal([]);
    expect(toggle()?.textContent?.trim()).to.equal("Show as list");
    toggle()?.click();
    await el.updateComplete;
    expect(shownWithSchema(el).length).to.equal(1);
  });

  it("takes only URLs that the output provider accepts as files", async () => {
    const el = await renderOutputs({
      elsewhere: "https://other.example.org/r.html",
    });
    expect(rawOutputs(el)).to.contain("other.example.org");
    expect(shownWithSchema(el)).to.deep.equal([]);
  });

  it("lists nothing without an output provider that decides", async () => {
    const { fetchOutput, getDownloadUrl } = runFileProvider();
    const el = await renderOutputs(
      { report: REPORT },
      { outputProvider: { fetchOutput, getDownloadUrl } }
    );
    expect(rawOutputs(el)).to.contain(REPORT);
    const none = await renderRun(
      new FakeProvider(runLog("COMPLETE", { report: REPORT }))
    );
    expect(rawOutputs(none)).to.contain(REPORT);
  });

  it("lists nothing if accepts() throws", async () => {
    const el = await renderOutputs(
      { report: REPORT },
      {
        outputProvider: {
          ...runFileProvider(),
          accepts: () => {
            throw new Error("broken");
          },
        },
      }
    );
    expect(rawOutputs(el)).to.contain(REPORT);
  });

  it("takes only URIs whose scheme is allowed as files", async () => {
    const accepting = { ...runFileProvider(), accepts: () => true };
    const el = await renderOutputs(
      { report: "s3://bucket/r.html", other: [REPORT, 1] },
      { outputProvider: accepting }
    );
    expect(rawOutputs(el)).to.contain("s3://bucket/r.html");
    expect(shownWithSchema(el)).to.deep.equal([]);
  });

  it("follows the app's allowed schemes", async () => {
    const accepting = { ...runFileProvider(), accepts: () => true };
    const el = await renderOutputs(
      { report: "s3://bucket/r" },
      { outputProvider: accepting, allowedSchemes: ["s3"] }
    );
    await waitUntil(() => shownWithSchema(el).length === 1, "not listed");
    expect(shownWithSchema(el)[0].schema).to.have.property("x-ga4gh-file");
  });

  it("says that outputs of a run that didn't complete may be incomplete", async () => {
    const el = await renderOutputs(
      { report: REPORT },
      { state: "EXECUTOR_ERROR" }
    );
    await waitUntil(() => shownWithSchema(el).length === 1, "not listed");
    expect(notice(el, "partial")?.textContent?.trim()).to.equal(
      "The run didn't complete (EXECUTOR_ERROR): these outputs may be incomplete."
    );
    const complete = await renderOutputs({ report: REPORT });
    await waitUntil(() => shownWithSchema(complete).length === 1, "not listed");
    expect(notice(complete, "partial")).to.equal(null);
  });

  it("ignores allowed schemes that aren't text", async () => {
    const el = await renderOutputs(
      { report: REPORT },
      { allowedSchemes: ["https", null] as unknown as string[] }
    );
    await waitUntil(() => shownWithSchema(el).length === 1, "not listed");
  });

  it("shows very long lists of files as JSON", async () => {
    const el = await renderOutputs({
      many: Array.from({ length: 1001 }, () => BAM),
    });
    expect(rawOutputs(el)).to.contain("a.bam");
    expect(shownWithSchema(el)).to.deep.equal([]);
  });

  it("lists outputs only once the run has ended", async () => {
    const el = await renderOutputs({ report: REPORT }, { state: "RUNNING" });
    expect(rawOutputs(el)).to.contain(REPORT);
    expect(shownWithSchema(el)).to.deep.equal([]);
  });

  it("keeps showing outputs without files as JSON", async () => {
    const el = await renderOutputs({ counts: 3, empty: [] });
    expect(rawOutputs(el)).to.contain("counts");
    expect(el.shadowRoot?.querySelector("[data-show-json]")).to.equal(null);
  });

  it("shows outputs that aren't an object as JSON", async () => {
    const el = await renderOutputs([REPORT]);
    expect(rawOutputs(el)).to.contain(REPORT);
    expect(shownWithSchema(el)).to.deep.equal([]);
  });

  it("lists the outputs of another run again after JSON was shown", async () => {
    const el = await renderOutputs({ report: REPORT });
    await waitUntil(() => shownWithSchema(el).length === 1, "not listed");
    el.shadowRoot?.querySelector<HTMLElement>("[data-show-json]")?.click();
    await el.updateComplete;
    expect(shownWithSchema(el)).to.deep.equal([]);
    el.runId = "run-8";
    await waitUntil(() => shownWithSchema(el).length === 1, "not listed");
  });
});

/** The note that a log pane shows only the end of its log, if any. */
const truncatedNote = (el: ECCClientGa4ghWesRun, stream = "stdout") =>
  el.shadowRoot?.querySelector<HTMLElement>(
    `[data-log-truncated][data-log-stream="${stream}"]`
  );

/** The Download button of a log pane, if any. */
const logDownload = (el: ECCClientGa4ghWesRun, stream = "stdout") =>
  el.shadowRoot?.querySelector<HTMLElement>(
    `[data-log-download][data-log-stream="${stream}"]`
  );

describe("ecc-client-ga4gh-wes-run whole logs", () => {
  const LOG_URL = "https://wes.example.org/ga4gh/wes/v1/runs/run-7/files/log";

  afterEach(() => {
    sinon.restore();
  });

  it("says when a log shows only its end, with sizes", async () => {
    const el = await renderRun(
      new LogProvider(withRunLog("COMPLETE", { stdout: LOG_URL }), [
        { text: "x".repeat(64 * 1024), size: 200 * 1024, truncated: true },
      ])
    );
    await waitUntil(() => truncatedNote(el), "no note");
    expect(truncatedNote(el)?.textContent?.trim()).to.equal(
      "Showing the last 64 KiB of 200 KiB."
    );
    expect(stdout(el)).to.equal("x".repeat(64 * 1024));
  });

  it("says so without the size if the provider doesn't know it", async () => {
    const el = await renderRun(
      new LogProvider(withRunLog("COMPLETE", { stdout: LOG_URL }), [
        { text: "tail", truncated: true },
      ])
    );
    await waitUntil(() => truncatedNote(el), "no note");
    expect(truncatedNote(el)?.textContent?.trim()).to.equal(
      "Showing only the end of the log."
    );
  });

  it("says nothing for a whole log, also given as an object", async () => {
    const el = await renderRun(
      new LogProvider(withRunLog("COMPLETE", { stdout: LOG_URL }), [
        { text: "all", size: 3 },
      ])
    );
    await waitUntil(() => stdout(el) === "all", "not shown");
    expect(truncatedNote(el)).to.equal(null);
  });

  it("downloads a log that the output provider accepts", async () => {
    const clicked: string[] = [];
    sinon
      .stub(HTMLAnchorElement.prototype, "click")
      .callsFake(function record(this: HTMLAnchorElement) {
        clicked.push(this.href);
      });
    const outputProvider = runFileProvider();
    const el = await renderRun(
      new LogProvider(withRunLog("COMPLETE", { stdout: LOG_URL }), ["log"]),
      outputProvider
    );
    await waitUntil(() => logDownload(el), "no button");
    expect(
      outputProvider.accepts.calledWith(LOG_URL, { runId: "run-7" } as never)
    ).to.equal(true);
    logDownload(el)?.click();
    await waitUntil(() => clicked.length === 1, "no download");
    expect(outputProvider.getDownloadUrl.firstCall.args[0]).to.equal(LOG_URL);
    expect(clicked[0]).to.equal("https://storage.example.org/signed");
  });

  it("offers no download for a log the output provider doesn't accept", async () => {
    const el = await renderRun(
      new LogProvider(
        withRunLog("COMPLETE", { stdout: "https://other.example.org/log" }),
        ["log"]
      ),
      runFileProvider()
    );
    await waitUntil(() => stdout(el) === "log", "not shown");
    expect(logDownload(el)).to.equal(null);
  });

  it("offers no download without an output provider", async () => {
    const el = await renderRun(
      new LogProvider(withRunLog("COMPLETE", { stdout: LOG_URL }), ["log"])
    );
    await waitUntil(() => stdout(el) === "log", "not shown");
    expect(logDownload(el)).to.equal(null);
  });

  it("drops the note when a refresh brings the whole log", async () => {
    const provider = new LogProvider(
      withRunLog("RUNNING", { stdout: LOG_URL }),
      [{ text: "tail", size: 20 * 1024, truncated: true }, "whole"]
    );
    const el = await renderRun(provider);
    await waitUntil(() => truncatedNote(el), "no note");
    await el.refresh();
    await waitUntil(() => stdout(el) === "whole", "not refreshed");
    expect(truncatedNote(el)).to.equal(null);
  });

  it("drops the note when the log can't be loaded again", async () => {
    const provider = new LogProvider(
      withRunLog("RUNNING", { stdout: LOG_URL }),
      [
        { text: "tail", size: 20 * 1024, truncated: true },
        new HttpError(404, "HTTP 404"),
        new HttpError(500, "HTTP 500"),
      ]
    );
    const el = await renderRun(provider);
    await waitUntil(() => truncatedNote(el), "no note");
    await el.refresh();
    await waitUntil(
      () => logNote(el, "stdout")?.dataset.logNote === "pending",
      "not pending"
    );
    await el.refresh();
    await waitUntil(
      () => stdout(el)?.startsWith("Error loading log"),
      "no error"
    );
    expect(truncatedNote(el)).to.equal(null);
  });

  it("says so without sizes if the size is below what is shown", async () => {
    const el = await renderRun(
      new LogProvider(withRunLog("COMPLETE", { stdout: LOG_URL }), [
        { text: "x".repeat(2048), size: 100, truncated: true },
      ])
    );
    await waitUntil(() => truncatedNote(el), "no note");
    expect(truncatedNote(el)?.textContent?.trim()).to.equal(
      "Showing only the end of the log."
    );
  });

  it("gives small sizes with one decimal", async () => {
    const el = await renderRun(
      new LogProvider(withRunLog("COMPLETE", { stdout: LOG_URL }), [
        { text: "x".repeat(300), size: 1536, truncated: true },
      ])
    );
    await waitUntil(() => truncatedNote(el), "no note");
    expect(truncatedNote(el)?.textContent?.trim()).to.equal(
      "Showing the last 0.3 KiB of 1.5 KiB."
    );
  });

  it("takes odd answers of getLog() safely", async () => {
    const el = await renderRun(
      new LogProvider(withRunLog("COMPLETE", { stdout: LOG_URL }), [
        { truncated: true, size: -1 } as unknown as LogText,
      ])
    );
    await waitUntil(
      () => logNote(el, "stdout")?.dataset.logNote === "empty",
      "no empty note"
    );
    expect(truncatedNote(el)).to.equal(null);
  });

  it("says that a task's log shows only its end", async () => {
    const el = await renderOpenTask(
      new LogProvider(
        withTask("COMPLETE", {
          start_time: "2026-12-07T10:00:00Z",
          stdout: LOG_URL,
        }),
        [{ text: "tail", size: 20 * 1024, truncated: true }]
      )
    );
    await waitUntil(() => truncatedNote(el), "no note");
  });

  it("reports a download of a log that fails under its pane", async () => {
    const outputProvider = {
      ...runFileProvider(),
      getDownloadUrl: async () => {
        throw new Error("no link");
      },
    };
    const el = await renderRun(
      new LogProvider(withRunLog("COMPLETE", { stdout: LOG_URL }), ["log"]),
      outputProvider
    );
    await waitUntil(() => logDownload(el), "no button");
    logDownload(el)?.click();
    await waitUntil(
      () =>
        el.shadowRoot?.querySelector(
          '[data-log-download-error][data-log-stream="stdout"]'
        ),
      "no error"
    );
    expect(
      el.shadowRoot?.querySelector("[data-log-download-error]")?.textContent
    ).to.contain("no link");
  });

  it("offers no download while a log isn't available yet", async () => {
    const el = await renderRun(
      new LogProvider(withRunLog("RUNNING", { stdout: LOG_URL }), [
        new HttpError(404, "HTTP 404"),
      ]),
      runFileProvider()
    );
    await waitUntil(
      () => logNote(el, "stdout")?.dataset.logNote === "pending",
      "not pending"
    );
    expect(logDownload(el)).to.equal(null);
  });
});
