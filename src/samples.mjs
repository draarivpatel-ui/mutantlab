export const presets = [
  {
    id: 'auth-rbac-guard',
    name: 'Auth and RBAC guard',
    shortName: 'Auth guard',
    lesson: 'A suite can reach every line and still miss a clearance boundary.',
    source: `const EDITOR_CLEARANCE = 2;

function canEditDocument(user, doc) {
  if (!user) {
    return false;
  }
  if (user.active !== true) {
    return false;
  }
  if (user.role === "admin") {
    return true;
  }
  if (user.role === "editor" && user.clearance >= EDITOR_CLEARANCE && doc.ownerId === user.id) {
    return true;
  }
  if (user.role === "editor" && user.clearance >= EDITOR_CLEARANCE && doc.sharedWith.includes(user.id)) {
    return doc.visibility === "internal";
  }
  return false;
}
`,
    tests: `function canEditDocument(user, doc)
case "rejects anonymous": canEditDocument(null, {"ownerId":"u1","sharedWith":[],"visibility":"internal"}) == false
case "rejects inactive user": canEditDocument({"id":"u2","active":false,"role":"admin","clearance":3}, {"ownerId":"u1","sharedWith":[],"visibility":"internal"}) == false
case "allows active admin": canEditDocument({"id":"u3","active":true,"role":"admin","clearance":1}, {"ownerId":"u1","sharedWith":[],"visibility":"internal"}) == true
case "allows editor owner": canEditDocument({"id":"u4","active":true,"role":"editor","clearance":3}, {"ownerId":"u4","sharedWith":[],"visibility":"internal"}) == true
case "allows shared internal editor": canEditDocument({"id":"u5","active":true,"role":"editor","clearance":3}, {"ownerId":"u1","sharedWith":["u5"],"visibility":"internal"}) == true
case "rejects unshared editor": canEditDocument({"id":"u6","active":true,"role":"editor","clearance":3}, {"ownerId":"u1","sharedWith":[],"visibility":"internal"}) == false
`
  },
  {
    id: 'checkout-rounding',
    name: 'Checkout discount and rounding engine',
    shortName: 'Checkout',
    lesson: 'Threshold tests need exact boundary values, not only values safely inside each side.',
    source: `function roundCents(amount) {
  return Math.round(amount);
}

function discountPercent(subtotalCents, coupon) {
  if (subtotalCents < 1000) {
    return 0;
  }
  if (coupon === "student10") {
    return 10;
  }
  if (subtotalCents >= 5000) {
    return 15;
  }
  return 5;
}

function totalCents(subtotalCents, coupon, taxRate) {
  const percent = discountPercent(subtotalCents, coupon);
  const discount = Math.round(subtotalCents * percent / 100);
  const discounted = subtotalCents - discount;
  const tax = Math.round(discounted * taxRate);
  return discounted + tax;
}
`,
    tests: `function roundCents(amount)
function discountPercent(subtotalCents, coupon)
function totalCents(subtotalCents, coupon, taxRate)
case "rounds down cents": roundCents(10.4) == 10
case "small basket has no discount": discountPercent(999, "none") == 0
case "student coupon wins": discountPercent(1200, "student10") == 10
case "large basket discount": discountPercent(6000, "none") == 15
case "standard basket discount": discountPercent(1200, "none") == 5
case "total applies discount then tax": totalCents(2000, "none", 0.08) == 2052
`
  },
  {
    id: 'rate-limiter',
    name: 'Rate limiter',
    shortName: 'Rate limiter',
    lesson: 'Inclusive time windows and exact capacity boundaries are easy to miss.',
    source: `function decideRateLimit(timestamps, now, limit, windowMs) {
  const recent = [];
  for (const time of timestamps) {
    if (now - time <= windowMs) {
      recent.push(time);
    }
  }
  if (recent.length > limit) {
    return { allowed: false, retryAfterMs: windowMs - (now - recent[0]) };
  }
  return { allowed: true, retryAfterMs: 0 };
}
`,
    tests: `function decideRateLimit(timestamps, now, limit, windowMs)
case "empty history allows": decideRateLimit([], 1000, 2, 200) ~= {"allowed":true,"retryAfterMs":0}
case "one recent event allows": decideRateLimit([950], 1000, 2, 200) ~= {"allowed":true,"retryAfterMs":0}
case "old event expires": decideRateLimit([100], 1000, 2, 200) ~= {"allowed":true,"retryAfterMs":0}
case "over limit blocks": decideRateLimit([950, 960, 970], 1000, 2, 200) ~= {"allowed":false,"retryAfterMs":150}
`
  },
  {
    id: 'path-security',
    name: 'Path and URL security validator',
    shortName: 'Path validator',
    lesson: 'Security boundaries need exact depth and traversal cases.',
    source: `const MAX_PARTS = 8;

function normalizePath(path) {
  const parts = path.split("/");
  const safe = [];
  for (const part of parts) {
    if (part === "" || part === ".") {
      continue;
    }
    if (part === "..") {
      return null;
    }
    safe.push(part);
  }
  if (safe.length > MAX_PARTS) {
    return null;
  }
  return "/" + safe.join("/");
}

function isSafeDownloadPath(path, allowedRoot) {
  if (!path.startsWith(allowedRoot)) {
    return false;
  }
  const normalized = normalizePath(path);
  if (normalized === null) {
    return false;
  }
  return normalized.startsWith(allowedRoot + "/") || normalized === allowedRoot;
}
`,
    tests: `function normalizePath(path)
function isSafeDownloadPath(path, allowedRoot)
case "collapses empty and dot segments": normalizePath("/public/./docs//file.txt") == "/public/docs/file.txt"
case "rejects traversal": normalizePath("/public/../secret") == null
case "rejects very deep path": normalizePath("/a/b/c/d/e/f/g/h/i") == null
case "rejects outside root": isSafeDownloadPath("/private/file.txt", "/public") == false
case "rejects traversal inside root": isSafeDownloadPath("/public/../secret", "/public") == false
case "allows safe nested file": isSafeDownloadPath("/public/docs/file.txt", "/public") == true
`
  }
];

export function getPreset(id) {
  return presets.find((preset) => preset.id === id) || presets[0];
}
