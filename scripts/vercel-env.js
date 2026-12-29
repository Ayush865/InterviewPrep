/**
 * scripts/vercel-env.js
 *
 * Saves environment variables to a Vercel project through the Vercel CLI login.
 * Values go through stdin so they never appear in the process list.
 */
const { spawnSync } = require('child_process');

function vercelApi(team, path, method, body) {
  const args = ['api', path, '--scope', team];
  if (method) args.push('-X', method, '--input', '-');
  const { stdout } = spawnSync('vercel', args, {
    input: body ? JSON.stringify(body) : undefined,
    encoding: 'utf8',
  });
  if (!stdout.includes('{')) throw new Error('no answer from Vercel; check the project and team names');
  const reply = JSON.parse(stdout.slice(stdout.indexOf('{')));
  if (reply.error) throw new Error(`Vercel: ${reply.error.message}`);
  return reply;
}

/** Update the variables that exist and create the ones that don't. */
function saveToVercel(project, team, values) {
  // A new project has no env list at all
  const { env = [] } = vercelApi(team, `/v9/projects/${project}`);
  for (const [key, value] of Object.entries(values)) {
    const existing = env.find((item) => item.key === key);
    if (existing) {
      vercelApi(team, `/v9/projects/${project}/env/${existing.id}`, 'PATCH', { value });
    } else {
      vercelApi(team, `/v10/projects/${project}/env`, 'POST', {
        key, value, type: 'encrypted', target: ['production', 'preview'],
      });
    }
  }
}

module.exports = { saveToVercel, vercelApi };
