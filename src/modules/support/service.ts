import { AppError } from '../../common/errors';
import { getConfig } from '../../config/env';
import { getPool } from '../../db/pool';
import { AuthActor } from '../auth/jwt';
import { runGeminiToolCalling, runOpenAiToolCalling } from './adapters';
import {
  getOrderEtaTool,
  getOrderStatusTool,
  getOrderTimelineTool,
  getRestaurantPreparationStatusTool,
  getRiderLocationTool,
  SUPPORT_TOOL_EXECUTORS
} from './tools';

export async function askOrderSupport(actor: AuthActor, orderId: string, question: string) {
  const pool = getPool();
  const ownershipRes = await pool.query<{ id: string; customer_id: string }>(
    'SELECT id, customer_id FROM orders WHERE id = $1',
    [orderId]
  );
  const orderRow = ownershipRes.rows[0];
  if (!orderRow) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
  }

  // Enforce ownership in backend independently of any LLM
  if (actor.role !== 'admin' && orderRow.customer_id !== actor.actor_id) {
    throw new AppError(403, 'FORBIDDEN', 'You can only ask support about your own orders');
  }

  // Always gather authoritative grounded state from backend tools
  const [statusData, riderLocation, eta, prepStatus, delayClassification, timeline] =
    await Promise.all([
      getOrderStatusTool(orderId),
      getRiderLocationTool(orderId),
      getOrderEtaTool(orderId),
      getRestaurantPreparationStatusTool(orderId),
      SUPPORT_TOOL_EXECUTORS.classify_delay(orderId),
      getOrderTimelineTool(orderId)
    ]);

  if (!statusData || !eta) {
    throw new AppError(404, 'ORDER_NOT_FOUND', 'Order details unavailable');
  }

  const config = getConfig();
  let provider: 'openai' | 'gemini' | 'deterministic' = 'deterministic';
  let llmAnswer: string | null = null;
  const toolsUsed = new Set<string>([
    'get_order_status',
    'get_rider_location',
    'get_order_eta',
    'get_restaurant_preparation_status',
    'classify_delay',
    'get_order_timeline'
  ]);

  if (config.OPENAI_API_KEY) {
    try {
      const res = await runOpenAiToolCalling(orderId, question);
      if (res) {
        llmAnswer = res.answer;
        provider = 'openai';
        for (const t of res.toolsUsed) toolsUsed.add(t);
      }
    } catch (err) {
      console.warn('[support] OpenAI adapter failed, falling back to deterministic engine:', (err as Error).message);
    }
  } else if (config.GEMINI_API_KEY) {
    try {
      const res = await runGeminiToolCalling(orderId, question);
      if (res) {
        llmAnswer = res.answer;
        provider = 'gemini';
        for (const t of res.toolsUsed) toolsUsed.add(t);
      }
    } catch (err) {
      console.warn('[support] Gemini adapter failed, falling back to deterministic engine:', (err as Error).message);
    }
  }

  const deterministicAnswer = buildDeterministicSupportAnswer({
    question,
    statusData,
    riderLocation,
    eta,
    prepStatus,
    delayClassification,
    timelineCount: timeline.length
  });

  return {
    answer: llmAnswer ?? deterministicAnswer,
    order_id: orderId,
    order_status: statusData.status,
    payment_status: statusData.payment_status,
    eta,
    rider_location: riderLocation,
    delay_classification: delayClassification,
    provider,
    tools_used: Array.from(toolsUsed)
  };
}

function buildDeterministicSupportAnswer(ctx: {
  question: string;
  statusData: NonNullable<Awaited<ReturnType<typeof getOrderStatusTool>>>;
  riderLocation: Awaited<ReturnType<typeof getRiderLocationTool>>;
  eta: NonNullable<Awaited<ReturnType<typeof getOrderEtaTool>>>;
  prepStatus: Awaited<ReturnType<typeof getRestaurantPreparationStatusTool>>;
  delayClassification: Awaited<ReturnType<typeof SUPPORT_TOOL_EXECUTORS.classify_delay>>;
  timelineCount: number;
}): string {
  const { statusData, riderLocation, eta, prepStatus, delayClassification } = ctx;
  const parts: string[] = [];

  parts.push(
    `Your order ${statusData.order_id} is currently ${statusData.status} (payment status: ${statusData.payment_status}).`
  );

  if (riderLocation.available) {
    parts.push(
      `Assigned rider (${riderLocation.rider_id}) is ${riderLocation.is_online ? 'online' : 'offline'} at (${riderLocation.lat?.toFixed(4)}, ${riderLocation.lng?.toFixed(4)}).`
    );
  } else {
    parts.push(riderLocation.reason ?? 'Rider location is currently unavailable.');
  }

  if (eta.eta_status === 'ESTIMATED' && eta.eta_seconds !== null) {
    const mins = Math.max(1, Math.round(eta.eta_seconds / 60));
    parts.push(`Estimated arrival is in ~${mins} min (${eta.eta_at}).`);
  } else if (eta.eta_status === 'DELIVERED') {
    parts.push(`Order was delivered at ${statusData.timestamps.delivered_at ?? eta.eta_at}.`);
  } else {
    parts.push(eta.disclaimer);
  }

  const isDelayQuery = /late|delay|slow|why|taking/i.test(ctx.question);
  if (isDelayQuery || delayClassification.category !== 'ON_TIME') {
    const evidenceText =
      delayClassification.evidence.length > 0
        ? delayClassification.evidence.join(' ')
        : 'No additional delay evidence recorded.';
    parts.push(
      `Delay analysis: ${delayClassification.category} (${evidenceText})`
    );
  } else if (prepStatus && !prepStatus.is_ready && statusData.status === 'ACCEPTED') {
    parts.push(
      `${prepStatus.restaurant_name} is preparing your order (${prepStatus.elapsed_prep_seconds}s elapsed vs ~${prepStatus.avg_prep_seconds}s typical prep).`
    );
  }

  return parts.join(' ');
}
