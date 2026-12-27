import { getConfig } from '../../config/env';
import { SUPPORT_TOOL_EXECUTORS, SupportToolName } from './tools';

const SYSTEM_PROMPT = `You are Tomato Live Order Support.
Rules:
1. You MUST answer ONLY using facts returned by the provided tools.
2. NEVER invent or guess an order status, payment status, rider location, or ETA.
3. If a piece of information (such as rider location or ETA) is unavailable, explicitly say it is unavailable.
4. Be concise, accurate, and helpful.`;

const TOOL_SPECS: Array<{ name: SupportToolName; description: string }> = [
  { name: 'get_order_status', description: 'Get authoritative order status, payment status, and timestamps.' },
  { name: 'get_rider_location', description: 'Get latest assigned rider GPS location and online status.' },
  { name: 'get_order_eta', description: 'Get current estimated delivery time (ETA) and status.' },
  { name: 'get_order_timeline', description: 'Get chronological order tracking events.' },
  { name: 'get_restaurant_preparation_status', description: 'Get restaurant kitchen preparation progress.' },
  { name: 'classify_delay', description: 'Classify operational delay category and supporting evidence.' }
];

export async function runOpenAiToolCalling(
  orderId: string,
  question: string
): Promise<{ answer: string; toolsUsed: string[] } | null> {
  const config = getConfig();
  if (!config.OPENAI_API_KEY) return null;

  const tools = TOOL_SPECS.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: {
        type: 'object',
        properties: {
          order_id: { type: 'string', description: 'Target order UUID' }
        },
        required: ['order_id']
      }
    }
  }));

  const messages: Array<Record<string, unknown>> = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: `Order ID: ${orderId}\nCustomer question: ${question}` }
  ];
  const toolsUsed: string[] = [];

  for (let round = 0; round < 3; round++) {
    const resp = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.OPENAI_API_KEY}`
      },
      body: JSON.stringify({
        model: config.OPENAI_MODEL,
        messages,
        tools,
        temperature: 0
      }),
      signal: AbortSignal.timeout(8000)
    });

    if (!resp.ok) {
      throw new Error(`OpenAI API returned ${resp.status}`);
    }

    const data = (await resp.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id: string;
            function: { name: string };
          }>;
        };
      }>;
    };

    const msg = data.choices?.[0]?.message;
    if (!msg) return null;

    if (!msg.tool_calls || msg.tool_calls.length === 0) {
      if (msg.content) {
        return { answer: msg.content, toolsUsed };
      }
      return null;
    }

    messages.push(msg as Record<string, unknown>);
    for (const tc of msg.tool_calls) {
      const fnName = tc.function.name as SupportToolName;
      const executor = SUPPORT_TOOL_EXECUTORS[fnName];
      // Enforce the verified orderId from backend regardless of model arguments
      const toolOutput = executor ? await executor(orderId) : { error: 'Unknown tool' };
      toolsUsed.push(fnName);
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: JSON.stringify(toolOutput)
      });
    }
  }

  return null;
}

export async function runGeminiToolCalling(
  orderId: string,
  question: string
): Promise<{ answer: string; toolsUsed: string[] } | null> {
  const config = getConfig();
  if (!config.GEMINI_API_KEY) return null;

  const functionDeclarations = TOOL_SPECS.map((t) => ({
    name: t.name,
    description: t.description,
    parameters: {
      type: 'OBJECT',
      properties: {
        order_id: { type: 'STRING', description: 'Target order UUID' }
      },
      required: ['order_id']
    }
  }));

  const contents: Array<Record<string, unknown>> = [
    {
      role: 'user',
      parts: [
        {
          text: `${SYSTEM_PROMPT}\n\nOrder ID: ${orderId}\nCustomer question: ${question}`
        }
      ]
    }
  ];
  const toolsUsed: string[] = [];

  for (let round = 0; round < 3; round++) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      config.GEMINI_MODEL
    )}:generateContent?key=${encodeURIComponent(config.GEMINI_API_KEY)}`;

    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents,
        tools: [{ functionDeclarations }],
        generationConfig: { temperature: 0 }
      }),
      signal: AbortSignal.timeout(8000)
    });

    if (!resp.ok) {
      throw new Error(`Gemini API returned ${resp.status}`);
    }

    const data = (await resp.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            text?: string;
            functionCall?: { name: string };
          }>;
        };
      }>;
    };

    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const fnCalls = parts.filter((p) => p.functionCall);
    if (fnCalls.length === 0) {
      const text = parts
        .map((p) => p.text ?? '')
        .join('')
        .trim();
      if (text) return { answer: text, toolsUsed };
      return null;
    }

    contents.push({ role: 'model', parts });
    const responseParts: Array<Record<string, unknown>> = [];
    for (const part of fnCalls) {
      const fnName = part.functionCall!.name as SupportToolName;
      const executor = SUPPORT_TOOL_EXECUTORS[fnName];
      const toolOutput = executor ? await executor(orderId) : { error: 'Unknown tool' };
      toolsUsed.push(fnName);
      responseParts.push({
        functionResponse: {
          name: fnName,
          response: { result: toolOutput }
        }
      });
    }
    contents.push({ role: 'user', parts: responseParts });
  }

  return null;
}
