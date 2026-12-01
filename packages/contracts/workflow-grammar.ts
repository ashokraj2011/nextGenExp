/**
 * Formal JSON Grammar (`sfield.workflow.v1`) for governed sfield workflows.
 *
 * Covers both:
 *  - `data_pipeline` workflows (`extract_source` -> `transform_data`) exposed to `smass`
 *    Virtual Data Models as closed-schema `workflow.<id>@<version>` read tools.
 *  - `interactive` HITL workflows (`collect_input`, `compute`, `hitl_approval`,
 *    `connector_call`, `integration_task`, `async_job`, `emit_host_event`).
 */
import {
  workflowDefinitionUpsertSchema,
  type WorkflowDefinitionUpsertInput,
} from "./workflow-definition";

export const SFIELD_WORKFLOW_GRAMMAR_VERSION = "sfield.workflow.v1";

export const sfieldWorkflowJsonSchema: Record<string, unknown> = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://sfield.dev/schemas/workflow.v1.json",
  title: "sfield Workflow Definition (sfield.workflow.v1)",
  description:
    "Declarative JSON grammar for sfield workflows — supports smass data extraction/transformation (ETL) pipelines and multi-step HITL operational state machines.",
  type: "object",
  additionalProperties: false,
  required: ["id", "name", "domain", "version", "description", "triggerPhrases", "steps"],
  properties: {
    id: {
      type: "string",
      pattern: "^[a-z0-9][a-z0-9_-]{1,47}$",
      description: "Unique slug identifier. When exposeToSmass=true, published as workflow.<id>@<version>.",
    },
    name: { type: "string", minLength: 1, maxLength: 80 },
    domain: { type: "string", enum: ["wealth", "operations", "sales", "general"] },
    version: { type: "string", default: "1.0.0" },
    mode: {
      type: "string",
      enum: ["data_pipeline", "interactive"],
      description: "data_pipeline = headless ETL consumable by smass; interactive = conversational HITL workflow.",
    },
    exposeToSmass: {
      type: "boolean",
      description: "When true, automatically registers workflow.<id>@<version> in smass Data Models.",
    },
    description: { type: "string", minLength: 1, maxLength: 260 },
    triggerPhrases: {
      type: "array",
      minItems: 1,
      maxItems: 10,
      items: { type: "string", minLength: 3, maxLength: 120 },
    },
    enabled: { type: "boolean", default: true },
    steps: {
      type: "array",
      minItems: 1,
      maxItems: 12,
      items: {
        oneOf: [
          {
            title: "extract_source (ETL Extract)",
            type: "object",
            required: ["id", "type", "title", "toolRef", "outputAlias"],
            properties: {
              id: { type: "string", pattern: "^[a-z0-9][a-z0-9_-]{1,47}$" },
              type: { const: "extract_source" },
              title: { type: "string" },
              description: { type: "string" },
              toolRef: { type: "string", description: "Registered sfield read tool ref, e.g. portfolio.snapshot.read@1.0.0" },
              outputAlias: { type: "string", pattern: "^[a-zA-Z][a-zA-Z0-9_]{0,31}$" },
              inputMapping: { type: "object", additionalProperties: { type: "string" } },
              when: { $ref: "#/$defs/condition" },
            },
          },
          {
            title: "transform_data (ETL Transform for smass)",
            type: "object",
            required: ["id", "type", "title", "mappings"],
            properties: {
              id: { type: "string" },
              type: { const: "transform_data" },
              title: { type: "string" },
              description: { type: "string" },
              mappings: {
                type: "array",
                minItems: 1,
                maxItems: 24,
                items: {
                  type: "object",
                  required: ["targetKey", "label", "type"],
                  properties: {
                    targetKey: { type: "string", pattern: "^[a-zA-Z][a-zA-Z0-9_]{0,47}$" },
                    label: { type: "string" },
                    type: { type: "string", enum: ["string", "number", "boolean"] },
                    sourcePath: { type: "string", description: "Dotted/indexed path e.g. goal.history[-1].month" },
                    expression: { type: "string", description: "Safe formula e.g. round(portfolio.cashCents / 100), max(0, ...), concat(...)" },
                    defaultValue: { type: ["string", "number", "boolean"] },
                  },
                },
              },
              when: { $ref: "#/$defs/condition" },
            },
          },
          {
            title: "collect_input (Interactive Form)",
            type: "object",
            required: ["id", "type", "title", "fields"],
            properties: {
              id: { type: "string" },
              type: { const: "collect_input" },
              title: { type: "string" },
              submitLabel: { type: "string" },
              fields: {
                type: "array",
                minItems: 1,
                items: {
                  type: "object",
                  required: ["id", "label", "type"],
                  properties: {
                    id: { type: "string" },
                    label: { type: "string" },
                    type: { type: "string", enum: ["text", "number", "currency", "select", "checkbox"] },
                    required: { type: "boolean" },
                    options: { type: "array", items: { type: "string" } },
                    defaultValue: { type: ["string", "number", "boolean"] },
                  },
                },
              },
              when: { $ref: "#/$defs/condition" },
            },
          },
          {
            title: "compute (Deterministic Evaluator)",
            type: "object",
            required: ["id", "type", "title", "evaluator", "outputTemplate"],
            properties: {
              id: { type: "string" },
              type: { const: "compute" },
              title: { type: "string" },
              evaluator: { type: "string", enum: ["ofac_velocity_screen", "loan_underwriting", "template_summary"] },
              outputTemplate: { type: "string" },
              when: { $ref: "#/$defs/condition" },
            },
          },
          {
            title: "hitl_approval (Governed Approval Gate)",
            type: "object",
            required: ["id", "type", "title", "approvalTitleTemplate", "approvalSummaryTemplate"],
            properties: {
              id: { type: "string" },
              type: { const: "hitl_approval" },
              title: { type: "string" },
              riskLevel: { type: "string", enum: ["low", "medium", "high"] },
              dualControl: { type: "boolean" },
              approvalTitleTemplate: { type: "string" },
              approvalSummaryTemplate: { type: "string" },
              approveLabel: { type: "string" },
              rejectLabel: { type: "string" },
              when: { $ref: "#/$defs/condition" },
            },
          },
          {
            title: "connector_call (External Connector)",
            type: "object",
            required: ["id", "type", "title", "connectorId", "action"],
            properties: {
              id: { type: "string" },
              type: { const: "connector_call" },
              title: { type: "string" },
              connectorId: { type: "string" },
              action: { type: "string" },
              noteTemplate: { type: "string" },
              when: { $ref: "#/$defs/condition" },
            },
          },
          {
            title: "integration_task (Governed sfield Tool)",
            type: "object",
            required: ["id", "type", "title", "toolRef"],
            properties: {
              id: { type: "string" },
              type: { const: "integration_task" },
              title: { type: "string" },
              toolRef: { type: "string" },
              inputMapping: { type: "object", additionalProperties: { type: "string" } },
              outputPrefix: { type: "string" },
              when: { $ref: "#/$defs/condition" },
            },
          },
          {
            title: "async_job (Cancellable Job Timer)",
            type: "object",
            required: ["id", "type", "title", "runningLabel", "completedTemplate"],
            properties: {
              id: { type: "string" },
              type: { const: "async_job" },
              title: { type: "string" },
              durationSeconds: { type: "integer", minimum: 2, maximum: 15 },
              cancellable: { type: "boolean" },
              runningLabel: { type: "string" },
              completedTemplate: { type: "string" },
              when: { $ref: "#/$defs/condition" },
            },
          },
          {
            title: "emit_host_event (Host Portal Sync)",
            type: "object",
            required: ["id", "type", "title", "messageTemplate"],
            properties: {
              id: { type: "string" },
              type: { const: "emit_host_event" },
              title: { type: "string" },
              eventName: { type: "string" },
              messageTemplate: { type: "string" },
              when: { $ref: "#/$defs/condition" },
            },
          },
        ],
      },
    },
  },
  $defs: {
    condition: {
      type: "object",
      required: ["field", "op"],
      properties: {
        field: { type: "string", description: "e.g. inputs.amountUsd or computed.riskScore" },
        op: { type: "string", enum: ["eq", "neq", "gt", "gte", "lt", "lte", "truthy", "falsy", "contains"] },
        value: { type: ["string", "number", "boolean"] },
      },
    },
  },
};

export interface WorkflowGrammarValidationResult {
  valid: boolean;
  grammarVersion: string;
  workflow?: WorkflowDefinitionUpsertInput;
  issues: Array<{ path: string; message: string }>;
  stepCount: number;
  smassOutputFields: string[];
}

export function validateWorkflowGrammar(raw: unknown): WorkflowGrammarValidationResult {
  let obj: unknown = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch (err) {
      return {
        valid: false,
        grammarVersion: SFIELD_WORKFLOW_GRAMMAR_VERSION,
        issues: [{ path: "$", message: `Invalid JSON syntax: ${err instanceof Error ? err.message : "parse error"}` }],
        stepCount: 0,
        smassOutputFields: [],
      };
    }
  }
  const parsed = workflowDefinitionUpsertSchema.safeParse(obj);
  if (!parsed.success) {
    return {
      valid: false,
      grammarVersion: SFIELD_WORKFLOW_GRAMMAR_VERSION,
      issues: parsed.error.issues.map((i) => ({
        path: i.path.length ? `$.${i.path.join(".")}` : "$",
        message: i.message,
      })),
      stepCount: 0,
      smassOutputFields: [],
    };
  }
  const wf = parsed.data;
  const smassOutputFields: string[] = [];
  for (const step of wf.steps) {
    if (step.type === "transform_data") {
      for (const m of step.mappings) smassOutputFields.push(m.targetKey);
    }
  }
  return {
    valid: true,
    grammarVersion: SFIELD_WORKFLOW_GRAMMAR_VERSION,
    workflow: wf,
    issues: [],
    stepCount: wf.steps.length,
    smassOutputFields,
  };
}
