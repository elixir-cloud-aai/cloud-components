import React, { useMemo, useState } from 'react';
import { ECCClientGa4ghWesRun } from '@elixir-cloud/wes/react';
import type { RunLog, WesProvider } from '@elixir-cloud/wes/providers';
import PreviewLayout from '@/components/common/PreviewLayout';
import { ioFormExamples } from '@/components/packages/wes/ioFormExamples';
import {
  DEMO_RUN,
  exampleOutputProvider,
} from '@/components/packages/wes/runOutputExample';

const allowedSchemes = ['drs', 'https', 's3'];

/** The output directory of the demo run, as miniwdl sees it (made up). */
const LOCAL_DIR = '/data/miniwdl-runs/20261113_021212_io_schema_demo/out';

/** Outputs of the demo workflow as miniwdl reports them: local paths. */
const reported: Record<string, string> = {
  'io_schema_demo.report': `${LOCAL_DIR}/report/report.html`,
  'io_schema_demo.read_counts': `${LOCAL_DIR}/read_counts/read_counts.tsv`,
  'io_schema_demo.filtered_bam': `${LOCAL_DIR}/filtered_bam/filtered.bam`,
  'io_schema_demo.filtered_bam_index': `${LOCAL_DIR}/filtered_bam_index/filtered.bam.bai`,
};

const runs: Record<string, { label: string; log: RunLog }> = {
  complete: {
    label: 'Completed run',
    log: {
      run_id: 'demo-complete',
      state: 'COMPLETE',
      outputs: reported,
    } as unknown as RunLog,
  },
  failed: {
    label: 'Failed run (partial outputs)',
    log: {
      run_id: 'demo-failed',
      state: 'EXECUTOR_ERROR',
      outputs: {
        'io_schema_demo.report': reported['io_schema_demo.report'],
        'io_schema_demo.read_counts': reported['io_schema_demo.read_counts'],
      },
    } as unknown as RunLog,
  },
};

/** A provider that returns one made-up run of the demo workflow. */
class DemoRunProvider implements WesProvider {
  private log: RunLog;

  constructor(log: RunLog) {
    this.log = {
      ...log,
      request: {
        workflow_type: 'WDL',
        workflow_type_version: '1.1',
        workflow_url: 'https://example.org/demo.wdl',
        workflow_params: {},
      },
      run_log: {},
      task_logs: [],
    } as unknown as RunLog;
  }

  async getRunLog() {
    return this.log;
  }

  async getServiceInfo(): Promise<never> {
    throw new Error('Not available in the demo.');
  }

  async runWorkflow(): Promise<never> {
    throw new Error('Not available in the demo.');
  }

  async listRuns() {
    return { runs: [] };
  }

  async getRunStatus(): Promise<never> {
    throw new Error('Not available in the demo.');
  }

  async cancelRun(): Promise<never> {
    throw new Error('Not available in the demo.');
  }
}

export default function RunSchemaOutputsPreview() {
  const [run, setRun] = useState('complete');
  const provider = useMemo(() => new DemoRunProvider(runs[run].log), [run]);

  return (
    <PreviewLayout>
      <div className='flex w-full flex-col gap-4'>
        <label className='flex items-center gap-2 text-sm'>
          Run
          <select
            className='rounded-md border px-2 py-1'
            value={run}
            onChange={(e) => setRun(e.target.value)}
          >
            {Object.entries(runs).map(([key, { label }]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <ECCClientGa4ghWesRun
          key={run}
          provider={provider}
          runId={runs[run].log.run_id}
          ioSchema={ioFormExamples.demo.schema}
          outputOptions={{ outputDir: DEMO_RUN, localDir: LOCAL_DIR }}
          outputProvider={exampleOutputProvider}
          allowedSchemes={allowedSchemes}
        />
      </div>
    </PreviewLayout>
  );
}
