import { fileName } from "../run-output/utils.js";

/**
 * The key of a file in the URL of a run-files route
 * (`.../runs/<run ID>/files/<key>`), without query and fragment. The route
 * and the key layouts below are Conquest's, not part of the WES standard;
 * keep them in step with its `internal/runfiles`.
 */
const RUN_FILE_KEY = /\/runs\/[^/]+\/files\/(.+)$/;

/** `outputs/provenance|usage/<task ID>/attempt-<NNN>.json` */
const TASK_RECORD =
  /^outputs\/(provenance|usage)\/([^/]+)\/attempt-(\d{3,})\.json$/;

/** `logs/tasks/<task ID>/attempt-<NNN>/<file>` */
const TASK_LOG = /^logs\/tasks\/([^/]+)\/attempt-(\d{3,})\/([^/]+)$/;

/**
 * A label that tells the files of a run's tasks apart: what the file is,
 * with its task and attempt, for keys laid out as task records or task
 * logs; the file name (or the URL, if it has none) for all others. The
 * parts come from the URL, so render the label as text only.
 *
 * @param url - URL of the file, e.g. as named in the system logs of a task.
 * @returns E.g. `provenance (task <task ID>, attempt 0)`.
 */
export function runFileLabel(url: string): string {
  const key = RUN_FILE_KEY.exec(url.split(/[?#]/)[0])?.[1] ?? "";
  // `fileName` of a single segment only decodes it; attempts are shown
  // without their leading zeros
  const label = (what: string, task: string, attempt: string) =>
    `${fileName(what)} (task ${fileName(task)}, attempt ${attempt.replace(
      /^0+(?=\d)/,
      ""
    )})`;
  const record = TASK_RECORD.exec(key);
  if (record) return label(record[1], record[2], record[3]);
  const log = TASK_LOG.exec(key);
  if (log) return label(log[3], log[1], log[2]);
  return fileName(url) || url;
}
