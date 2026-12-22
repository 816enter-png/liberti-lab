/* ============================================================
   PARTEMIS 01 — shared quote engine
   Loaded by the browser (partemis-quote.html) AND by the Vercel
   functions (api/quote.js, api/mcp.js), so people and AI agents
   always get the same number.

   Everything you may want to tune lives in CONFIG below.
   Rates marked "VERIFY" are placeholders — set them from your
   real Partemis 01 numbers before going live.
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PartemisPricing = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CONFIG = {
    machine: 'Partemis 01',
    build_mm: [800, 800, 1000],          // X × Y × Z
    wall_mm: 2.5,                         // single-pass structural wall
    nozzle_mm: 2.4,

    materials: {
      PETG: { label: 'PETG', usd_per_kg: 26, density: 1.27 },
      PLA:  { label: 'PLA',  usd_per_kg: 22, density: 1.24 },
    },
    default_material: 'PETG',

    // Fill: how much of the inside (beyond the 2.5 mm walls) gets printed
    fills: {
      shell:      { label: 'Structural shell (2.5 mm walls)', fraction: 0.00 },
      reinforced: { label: 'Reinforced (shell + 15% infill)',  fraction: 0.15 },
    },
    default_fill: 'shell',

    flow_mm3_s: 50,        // VERIFY — sustained volumetric flow on the 2.4 mm nozzle
    motion_factor: 1.30,   // travel, layer changes, slow-downs on top of pure extrusion
    machine_usd_hr: 4.00,  // VERIFY — depreciation + maintenance for the large machine
    watts: 1200,           // VERIFY — average draw incl. the large heated bed
    kwh_usd: 0.17,         // NJ average used in the studio cost calculator
    setup_min: 60,         // prep, bed, removal, support cleanup per part
    labor_usd_hr: 65,      // same as the studio cost calculator
    failure_pct: 8,        // reprint risk, priced as f / (1 - f)

    markup: 1.00,          // VERIFY — 1.00 = +100% ("Production" tier in the calculator)
    minimum_order_usd: 150,// VERIFY — smallest job worth starting the machine for
    range_pct: 15,         // show the estimate as ± this much
  };

  /* ---------- STL geometry (binary + ASCII) ---------- */
  function parseSTL(buffer) {
    var bytes = new Uint8Array(buffer);
    var dv = new DataView(buffer.buffer ? buffer.buffer : buffer, buffer.byteOffset || 0, bytes.length);
    var tris = [];
    var isBinary = false;
    if (bytes.length >= 84) {
      var n = dv.getUint32(80, true);
      if (84 + n * 50 === bytes.length) isBinary = true;
    }
    if (isBinary) {
      var count = dv.getUint32(80, true);
      for (var i = 0; i < count; i++) {
        var o = 84 + i * 50 + 12;
        tris.push([
          dv.getFloat32(o, true),      dv.getFloat32(o + 4, true),  dv.getFloat32(o + 8, true),
          dv.getFloat32(o + 12, true), dv.getFloat32(o + 16, true), dv.getFloat32(o + 20, true),
          dv.getFloat32(o + 24, true), dv.getFloat32(o + 28, true), dv.getFloat32(o + 32, true),
        ]);
      }
    } else {
      var text = '';
      for (var j = 0; j < bytes.length; j += 65536) {
        text += String.fromCharCode.apply(null, bytes.subarray(j, Math.min(j + 65536, bytes.length)));
      }
      var re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g, m, v = [];
      while ((m = re.exec(text))) {
        v.push(+m[1], +m[2], +m[3]);
        if (v.length === 9) { tris.push(v); v = []; }
      }
    }
    if (!tris.length) throw new Error('No triangles found — is this a valid STL file?');
    return measure(tris);
  }

  function measure(tris) {
    var vol = 0, area = 0;
    var min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (var i = 0; i < tris.length; i++) {
      var t = tris[i];
      var ax = t[0], ay = t[1], az = t[2], bx = t[3], by = t[4], bz = t[5], cx = t[6], cy = t[7], cz = t[8];
      vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
      var ux = bx - ax, uy = by - ay, uz = bz - az, wx = cx - ax, wy = cy - ay, wz = cz - az;
      var nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      area += Math.sqrt(nx * nx + ny * ny + nz * nz) / 2;
      for (var k = 0; k < 9; k++) {
        var a = k % 3;
        if (t[k] < min[a]) min[a] = t[k];
        if (t[k] > max[a]) max[a] = t[k];
      }
    }
    return {
      triangles: tris.length,
      volume_cm3: Math.abs(vol) / 1000,
      surface_area_cm2: area / 100,
      dims_mm: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    };
  }

  /* ---------- fit check (any axis-aligned orientation) ---------- */
  function fits(dims) {
    var d = dims.slice().sort(function (a, b) { return a - b; });
    var b = CONFIG.build_mm.slice().sort(function (a, b) { return a - b; });
    return d[0] <= b[0] && d[1] <= b[1] && d[2] <= b[2];
  }

  /* ---------- the quote ---------- */
  function quote(input) {
    var c = CONFIG;
    var dims = (input.dims_mm || []).map(Number);
    var volume = Number(input.volume_cm3);
    var area = Number(input.surface_area_cm2);
    var qty = Math.max(1, Math.floor(Number(input.quantity) || 1));
    var matKey = c.materials[input.material] ? input.material : c.default_material;
    var fillKey = c.fills[input.fill] ? input.fill : c.default_fill;
    var mat = c.materials[matKey], fill = c.fills[fillKey];

    if (dims.length !== 3 || dims.some(function (x) { return !(x > 0); })) throw new Error('dims_mm must be three positive numbers in millimetres');
    if (!(volume > 0)) throw new Error('volume_cm3 must be a positive number');
    if (!(area > 0)) area = estimateArea(dims);   // agents may only know the box

    var ok = fits(dims);
    var shell = Math.min(volume, area * (c.wall_mm / 10));          // cm³
    var printed = shell + Math.max(0, volume - shell) * fill.fraction;
    var mass_g = printed * mat.density;
    var hours = (printed * 1000 / c.flow_mm3_s / 3600) * c.motion_factor;

    var material = mass_g / 1000 * mat.usd_per_kg;
    var machine = hours * c.machine_usd_hr;
    var power = c.watts / 1000 * hours * c.kwh_usd;
    var labor = c.setup_min / 60 * c.labor_usd_hr;
    var cost = material + machine + power + labor;
    var f = Math.min(0.9, c.failure_pct / 100);
    cost += cost * (f / (1 - f));

    var unit = cost * (1 + c.markup);
    var total = Math.max(unit * qty, c.minimum_order_usd);
    var r = c.range_pct / 100;

    return {
      machine: c.machine,
      fits_build_volume: ok,
      build_volume_mm: c.build_mm,
      part_dims_mm: dims.map(round1),
      material: matKey,
      fill: fillKey,
      quantity: qty,
      estimated_mass_kg: round2(mass_g / 1000),
      estimated_print_hours: round1(hours),
      total_print_hours: round1(hours * qty),
      unit_price_usd: round0(unit),
      estimate_usd: round0(total),
      estimate_range_usd: [round0(total * (1 - r)), round0(total * (1 + r))],
      minimum_order_applied: unit * qty < c.minimum_order_usd,
      notes: ok
        ? 'Estimate only, plus shipping and any applicable tax. LAB reviews every file and confirms the final price and lead time before printing.'
        : 'Part exceeds the 800 × 800 × 1000 mm build volume in every orientation. LAB can split it into sections — request a manual quote.',
    };
  }

  // fallback when only the bounding box is known: surface area of the box
  function estimateArea(d) { return 2 * (d[0] * d[1] + d[1] * d[2] + d[0] * d[2]) / 100; }
  function round0(x) { return Math.round(x); }
  function round1(x) { return Math.round(x * 10) / 10; }
  function round2(x) { return Math.round(x * 100) / 100; }

  function specs() {
    return {
      machine: CONFIG.machine,
      build_volume_mm: CONFIG.build_mm,
      wall_mm: CONFIG.wall_mm,
      nozzle_mm: CONFIG.nozzle_mm,
      materials: Object.keys(CONFIG.materials),
      fills: Object.keys(CONFIG.fills).map(function (k) { return { id: k, label: CONFIG.fills[k].label }; }),
      minimum_order_usd: CONFIG.minimum_order_usd,
      location: 'Jersey City, NJ',
      contact: 'hello@liberti-lab.com',
    };
  }

  return { CONFIG: CONFIG, parseSTL: parseSTL, measure: measure, fits: fits, quote: quote, specs: specs };
});
