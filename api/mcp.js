// POST /api/mcp — Model Context Protocol endpoint (Streamable HTTP, JSON responses).
// Lets AI agents (Claude, ChatGPT, Codex, …) read Partemis 01 specs, get an
// instant estimate, and prepare a print request for LAB to review.
// Agents can NOT start a print: every request is reviewed and confirmed by a person.
const P = require('../partemis-pricing.js');
const { run } = require('./quote.js');

const SERVER = { name: 'liberti-lab-partemis', version: '1.0.0' };

const TOOLS = [
  {
    name: 'partemis_specs',
    title: 'Partemis printer specs',
    annotations: { title: 'Partemis printer specs', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description: 'LAB Partemis 01 large-format 3D printer: build volume (800 × 800 × 1000 mm), materials, fill options and minimum order. Call this first.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'partemis_quote',
    title: 'Estimate a print price',
    annotations: { title: 'Estimate a print price', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description: 'Instant price estimate for printing a part on Partemis 01 in Jersey City, NJ. Send the STL as base64, or the part bounding box (mm) and volume (cm³). Returns whether it fits, estimated mass, print hours and a USD range. Estimates are confirmed by LAB before any work starts.',
    inputSchema: {
      type: 'object',
      properties: {
        stl_base64: { type: 'string', description: 'Binary or ASCII STL, base64-encoded (max ~4 MB). Units: millimetres.' },
        dims_mm: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'Bounding box X, Y, Z in mm (if no STL).' },
        volume_cm3: { type: 'number', description: 'Solid volume in cm³ (if no STL).' },
        surface_area_cm2: { type: 'number', description: 'Surface area in cm² (optional; improves accuracy).' },
        material: { type: 'string', enum: Object.keys(P.CONFIG.materials) },
        fill: { type: 'string', enum: Object.keys(P.CONFIG.fills) },
        quantity: { type: 'integer', minimum: 1 },
      },
    },
  },
  {
    name: 'partemis_request_print',
    title: 'Draft a print request',
    annotations: { title: 'Draft a print request', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    description: 'Prepare a print request for LAB. Returns a pre-filled email for the human user to review, attach the STL to, and send. Nothing is ordered or charged until LAB confirms the price and lead time by email.',
    inputSchema: {
      type: 'object',
      required: ['name', 'email', 'part_description'],
      properties: {
        name: { type: 'string' },
        email: { type: 'string' },
        company: { type: 'string' },
        part_description: { type: 'string', description: 'What the part is, finish/color, deadline.' },
        quote: { type: 'object', description: 'The object returned by partemis_quote.' },
      },
    },
  },
];

module.exports = (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Mcp-Session-Id, Mcp-Protocol-Version');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'MCP endpoint: POST JSON-RPC' });

  let msg = req.body;
  if (typeof msg === 'string') { try { msg = JSON.parse(msg); } catch (e) { msg = null; } }
  if (!msg) return res.status(400).json(err(null, -32700, 'Parse error'));

  if (Array.isArray(msg)) {
    const out = msg.map(handle).filter(Boolean);
    return out.length ? res.status(200).json(out) : res.status(202).end();
  }
  const out = handle(msg);
  return out ? res.status(200).json(out) : res.status(202).end();
};

function handle(m) {
  if (m.id === undefined) return null; // notification (e.g. notifications/initialized)
  switch (m.method) {
    case 'initialize':
      return ok(m.id, {
        protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: SERVER,
        instructions: 'LAB large-format 3D printing (Partemis 01, Jersey City NJ). Use partemis_specs, then partemis_quote. Use partemis_request_print only when the user wants to proceed; the user sends the email themselves.',
      });
    case 'ping':
      return ok(m.id, {});
    case 'tools/list':
      return ok(m.id, { tools: TOOLS });
    case 'tools/call':
      return callTool(m.id, (m.params && m.params.name) || '', (m.params && m.params.arguments) || {});
    default:
      return err(m.id, -32601, 'Method not found: ' + m.method);
  }
}

function callTool(id, name, args) {
  try {
    let result;
    if (name === 'partemis_specs') result = P.specs();
    else if (name === 'partemis_quote') result = run(args);
    else if (name === 'partemis_request_print') result = requestPrint(args);
    else return err(id, -32602, 'Unknown tool: ' + name);
    return ok(id, { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], structuredContent: result });
  } catch (e) {
    return ok(id, { content: [{ type: 'text', text: 'Error: ' + e.message }], isError: true });
  }
}

function requestPrint(a) {
  ['name', 'email', 'part_description'].forEach(k => { if (!a[k]) throw new Error(k + ' is required'); });
  const q = a.quote || {};
  const lines = [
    'Partemis 01 print request',
    '',
    'Name: ' + a.name,
    'Email: ' + a.email,
    a.company ? 'Company: ' + a.company : null,
    '',
    'Part: ' + a.part_description,
    q.part_dims_mm ? 'Size (mm): ' + q.part_dims_mm.join(' x ') : null,
    q.material ? 'Material: ' + q.material + ' / ' + q.fill : null,
    q.quantity ? 'Quantity: ' + q.quantity : null,
    q.estimate_range_usd ? 'Online estimate: $' + q.estimate_range_usd[0] + ' - $' + q.estimate_range_usd[1] : null,
    '',
    '(STL attached)',
  ].filter(l => l !== null).join('\n');
  const subject = 'Partemis 01 print request - ' + a.name;
  return {
    status: 'draft_ready',
    send_to: 'hello@liberti-lab.com',
    subject,
    body: lines,
    mailto: 'mailto:hello@liberti-lab.com?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(lines),
    next_step: 'Show this draft to the user. They attach the STL and send it. LAB replies with a confirmed price and lead time; nothing is printed or charged before that.',
  };
}

const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const err = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
