// Example IO schemas of the GA4GH IO Schema profile, pinned to commit
// 2c3dc49ad89f0a556272f160369a2a2d7a21dac3 of
// https://github.com/elixir-cloud-aai/ga4gh-io-schema (examples/demo and
// examples/workflows), for the preview of ecc-client-ga4gh-wes-io-form.

export const ioFormExamples: Record<string, { label: string; schema: Record<string, unknown> }> = {
  demo: {
    label: 'IO Schema demo (WDL)',
    schema: {
      $schema:
        'https://raw.githubusercontent.com/elixir-cloud-aai/ga4gh-io-schema/main/schemas/ga4gh-io-profile.schema.json',
      title: 'I/O Schema demo',
      description:
        'Filters aligned reads by mapping quality and flags, sorts and indexes them, and reports alignment statistics.',
      'x-ga4gh-workflow': {
        descriptor_type: 'WDL',
        descriptor_type_version: '1.1',
        entry_point: 'io_schema_demo',
        checksum: [
          {
            type: 'sha-256',
            checksum: '505fa515d58e09e758a2c131398a26b7e1b9e4243899dce96c005cda4c790a65',
          },
        ],
        trs_tool_id: 'ga4gh-io-schema-demo',
        trs_version_id: '1.1.0',
        primary_descriptor_path: 'demo.wdl',
      },
      type: 'object',
      properties: {
        inputs: {
          type: 'object',
          properties: {
            reads: {
              type: 'string',
              'x-ga4gh-file': {
                kind: 'file',
                ontology: 'http://edamontology.org/format_2572',
                schemes: ['https', 's3'],
              },
              description: 'Reads aligned to a reference, in BAM format, in any order.',
              title: 'Aligned reads (BAM)',
              'x-ga4gh-parameter': {
                type: 'File',
              },
              examples: [
                'https://raw.githubusercontent.com/nf-core/test-datasets/3e548a3b34994380db1602506e0721fadbad6de1/data/genomics/sarscov2/illumina/bam/test.paired_end.bam',
              ],
            },
            min_mapq: {
              type: 'integer',
              description: 'Reads with a lower mapping quality are removed (0 keeps all reads).',
              title: 'Minimum mapping quality',
              default: 0,
              'x-ga4gh-parameter': {
                type: 'Int',
              },
              minimum: 0,
              maximum: 60,
              'x-ga4gh-ui-widget': 'slider',
              'x-ga4gh-error-message': 'The minimum mapping quality is a whole number from 0 to 60',
            },
            read_filter: {
              type: 'string',
              description:
                'Which reads to keep besides the mapping quality: all, properly paired only, or primary alignments only.',
              title: 'Read filter',
              enum: ['none', 'proper_pairs', 'primary_only'],
              default: 'none',
              'x-ga4gh-parameter': {
                type: 'String',
              },
              'x-ga4gh-ui-widget': 'radio',
            },
          },
          required: ['reads'],
          additionalProperties: false,
        },
        outputs: {
          type: 'object',
          properties: {
            filtered_bam: {
              type: 'string',
              'x-ga4gh-file': {
                kind: 'file',
                ontology: 'http://edamontology.org/format_2572',
              },
              description: 'The filtered reads, sorted by coordinate.',
              title: 'Filtered reads (BAM)',
              'x-ga4gh-parameter': {
                type: 'File',
              },
            },
            filtered_bam_index: {
              type: 'string',
              'x-ga4gh-file': {
                kind: 'file',
                ontology: 'http://edamontology.org/format_3327',
              },
              description: 'The index of the filtered reads.',
              title: 'Index of the filtered reads (BAI)',
              'x-ga4gh-parameter': {
                type: 'File',
              },
            },
            report: {
              type: 'string',
              'x-ga4gh-file': {
                kind: 'file',
                mediaType: 'text/html',
              },
              description: 'Statistics of the reads before and after filtering.',
              title: 'Alignment report (HTML)',
              'x-ga4gh-parameter': {
                type: 'File',
              },
              'x-ga4gh-ui-widget': 'html-viewer',
            },
            read_counts: {
              type: 'string',
              'x-ga4gh-file': {
                kind: 'file',
                mediaType: 'text/tab-separated-values',
              },
              description:
                'Mapped and unmapped reads per reference sequence, before and after filtering; unmapped reads without a position are counted under *.',
              title: 'Read counts per reference (TSV)',
              'x-ga4gh-parameter': {
                type: 'File',
              },
              'x-ga4gh-ui-widget': 'table-viewer',
            },
          },
          required: ['filtered_bam', 'filtered_bam_index', 'report', 'read_counts'],
          additionalProperties: false,
        },
      },
    },
  },
  'word-count-cwl': {
    label: 'Word count (CWL)',
    schema: {
      $schema:
        'https://raw.githubusercontent.com/elixir-cloud-aai/ga4gh-io-schema/main/schemas/ga4gh-io-profile.schema.json',
      title: 'Count words',
      description: 'Counts the lines, words or characters of a text file.',
      'x-ga4gh-workflow': {
        trs_tool_id: 'io-schema-word-count',
        trs_version_id: '1.0.0',
        descriptor_type: 'CWL',
        descriptor_type_version: 'v1.2',
        primary_descriptor_path: 'wc.cwl',
        checksum: [
          {
            type: 'sha-256',
            checksum: '75431e88e519962aa8a2b1109dce230685eba243300c615f1cf6db393d79034f',
          },
        ],
      },
      type: 'object',
      properties: {
        inputs: {
          type: 'object',
          properties: {
            text: {
              type: 'string',
              title: 'Text file',
              description: 'A plain text file, by its URL.',
              'x-ga4gh-file': {
                kind: 'file',
                ontology: 'http://edamontology.org/format_2330',
                schemes: ['https'],
              },
              'x-ga4gh-parameter': {
                type: 'File',
              },
              examples: [
                'https://raw.githubusercontent.com/elixir-cloud-aai/ga4gh-io-schema/main/README.md',
              ],
            },
            unit: {
              type: 'string',
              title: 'What to count',
              enum: ['lines', 'words', 'characters'],
              default: 'words',
              'x-ga4gh-ui-widget': 'dropdown',
            },
          },
          required: ['text'],
          additionalProperties: false,
        },
        outputs: {
          type: 'object',
          properties: {
            count: {
              type: 'string',
              title: 'Count',
              description: 'The count and the name of the file, as wc prints them.',
              'x-ga4gh-file': {
                kind: 'file',
                mediaType: 'text/plain',
              },
              'x-ga4gh-parameter': {
                type: 'File',
              },
            },
          },
          required: ['count'],
          additionalProperties: false,
        },
      },
    },
  },
  'greetings-nextflow': {
    label: 'Greetings (Nextflow)',
    schema: {
      $schema:
        'https://raw.githubusercontent.com/elixir-cloud-aai/ga4gh-io-schema/main/schemas/ga4gh-io-profile.schema.json',
      title: 'Greetings',
      description: 'Greets people by name, in one of a few languages.',
      'x-ga4gh-workflow': {
        trs_tool_id: 'io-schema-greetings',
        trs_version_id: '1.0.0',
        descriptor_type: 'NFL',
        descriptor_type_version: 'DSL2',
        primary_descriptor_path: 'main.nf',
        checksum: [
          {
            type: 'sha-256',
            checksum: '1d19b64fc8fdadd9dd5b7d599e551d9e32f2447347200b07563403c05455d9de',
          },
        ],
      },
      type: 'object',
      properties: {
        inputs: {
          type: 'object',
          properties: {
            names: {
              type: 'array',
              title: 'Names',
              description: 'Who to greet, one name per line.',
              items: {
                type: 'string',
                pattern: '^[A-Za-z][A-Za-z .-]*$',
                'x-ga4gh-error-message':
                  'A name starts with a letter and has only letters, spaces, dots and dashes',
              },
              minItems: 1,
              maxItems: 10,
              default: ['Ada', 'Grace'],
              'x-ga4gh-error-message': 'Give one to ten names',
            },
            language: {
              type: 'string',
              title: 'Language',
              enum: ['en', 'de', 'fr', 'it'],
              default: 'en',
              'x-ga4gh-ui-widget': 'radio',
            },
            times: {
              type: 'integer',
              title: 'How many times',
              description: 'How often each greeting is repeated.',
              minimum: 1,
              maximum: 5,
              default: 1,
              'x-ga4gh-ui-widget': 'slider',
            },
            shout: {
              type: 'boolean',
              title: 'Shout',
              description: 'Write the greetings in capitals.',
              default: false,
              'x-ga4gh-ui-widget': 'checkbox',
            },
            outdir: {
              type: 'string',
              title: 'Output directory',
              description: 'Where the run writes the greetings.',
              default: 'results',
              'x-ga4gh-hidden': true,
            },
          },
          required: ['names'],
          additionalProperties: false,
        },
        outputs: {
          type: 'object',
          properties: {
            greetings: {
              type: 'array',
              title: 'Greetings',
              description: 'One text file per name.',
              items: {
                type: 'string',
                'x-ga4gh-file': {
                  kind: 'file',
                  mediaType: 'text/plain',
                },
              },
              'x-ga4gh-output-glob': 'results/*.txt',
            },
          },
          additionalProperties: false,
        },
      },
    },
  },
  'report-snakemake': {
    label: 'Report (Snakemake)',
    schema: {
      $schema:
        'https://raw.githubusercontent.com/elixir-cloud-aai/ga4gh-io-schema/main/schemas/ga4gh-io-profile.schema.json',
      title: 'Little report',
      description: 'Writes a small HTML report with a title, a date, notes and a colour.',
      'x-ga4gh-workflow': {
        trs_tool_id: 'io-schema-report',
        trs_version_id: '1.0.0',
        descriptor_type: 'SMK',
        descriptor_type_version: '8',
        primary_descriptor_path: 'Snakefile',
        checksum: [
          {
            type: 'sha-256',
            checksum: '6a2db7f3a57ee349752f0c98da86936f3cd7b2f05436e1263ff38708ad85a5a6',
          },
        ],
      },
      type: 'object',
      properties: {
        inputs: {
          type: 'object',
          properties: {
            title: {
              type: 'string',
              title: 'Title',
              minLength: 1,
              maxLength: 80,
              'x-ga4gh-error-message': 'The title has 1 to 80 characters',
            },
            date: {
              type: 'string',
              title: 'Date',
              format: 'date',
              'x-ga4gh-ui-widget': 'date-picker',
            },
            notes: {
              type: 'string',
              title: 'Notes',
              description: 'Free text, on several lines.',
              default: '',
              'x-ga4gh-ui-widget': 'textarea',
            },
            colour: {
              type: 'string',
              title: 'Colour',
              pattern: '^#[0-9a-f]{6}$',
              default: '#1f77b4',
              'x-ga4gh-ui-widget': 'color-picker',
            },
          },
          required: ['title', 'date'],
          additionalProperties: false,
        },
        outputs: {
          type: 'object',
          properties: {
            report: {
              type: 'string',
              title: 'Report (HTML)',
              'x-ga4gh-file': {
                kind: 'file',
                mediaType: 'text/html',
              },
              'x-ga4gh-ui-widget': 'html-viewer',
              'x-ga4gh-output-glob': 'results/report.html',
            },
          },
          required: ['report'],
          additionalProperties: false,
        },
      },
    },
  },
};
