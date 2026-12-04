import { z } from 'zod';

export const ControlPlaneEventNameSchema = z.enum([
  'agent_invocation_started',
  'agent_invocation_completed',
  'agent_scored_decision',
  'agent_error',
  'user_outcome_recorded',
  'session_started',
  'return_visit',
  'snapshot_saved',
  'snapshot_viewed',
  'bet_logged',
  'bet_settled',
  'guardrail_tripped',
  'connector_selected',
  'connector_fetch_started',
  'connector_fetch_finished',
  'evidence_normalized',
  'report_validated',
  'edge_report_generated',
  'external_fetch_started',
  'external_fetch_completed',
  'external_fetch_failed',
  'data_normalized',
  'odds_snapshot_captured',
  'game_result_ingested',
  'consensus_evaluated',
  'consensus_conflict',
  'slip_submitted',
  'slip_extracted',
  'slip_extract_failed',
  'slip_enrich_started',
  'slip_enrich_done',
  'slip_scored',
  'slip_verdict_ready',
  'slip_persisted',
  'ui_view_loaded',
  'ui_action_started',
  'ui_action_succeeded',
  'ui_action_failed',
  'insight_node_created',
  'insight_graph_built',
  'live_games_opened',
  'market_snapshot_loaded',
  'model_quickrun_started',
  'model_quickrun_succeeded',
  'model_quickrun_failed',
  'model_snapshot_loaded',
  'delta_computed',
  'live_game_opened',
  'live_outcome_loaded',
  'edge_realized_computed',
  'edge_realized_logged',
  'calibration_update',
  'insight_graph_updated',
  'prop_tracked',
  'prop_edge_snapshot_created',
  'live_poll_tick',
  'live_poll_degraded',
  'learning_update',
  'intervention_presented',
  'intervention_applied',
  'intervention_settlement_linked',
  'lifecycle_stage_viewed',
  'lifecycle_useful_answer_ready',
  'lifecycle_guardrail_applied',
  'copilot_decision_presented',
  'copilot_action_applied'
]);

const requiredPropertiesByEvent: Record<string, string[]> = {
  agent_invocation_started: ['input_type', 'input_size', 'trigger'],
  agent_invocation_completed: ['status', 'output_type', 'duration_ms'],
  agent_scored_decision: ['decision_id', 'market', 'score', 'rationale', 'features'],
  agent_error: ['status', 'error_code', 'error_type', 'error_message', 'retryable'],
  user_outcome_recorded: ['outcome_id', 'bet_id', 'settlement_status', 'pnl_amount', 'settled_at'],
  intervention_presented: ['intervention_id', 'intervention_type', 'leg_id', 'current_line', 'target_line'],
  intervention_applied: ['intervention_id', 'intervention_type', 'leg_id', 'current_line', 'target_line'],
  intervention_settlement_linked: [
    'intervention_id',
    'ticket_id',
    'leg_id',
    'settlement_verification',
    'counterfactual_eligible',
    'methodology_version'
  ],
  lifecycle_stage_viewed: ['stage', 'route', 'visit_id'],
  lifecycle_useful_answer_ready: ['stage', 'route', 'visit_id', 'answer_type', 'duration_ms'],
  lifecycle_guardrail_applied: ['stage', 'route', 'visit_id', 'ticket_id', 'guardrail_id'],
  copilot_decision_presented: ['decision_id', 'intent', 'ticket_fingerprint', 'evidence_state', 'action_kind'],
  copilot_action_applied: ['decision_id', 'intent', 'ticket_fingerprint', 'evidence_state', 'action_kind']
};

export const ControlPlaneEventSchema = z
  .object({
    event_name: ControlPlaneEventNameSchema,
    timestamp: z.string().datetime(),
    request_id: z.string().min(1),
    trace_id: z.string().min(1),
    run_id: z.string().min(1).optional(),
    session_id: z.string().min(1).optional(),
    user_id: z.string().min(1).nullable().optional(),
    agent_id: z.string().min(1),
    model_version: z.string().min(1),
    confidence: z.number().min(0).max(1).nullable().optional(),
    assumptions: z.array(z.string()).nullable().optional(),
    mode: z.enum(['live', 'cache', 'demo']).optional(),
    reason: z.string().min(1).optional(),
    sport: z.string().min(1).optional(),
    tz: z.string().min(1).optional(),
    date: z.string().min(1).optional(),
    properties: z.record(z.string(), z.unknown()).default({})
  })
  .superRefine((event, ctx) => {
    const required = requiredPropertiesByEvent[event.event_name] ?? [];
    for (const key of required) {
      if (!(key in event.properties)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Missing required property ${key} for ${event.event_name}`
        });
      }
    }
  });

export type ControlPlaneEventName = z.infer<typeof ControlPlaneEventNameSchema>;
export type ControlPlaneEvent = z.infer<typeof ControlPlaneEventSchema>;
