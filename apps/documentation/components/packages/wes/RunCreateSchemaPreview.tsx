import React, { useMemo, useState } from 'react';
import { ECCClientGa4ghWesRunCreate } from '@elixir-cloud/wes/react';
import type { RunRequest, WesProvider } from '@elixir-cloud/wes/providers';
import PreviewLayout from '@/components/common/PreviewLayout';
import { ioFormExamples } from '@/components/packages/wes/ioFormExamples';

const allowedSchemes = ['drs', 'https', 's3'];

/** A TRS tool version for each example (made up, nothing is fetched). */
const trsToolVersion = (example: string) => ({
  trsUrl: 'https://trs.example.org/ga4gh/trs/v2',
  toolId: example,
  versionId: '1.0.0',
  descriptorTypeVersions: ['DSL2', '8', 'v1.2', '1.1'],
});

/**
 * A provider that runs nothing: it says that it runs every workflow type
 * and shows the request that the component would submit.
 */
class DryRunProvider implements WesProvider {
  private show: (request: RunRequest) => void;

  constructor(show: (request: RunRequest) => void) {
    this.show = show;
  }

  async getServiceInfo() {
    const all = { workflow_type_version: [] as string[] };
    return {
      workflow_type_versions: { NFL: all, SMK: all, WDL: all, CWL: all },
      supported_wes_versions: ['1.1.0'],
      supported_filesystem_protocols: allowedSchemes,
      workflow_engine_versions: {},
      default_workflow_engine_parameters: [],
      system_state_counts: {},
    };
  }

  async runWorkflow(request: RunRequest) {
    this.show(request);
    return { run_id: 'dry-run' };
  }

  async listRuns() {
    return { runs: [] };
  }

  async getRunLog(): Promise<never> {
    throw new Error('A dry run has no runs.');
  }

  async getRunStatus(): Promise<never> {
    throw new Error('A dry run has no runs.');
  }

  async cancelRun(): Promise<never> {
    throw new Error('A dry run has no runs.');
  }
}

export default function RunCreateSchemaPreview() {
  const [example, setExample] = useState('greetings-nextflow');
  const [request, setRequest] = useState<RunRequest | null>(null);
  const provider = useMemo(() => new DryRunProvider(setRequest), []);

  return (
    <PreviewLayout>
      <div className='flex w-full flex-col gap-4'>
        <label className='flex items-center gap-2 text-sm'>
          Example
          <select
            className='rounded-md border px-2 py-1'
            value={example}
            onChange={(e) => {
              setRequest(null);
              setExample(e.target.value);
            }}
          >
            {Object.entries(ioFormExamples).map(([key, { label }]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <ECCClientGa4ghWesRunCreate
          key={example}
          provider={provider}
          ioSchema={ioFormExamples[example].schema}
          trsToolVersion={trsToolVersion(example)}
          allowedSchemes={allowedSchemes}
        />
        {request && (
          <pre className='overflow-auto rounded-md bg-muted p-3 text-xs'>
            {JSON.stringify(request, null, 2)}
          </pre>
        )}
      </div>
    </PreviewLayout>
  );
}
