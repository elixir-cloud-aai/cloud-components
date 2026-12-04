import React, { useState } from 'react';
import { ECCClientGa4ghWesIoForm } from '@elixir-cloud/wes/react';
import PreviewLayout from '@/components/common/PreviewLayout';
import { ioFormExamples } from '@/components/packages/wes/ioFormExamples';

const allowedSchemes = ['drs', 'https', 's3'];

interface Change {
  values: Record<string, unknown>;
  valid: boolean;
  errors: { pointer: string; message: string }[];
}

export default function IoFormPreview() {
  const [example, setExample] = useState('demo');
  const [change, setChange] = useState<Change | null>(null);

  return (
    <PreviewLayout>
      <div className='flex w-full flex-col gap-4'>
        <label className='flex items-center gap-2 text-sm'>
          Example
          <select
            className='rounded-md border px-2 py-1'
            value={example}
            onChange={(e) => {
              setChange(null);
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
        <ECCClientGa4ghWesIoForm
          key={example}
          schema={ioFormExamples[example].schema}
          allowedSchemes={allowedSchemes}
          onEccIoFormChanged={(event: CustomEvent<Change>) => setChange(event.detail)}
        />
        {change && (
          <pre className='overflow-auto rounded-md bg-muted p-3 text-xs'>
            {JSON.stringify(change, null, 2)}
          </pre>
        )}
      </div>
    </PreviewLayout>
  );
}
