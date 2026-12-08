/**
 * Every SMS is a FIXED sentence with {#var#} slots. In India, commercial SMS must use
 * templates registered on the DLT portal, so these exact sentences are what you register
 * (see the README). Keep each variable short: Fast2SMS cuts every variable at 40 characters.
 */
const TEMPLATES = {
  // to the citizen who reported it. vars: complaint ref, problem type
  complaint_received:
    "Water Watch: Your complaint #{#var#} ({#var#}) has been received. We will update you on its progress.",
  // to the citizen. vars: technician name, complaint ref
  technician_assigned: "Water Watch: Technician {#var#} has been assigned to your complaint #{#var#}.",
  // to the citizen. vars: complaint ref
  complaint_resolved:
    "Water Watch: Your complaint #{#var#} has been marked as fixed. If the problem remains, please reopen it in the app.",
  // to the technician. vars: complaint ref, problem type, place
  new_task: "Water Watch: New task #{#var#}: {#var#} at {#var#}. Please open the app for details.",
  // to the ward officer (High / Critical only). vars: seriousness, complaint ref, problem type, ward
  new_complaint_priority: "Water Watch: New {#var#} priority complaint #{#var#} ({#var#}) in {#var#}. Please review it.",
  // to the ward officer. vars: complaint ref
  complaint_reopened: "Water Watch: Complaint #{#var#} was reopened by the citizen. Please review it in the app.",
};

const SLOT = "{#var#}";
const MAX_VAR = 40;

// no pipes (Fast2SMS separator), no line breaks, trimmed, max 40 chars
const clean = (v) => String(v ?? "").replace(/[|\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_VAR);

function render(key, vars = []) {
  const t = TEMPLATES[key];
  if (!t) return null;
  let i = 0;
  return t.replace(/\{#var#\}/g, () => clean(vars[i++]));
}

const slotCount = (key) => (TEMPLATES[key] ? TEMPLATES[key].split(SLOT).length - 1 : 0);

module.exports = { TEMPLATES, render, clean, slotCount, MAX_VAR };
