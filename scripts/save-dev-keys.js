/**
 * scripts/save-dev-keys.js
 *
 * Asks for the dev site's Clerk and Razorpay test keys (hidden), checks them,
 * and saves them to its Vercel project. Refuses live keys, so the dev site can
 * never take real payments or sign in to real accounts.
 *
 * Usage: node scripts/save-dev-keys.js <vercel project> <vercel team>
 */
const askHidden = require('./ask-hidden');
const { saveToVercel } = require('./vercel-env');

const [project, team] = process.argv.slice(2);

async function ask(label, prefix) {
  for (;;) {
    const value = await askHidden(`Paste the ${label}${prefix ? ` (${prefix}...)` : ''}, then press Enter: `);
    if (value && value.startsWith(prefix)) return value;
    console.log(value ? `   That doesn't start with ${prefix}. Try again.` : '   Nothing was pasted. Try again.');
  }
}

async function check(name, url, authorization) {
  const response = await fetch(url, { headers: { Authorization: authorization }, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${name} rejected the keys (${response.status})`);
}

(async () => {
  if (!team) throw new Error('usage: node scripts/save-dev-keys.js <vercel project> <vercel team>');
  const clerkPublic = await ask('Clerk Publishable key', 'pk_test_');
  const clerkSecret = await ask('Clerk Secret key', 'sk_test_');
  const razorpayId = await ask('Razorpay TEST Key ID', 'rzp_test_');
  const razorpaySecret = await ask('Razorpay TEST Key Secret', '');

  await check('Clerk', 'https://api.clerk.com/v1/users/count', `Bearer ${clerkSecret}`);
  await check(
    'Razorpay',
    'https://api.razorpay.com/v1/plans?count=1',
    `Basic ${Buffer.from(`${razorpayId}:${razorpaySecret}`).toString('base64')}`
  );

  saveToVercel(project, team, {
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: clerkPublic,
    CLERK_SECRET_KEY: clerkSecret,
    RAZORPAY_KEY_ID: razorpayId,
    RAZORPAY_KEY_SECRET: razorpaySecret,
  });
  console.log('✅ Clerk and Razorpay accepted the test keys, and they are saved to the dev site.');
})().catch((error) => {
  console.error('❌ Not saved:', error.message);
  process.exit(1);
});
