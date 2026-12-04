// Example IO schemas of the GA4GH IO Schema profile, pinned to commit
// 2c3dc49ad89f0a556272f160369a2a2d7a21dac3 of
// https://github.com/elixir-cloud-aai/ga4gh-io-schema (examples/demo,
// examples/workflows and tests/data/nextflow/fetchngs/expected.json), for the preview of ecc-client-ga4gh-wes-io-form.

export const ioFormExamples: Record<string, { label: string; schema: Record<string, unknown> }> = {
  'nextflow-fetchngs': {
    label: 'nf-core/fetchngs (Nextflow, sections)',
    schema: {
      $schema:
        'https://raw.githubusercontent.com/elixir-cloud-aai/ga4gh-io-schema/main/schemas/ga4gh-io-profile.schema.json',
      'x-ga4gh-workflow': {
        descriptor_type: 'NFL',
      },
      type: 'object',
      properties: {
        inputs: {
          title: 'nf-core/fetchngs pipeline parameters',
          description: 'Pipeline to fetch metadata and raw FastQ files from public databases',
          type: 'object',
          allOf: [
            {
              $ref: '#/$defs/input_output_options',
            },
            {
              $ref: '#/$defs/institutional_config_options',
            },
            {
              $ref: '#/$defs/max_job_request_options',
            },
            {
              $ref: '#/$defs/generic_options',
            },
            {
              $ref: '#/$defs/deprecated_options',
            },
          ],
        },
        outputs: {
          type: 'object',
          properties: {},
        },
      },
      $defs: {
        input_output_options: {
          title: 'Input/output options',
          type: 'object',
          description: 'Define where the pipeline should find input data and save output data.',
          required: ['input', 'outdir'],
          properties: {
            input: {
              type: 'string',
              pattern: '^\\S+\\.(csv|tsv|txt)$',
              description:
                'File containing SRA/ENA/GEO/DDBJ identifiers one per line to download their associated metadata and FastQ files.',
              'x-ga4gh-file': {
                kind: 'file',
                mediaType: 'text/csv',
              },
              'x-ga4gh-tabular-schema': {
                title: 'nf-core/fetchngs pipeline - params.input schema',
                description: 'Schema for the file provided with params.input',
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    '': {
                      type: 'string',
                      pattern:
                        '^(((SR|ER|DR)[APRSX])|(SAM(N|EA|D))|(PRJ(NA|EB|DB))|(GS[EM]))(\\d+)$',
                      'x-ga4gh-error-message':
                        'Please provide a valid SRA, ENA, DDBJ or GEO identifier',
                    },
                  },
                },
              },
            },
            ena_metadata_fields: {
              type: 'string',
              description:
                "Comma-separated list of ENA metadata fields to fetch before downloading data.\n\nThe default list of fields used by the pipeline can be found at the top of the [`bin/sra_ids_to_runinfo.py`](https://github.com/nf-core/fetchngs/blob/master/bin/sra_ids_to_runinfo.py) script within the pipeline repo. This pipeline requires a minimal set of fields to download FastQ files i.e. `'run_accession,experiment_accession,library_layout,fastq_ftp,fastq_md5'`. Full list of accepted metadata fields can be obtained from the [ENA API](https://www.ebi.ac.uk/ena/portal/api/returnFields?dataPortal=ena&format=tsv&result=read_run).",
              'x-ga4gh-description-format': 'markdown',
            },
            sample_mapping_fields: {
              type: 'string',
              description:
                "Comma-separated list of ENA metadata fields used to create a separate 'id_mappings.csv' and 'multiqc_config.yml' with selected fields that can be used to rename samples in general and in MultiQC.",
              default:
                'experiment_accession,run_accession,sample_accession,experiment_alias,run_alias,sample_alias,experiment_title,sample_title,sample_description',
            },
            nf_core_pipeline: {
              type: 'string',
              description:
                "Name of supported nf-core pipeline e.g. 'rnaseq'. A samplesheet for direct use with the pipeline will be created with the appropriate columns.",
              enum: ['rnaseq', 'atacseq', 'viralrecon', 'taxprofiler'],
            },
            nf_core_rnaseq_strandedness: {
              type: 'string',
              description:
                "Value for 'strandedness' entry added to samplesheet created when using '--nf_core_pipeline rnaseq'.\n\nThe default is 'auto' which can be used with nf-core/rnaseq v3.10 onwards to auto-detect strandedness during the pipeline execution.",
              default: 'auto',
              'x-ga4gh-description-format': 'markdown',
            },
            download_method: {
              type: 'string',
              default: 'ftp',
              enum: ['aspera', 'ftp', 'sratools'],
              description:
                "Method to download FastQ files. Available options are 'aspera', 'ftp' or 'sratools'. Default is 'ftp'.\n\nFTP and Aspera CLI download FastQ files directly from the ENA FTP whereas sratools uses sra-tools to download *.sra files and convert to FastQ.",
              'x-ga4gh-description-format': 'markdown',
            },
            skip_fastq_download: {
              type: 'boolean',
              description:
                "Only download metadata for public data database ids and don't download the FastQ files.",
            },
            dbgap_key: {
              type: 'string',
              description:
                'dbGaP repository key.\n\nPath to a JWT cart file used to access protected dbGAP data on SRA using the sra-toolkit. Users with granted access to controlled data can download the JWT cart file for the study from the SRA Run Selector upon logging in. The JWT file can only be used on cloud platforms and is valid for 1 hour upon creation.',
              'x-ga4gh-description-format': 'markdown',
              'x-ga4gh-file': {
                kind: 'file',
              },
            },
            outdir: {
              type: 'string',
              description:
                'The output directory where the results will be saved. You have to use absolute paths to storage on Cloud infrastructure.',
              'x-ga4gh-file': {
                kind: 'directory',
              },
            },
            email: {
              type: 'string',
              description:
                "Email address for completion summary.\n\nSet this parameter to your e-mail address to get a summary e-mail with details of the run sent to you when the workflow exits. If set in your user config file (`~/.nextflow/config`) then you don't need to specify this on the command line for every run.",
              pattern: '^([a-zA-Z0-9_\\-\\.]+)@([a-zA-Z0-9_\\-\\.]+)\\.([a-zA-Z]{2,5})$',
              'x-ga4gh-description-format': 'markdown',
            },
          },
        },
        institutional_config_options: {
          title: 'Institutional config options',
          type: 'object',
          description:
            'Parameters used to describe centralised config profiles. These should not be edited.\n\nThe centralised nf-core configuration profiles use a handful of pipeline parameters to describe themselves. This information is then printed to the Nextflow log when you run a pipeline. You should not need to change these values when you run a pipeline.',
          properties: {
            custom_config_version: {
              type: 'string',
              description: 'Git commit id for Institutional configs.',
              default: 'master',
              'x-ga4gh-hidden': true,
            },
            custom_config_base: {
              type: 'string',
              description:
                "Base directory for Institutional configs.\n\nIf you're running offline, Nextflow will not be able to fetch the institutional config files from the internet. If you don't need them, then this is not a problem. If you do need them, you should download the files from the repo and tell Nextflow where to find them with this parameter.",
              default: 'https://raw.githubusercontent.com/nf-core/configs/master',
              'x-ga4gh-description-format': 'markdown',
              'x-ga4gh-hidden': true,
            },
            config_profile_name: {
              type: 'string',
              description: 'Institutional config name.',
              'x-ga4gh-hidden': true,
            },
            config_profile_description: {
              type: 'string',
              description: 'Institutional config description.',
              'x-ga4gh-hidden': true,
            },
            config_profile_contact: {
              type: 'string',
              description: 'Institutional config contact information.',
              'x-ga4gh-hidden': true,
            },
            config_profile_url: {
              type: 'string',
              description: 'Institutional config URL link.',
              'x-ga4gh-hidden': true,
            },
          },
          'x-ga4gh-description-format': 'markdown',
        },
        max_job_request_options: {
          title: 'Max job request options',
          type: 'object',
          description:
            'Set the top limit for requested resources for any single job.\n\nIf you are running on a smaller system, a pipeline step requesting more resources than are available may cause the Nextflow to stop the run with an error. These options allow you to cap the maximum resources requested by any single job so that the pipeline will run on your system.\n\nNote that you can not _increase_ the resources requested by any job using these options. For that you will need your own configuration file. See [the nf-core website](https://nf-co.re/usage/configuration) for details.',
          properties: {
            max_cpus: {
              type: 'integer',
              description:
                'Maximum number of CPUs that can be requested for any single job.\n\nUse to set an upper-limit for the CPU requirement for each process. Should be an integer e.g. `--max_cpus 1`',
              default: 16,
              'x-ga4gh-description-format': 'markdown',
              'x-ga4gh-hidden': true,
            },
            max_memory: {
              type: 'string',
              description:
                "Maximum amount of memory that can be requested for any single job.\n\nUse to set an upper-limit for the memory requirement for each process. Should be a string in the format integer-unit e.g. `--max_memory '8.GB'`",
              default: '128.GB',
              pattern: '^\\d+(\\.\\d+)?\\.?\\s*(K|M|G|T)?B$',
              'x-ga4gh-description-format': 'markdown',
              'x-ga4gh-hidden': true,
            },
            max_time: {
              type: 'string',
              description:
                "Maximum amount of time that can be requested for any single job.\n\nUse to set an upper-limit for the time requirement for each process. Should be a string in the format integer-unit e.g. `--max_time '2.h'`",
              default: '240.h',
              pattern: '^(\\d+\\.?\\s*(s|m|h|d|day)\\s*)+$',
              'x-ga4gh-description-format': 'markdown',
              'x-ga4gh-hidden': true,
            },
          },
          'x-ga4gh-description-format': 'markdown',
        },
        generic_options: {
          title: 'Generic options',
          type: 'object',
          description:
            'Less common options for the pipeline, typically set in a config file.\n\nThese options are common to all nf-core pipelines and allow you to customise some of the core preferences for how the pipeline runs.\n\nTypically these options would be set in a Nextflow config file loaded for all pipeline runs, such as `~/.nextflow/config`.',
          properties: {
            help: {
              type: 'boolean',
              description: 'Display help text.',
              'x-ga4gh-hidden': true,
            },
            version: {
              type: 'boolean',
              description: 'Display version and exit.',
              'x-ga4gh-hidden': true,
            },
            publish_dir_mode: {
              type: 'string',
              default: 'copy',
              description:
                'Method used to save pipeline results to output directory.\n\nThe Nextflow `publishDir` option specifies which intermediate files should be saved to the output directory. This option tells the pipeline what method should be used to move these files. See [Nextflow docs](https://www.nextflow.io/docs/latest/process.html#publishdir) for details.',
              enum: ['symlink', 'rellink', 'link', 'copy', 'copyNoFollow', 'move'],
              'x-ga4gh-description-format': 'markdown',
              'x-ga4gh-hidden': true,
            },
            email_on_fail: {
              type: 'string',
              description:
                'Email address for completion summary, only when pipeline fails.\n\nAn email address to send a summary email to when the pipeline is completed - ONLY sent if the pipeline does not exit successfully.',
              pattern: '^([a-zA-Z0-9_\\-\\.]+)@([a-zA-Z0-9_\\-\\.]+)\\.([a-zA-Z]{2,5})$',
              'x-ga4gh-description-format': 'markdown',
              'x-ga4gh-hidden': true,
            },
            plaintext_email: {
              type: 'boolean',
              description: 'Send plain-text email instead of HTML.',
              'x-ga4gh-hidden': true,
            },
            monochrome_logs: {
              type: 'boolean',
              description: 'Do not use coloured log outputs.',
              'x-ga4gh-hidden': true,
            },
            hook_url: {
              type: 'string',
              description:
                'Incoming hook URL for messaging service\n\nIncoming hook URL for messaging service. Currently, MS Teams and Slack are supported.',
              'x-ga4gh-description-format': 'markdown',
              'x-ga4gh-hidden': true,
            },
            validate_params: {
              type: 'boolean',
              description: 'Boolean whether to validate parameters against the schema at runtime',
              default: true,
              'x-ga4gh-hidden': true,
            },
            validationShowHiddenParams: {
              type: 'boolean',
              description:
                'Show all params when using `--help`\n\nBy default, parameters set as _hidden_ in the schema are not shown on the command line when a user runs with `--help`. Specifying this option will tell the pipeline to show all parameters.',
              'x-ga4gh-description-format': 'markdown',
              'x-ga4gh-hidden': true,
            },
            validationFailUnrecognisedParams: {
              type: 'boolean',
              description:
                'Validation of parameters fails when an unrecognised parameter is found.\n\nBy default, when an unrecognised parameter is found, it returns a warinig.',
              'x-ga4gh-description-format': 'markdown',
              'x-ga4gh-hidden': true,
            },
            validationLenientMode: {
              type: 'boolean',
              description:
                'Validation of parameters in lenient more.\n\nAllows string values that are parseable as numbers or booleans. For further information see [JSONSchema docs](https://github.com/everit-org/json-schema#lenient-mode).',
              'x-ga4gh-description-format': 'markdown',
              'x-ga4gh-hidden': true,
            },
          },
          'x-ga4gh-description-format': 'markdown',
        },
        deprecated_options: {
          title: 'Deprecated options',
          type: 'object',
          description: 'List of parameters that have been deprecated.',
          default: '',
          properties: {
            force_sratools_download: {
              type: 'boolean',
              description:
                "This parameter has been deprecated. Please use '--download_method sratools' instead.",
              enum: [false],
              'x-ga4gh-hidden': true,
            },
          },
        },
      },
    },
  },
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
