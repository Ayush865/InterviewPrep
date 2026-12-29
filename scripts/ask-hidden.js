/**
 * scripts/ask-hidden.js
 *
 * Reads one line from the terminal without showing it. For passwords and keys.
 */
module.exports = function askHidden(prompt) {
  return new Promise((resolve) => {
    const { stdin, stdout } = process;
    let value = '';
    // Turn echo off before showing the prompt, so a pasted secret never shows.
    if (stdin.isTTY) stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.resume();
    stdout.write(prompt);
    const finish = () => {
      if (stdin.isTTY) stdin.setRawMode(false);
      stdin.pause();
      stdin.removeAllListeners();
      stdout.write('\n');
      // Drop the markers some terminals wrap around pasted text.
      resolve(value.replace(/\x1b\[20[01]~/g, '').trim());
    };
    stdin.on('end', finish);
    stdin.on('data', (chunk) => {
      for (const ch of chunk) {
        if (ch === '\u0003') {
          if (stdin.isTTY) stdin.setRawMode(false);
          stdout.write('\n');
          process.exit(130);
        }
        if (ch === '\r' || ch === '\n') return finish();
        if (ch === '\u007f') value = value.slice(0, -1);
        else value += ch;
      }
    });
  });
};
