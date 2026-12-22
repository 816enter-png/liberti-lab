// POST /api/quote — instant Partemis 01 estimate for scripts and AI agents.
// Body (JSON), either:
//   { "stl_base64": "<base64 STL>", "material": "PETG", "fill": "shell", "quantity": 1 }
//   { "dims_mm": [x,y,z], "volume_cm3": n, "surface_area_cm2": n, ... }
// GET /api/quote returns the machine specs and options.
const P = require('../partemis-pricing.js');

module.exports = (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method === 'GET') return res.status(200).json(P.specs());
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use GET or POST' });

  try {
    res.status(200).json(run(req.body || {}));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
};

function run(body) {
  let input = body;
  if (typeof body === 'string') input = JSON.parse(body);
  if (input.stl_base64) {
    const geo = P.parseSTL(new Uint8Array(Buffer.from(input.stl_base64, 'base64')));
    input = Object.assign({}, input, geo);
  }
  return P.quote(input);
}

module.exports.run = run;
