/**
 * Engine profiles: what a WES server needs in a run request beyond the
 * profile's engine bindings, kept out of the generic request builder
 * (`bindings.ts`). A profile takes the generic request and returns the
 * request for one server.
 */
import type { RunRequest } from "../providers/wes-provider.js";

/** What a profile may use besides the generic request. */
export interface EngineProfileContext {
  /** TRS descriptor type of the workflow, e.g. `NFL` */
  descriptorType: string;
  /**
   * URL of the primary descriptor at its source: the `url` of the TRS
   * descriptor (`FileWrapper.url`), e.g. a GitHub URL at a commit
   */
  primaryDescriptorUrl?: string;
}

/** Turns a generic run request into one for a particular WES server. */
export interface EngineProfile {
  /** Name of the profile, e.g. for a choice in a portal */
  name: string;
  /**
   * Returns the request for the server.
   *
   * @throws If the server can't run the workflow (e.g. a descriptor type it
   *   doesn't support, or a source it can't fetch).
   */
  apply(request: RunRequest, context: EngineProfileContext): RunRequest;
}

/** A full Git commit SHA */
const SHA = /^[0-9a-f]{40}$/;
/** A GitHub owner or repository name */
const NAME = /^[A-Za-z0-9_.-]+$/;

/** Where a primary descriptor is on GitHub: repository, commit and path. */
interface GitHubFile {
  repository: string;
  revision: string;
  path: string;
}

/**
 * Parses a GitHub URL of a file at a full commit SHA:
 * `https://raw.githubusercontent.com/<owner>/<repo>/<sha>/<path>` or
 * `https://github.com/<owner>/<repo>/(blob|raw)/<sha>/<path>`. The raw text
 * is parsed (URL parsers would resolve `..` first); paths with empty, `.`
 * or `..` segments, or with percent signs, query or fragment, are refused.
 */
function parseGitHubFile(url: string): GitHubFile {
  const raw =
    /^https:\/\/raw\.githubusercontent\.com\/([^/?#]+)\/([^/?#]+)\/([^/?#]+)\/([^?#]+)$/.exec(
      url
    );
  const web =
    /^https:\/\/github\.com\/([^/?#]+)\/([^/?#]+)\/(?:blob|raw)\/([^/?#]+)\/([^?#]+)$/.exec(
      url
    );
  const match = raw ?? web;
  if (!match) {
    throw new Error(
      "The primary descriptor isn't a GitHub file URL at a commit (raw.githubusercontent.com or github.com/.../blob/...)."
    );
  }
  const [, owner, repo, revision, path] = match;
  const repository = repo.replace(/\.git$/, "");
  if (
    !NAME.test(owner) ||
    !NAME.test(repository) ||
    [owner, repository].some((name) => /^\.+$/.test(name))
  ) {
    throw new Error("The GitHub owner or repository name isn't valid.");
  }
  if (!SHA.test(revision)) {
    throw new Error(
      "The primary descriptor must be at a full 40-character commit SHA, not a branch or tag."
    );
  }
  if (
    path.includes("%") ||
    // Control, format (e.g. bidi overrides) and separator characters
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\\]/u.test(path) ||
    path.split("/").some((segment) => segment.trim() !== segment) ||
    path.split("/").some((segment) => segment.startsWith("-")) ||
    path.split("/").some((segment) => ["", ".", ".."].includes(segment))
  ) {
    throw new Error(
      "The path of the primary descriptor has empty, '.' or '..' segments, segments that start with '-' or with or end in whitespace, percent-encoding, backslashes, or control or format characters."
    );
  }
  return {
    repository: `https://github.com/${owner}/${repository}`,
    revision,
    path,
  };
}

/** Engine parameters of Conquest that name the main workflow file */
const CONQUEST_PATH_PARAMETER: Record<string, string> = {
  NFL: "main_script",
  SMK: "snakefile",
  WDL: "main_workflow_path",
};

/**
 * Conquest (`elixir-cloud-aai/conquest`): runs workflows from public GitHub
 * repositories at a full commit SHA, not from TRS. `workflow_url` becomes
 * the repository, and the engine parameters get `revision` and the path of
 * the main workflow file (`main_script` for Nextflow, `snakefile` for
 * Snakemake, `main_workflow_path` for WDL), all taken from the URL of the
 * primary descriptor. Other engine parameters of the request are kept.
 */
export const conquestEngineProfile: EngineProfile = {
  name: "conquest",
  apply(request, { descriptorType, primaryDescriptorUrl }) {
    if (request.workflow_type !== descriptorType) {
      throw new Error(
        `The request's workflow type (${request.workflow_type}) isn't the descriptor type (${descriptorType}).`
      );
    }
    const parameter = CONQUEST_PATH_PARAMETER[descriptorType];
    if (!parameter) {
      throw new Error(`Conquest doesn't run ${descriptorType} workflows.`);
    }
    if (!primaryDescriptorUrl) {
      throw new Error(
        "Conquest needs the URL of the primary descriptor at its source (TRS descriptor url)."
      );
    }
    const file = parseGitHubFile(primaryDescriptorUrl);
    return {
      ...request,
      workflow_url: file.repository,
      workflow_engine_parameters: {
        ...request.workflow_engine_parameters,
        revision: file.revision,
        [parameter]: file.path,
      },
    };
  },
};
