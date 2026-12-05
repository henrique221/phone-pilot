// Who posts on social networks and how, from config.json's posting section: the paragraph the MCP instructions
// carry, and post_guide's answer (the policy for one post, then the network's guide from poster/lib/recipes.mjs).
// Agent-facing text, in English like the guides themselves.
import { findConfiguredPhone } from './config.mjs';

const text = (v) => (v === undefined || v === null ? '' : String(v).trim());
const norm = (s) => text(s).toLowerCase().replace(/[^a-z0-9]/g, '');

// The configured phone a name points to: an exact serial or name first, then a piece of a name that fits one phone.
export function configuredPhone(config, want) {
  const w = norm(want);
  if (!w) return null;
  return config.phones.find((p) => norm(p.serial) === w || norm(p.name) === w) || findConfiguredPhone(config, want);
}

// { name, serial } of a phone named in config.json or by the agent; serial '' when config.json does not list it.
function named(config, want) {
  const p = configuredPhone(config, want);
  return p ? { name: p.name, serial: p.serial } : { name: text(want), serial: '' };
}

// The phone a post goes from (device, else posting.phone, else the default phone; null with no phone configured)
// and the ones to try when it is unavailable, in order.
export function postingPlan(config, device = '') {
  const { posting } = config;
  const fallback = config.phones.find((p) => p.default);
  let main = null;
  if (text(device)) main = named(config, device);
  else if (posting.phone) main = named(config, posting.phone);
  else if (fallback) main = { name: fallback.name, serial: fallback.serial };
  const same = (a, b) => (a.serial && a.serial === b.serial) || norm(a.name) === norm(b.name);
  const fallbacks = [];
  for (const f of posting.fallbackPhones.map((want) => named(config, want))) {
    if (!(main && same(f, main)) && !fallbacks.some((g) => same(f, g))) fallbacks.push(f);
  }
  return { main, fallbacks };
}

export const phoneText = (p) => {
  if (!p) return 'the only phone connected to adb (config.json lists none)';
  return p.serial ? `"${p.name}" (device="${p.serial}")` : `device="${p.name}" (not in config.json's phones)`;
};

const enabledNetworks = (config) => Object.entries(config.posting.networks).filter(([, n]) => n.enabled).map(([key, n]) => ({ key, ...n }));

const networksText = (list) => (list.length
  ? list.map((n) => `${n.key}${n.account ? ` (as "${n.account}")` : ''}`).join(', ')
  : 'none (posting.networks in config.json)');

// The posting part of the MCP instructions.
export function postingInstructions(config) {
  const { posting } = config;
  const on = enabledNetworks(config);
  if (!posting.throughPhone) {
    return 'Social posts: posting.throughPhone is off in config.json, so posts do not have to go through the phone. '
      + `When the user asks for a post from the phone, call post_guide (network, and account when the user names one) first and follow it. Networks on: ${networksText(on)}.`;
  }
  const { main, fallbacks } = postingPlan(config);
  const ascii = on.filter((n) => n.asciiCaptionOnly).map((n) => n.key);
  return [
    'Social posts: every post on a social network goes through the phone\'s apps. Call post_guide (network, and account when the user names one) before each post and follow it.',
    `Posting phone: ${phoneText(main)}${fallbacks.length ? `; when it is unavailable (not in adb, unauthorized, locked, busy), ${fallbacks.map(phoneText).join(', then ')}` : ''}. If no posting phone can post, stop and tell the user.`,
    `Networks on: ${networksText(on)}.`,
    ...(ascii.length ? [`On ${ascii.join(', ')} the caption is typed in the app, so printable ASCII only.`] : []),
    posting.needsApproval
      ? 'Before the final button, show the user the author, the text and the media and wait for their OK in this conversation.'
      : 'config.json does not ask for an OK before the final button (posting.needsApproval is false).',
  ].join(' ');
}

// The policy post_guide puts above the guide.
export function postingPolicy(config, { device = '' } = {}) {
  const { posting } = config;
  const { main, fallbacks } = postingPlan(config, device);
  const lines = [];
  if (!posting.throughPhone) {
    lines.push('posting.throughPhone is off in config.json: posts do not have to go through the phone. Go on only because the user asked for this post from the phone.');
  }
  lines.push(`Phone: ${phoneText(main)}.${main ? ' Pass this device to every tool of this post.' : ''}`);
  lines.push(fallbacks.length
    ? `If it is unavailable (not in adb, unauthorized, locked, busy with another session): ${fallbacks.map(phoneText).join(', then ')}, with the same steps.`
    : 'No fallback phone: if it is unavailable, stop and tell the user.');
  lines.push(posting.needsApproval
    ? 'Approval: before the final button, show the user the author, the text and the media (a screenshot) and wait for their OK in this conversation.'
    : 'Approval: config.json does not ask for one (posting.needsApproval is false), so publish what the user asked for.');
  return `Posting policy (config.json):\n${lines.map((l) => `- ${l}`).join('\n')}`;
}

async function recipes() {
  try {
    return await import('../../poster/lib/recipes.mjs');
  } catch (e) {
    throw new Error(`Os guias de postagem não estão ao lado do servidor (poster\\lib\\recipes.mjs): ${e.message}`);
  }
}

// post_guide: the policy, then the guide with the last step this config asks for. Touches no phone. The guide's
// {{phone}} gets the serial, as the scheduled poster passes it; '' (no phone configured) reads "leave device out".
export async function postGuide(config, { network, account = '', device = '', home }) {
  if (!text(network)) throw new Error(`Passe network: ${Object.keys(config.posting.networks).join(', ')}.`);
  const { renderGuide } = await recipes();
  const { main } = postingPlan(config, device);
  const guide = renderGuide(network, config, {
    home,
    account: text(account),
    step: config.posting.needsApproval ? 'approval' : 'publish',
    phone: main ? main.serial || main.name : '',
  });
  return `${postingPolicy(config, { device })}\n\n${guide}`;
}
