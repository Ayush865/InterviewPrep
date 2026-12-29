/**
 * scripts/save-razorpay-keys.js
 *
 * Asks for a Razorpay key pair and webhook secret (hidden), checks the keys
 * against Razorpay, and saves all three to the Vercel project. Saves nothing if
 * Razorpay rejects the keys. The webhook secret can't be checked from here.
 * The site needs a redeploy afterwards.
 *
 * Usage: node scripts/save-razorpay-keys.js <vercel project> <vercel team>
 *
 * Add --new-webhook-secret to only replace the webhook secret: it generates one,
 * saves it to Vercel and copies it to the clipboard (macOS) to paste in Razorpay.
 */
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const askHidden = require('./ask-hidden');
const { saveToVercel } = require('./vercel-env');

const [project, team] = process.argv.slice(2);
if (!team) {
  console.error('Usage: node scripts/save-razorpay-keys.js <vercel project> <vercel team>');
  process.exit(1);
}

async function replaceWebhookSecret() {
  await askHidden('Press Enter to create a new webhook secret and copy it (Ctrl-C to stop): ');
  const secret = crypto.randomBytes(32).toString('hex');
  if (spawnSync('pbcopy', { input: secret }).status !== 0) throw new Error('could not copy to the clipboard');
  saveToVercel(project, team, { RAZORPAY_WEBHOOK_SECRET: secret });
  console.log('✅ Saved to Vercel and copied. Now paste it into the Secret box of the Razorpay webhook and save.');
}

async function saveKeys() {
  const keyId = await askHidden('Paste the Razorpay Key ID (rzp_...), then press Enter: ');
  const keySecret = await askHidden('Paste the Razorpay Key Secret, then press Enter: ');
  const webhookSecret = await askHidden('Paste the webhook secret you typed in Razorpay (or just Enter to keep the current one): ');
  if (!/^rzp_(test|live)_\w+$/.test(keyId)) throw new Error('that Key ID should start with rzp_test_ or rzp_live_');

  const auth = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
  // Subscriptions is a separate Razorpay product, so check it specifically.
  const response = await fetch('https://api.razorpay.com/v1/plans?count=1', {
    headers: { Authorization: auth },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    const reply = await response.json().catch(() => ({}));
    throw new Error(`Razorpay answered ${response.status}: ${reply.error?.description ?? 'no reason given'}`);
  }

  saveToVercel(project, team, {
    RAZORPAY_KEY_ID: keyId,
    RAZORPAY_KEY_SECRET: keySecret,
    ...(webhookSecret && { RAZORPAY_WEBHOOK_SECRET: webhookSecret }),
  });
  console.log(`✅ Razorpay accepted the ${keyId.slice(4, 8)}-mode keys and they are saved to Vercel.`);
  console.log(webhookSecret ? '✅ Webhook secret saved too.' : 'Webhook secret left unchanged.');
}

const run = process.argv.includes('--new-webhook-secret') ? replaceWebhookSecret : saveKeys;
run().catch((error) => {
  console.error('❌ Not saved:', error.message);
  process.exit(1);
});
