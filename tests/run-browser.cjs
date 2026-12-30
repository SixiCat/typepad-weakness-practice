const { spawn, spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
async function run() {
   const root = path.resolve(__dirname, '..');
   let server;
   try {
      let running = false;
      try { running = (await fetch('http://127.0.0.1:4174')).ok; } catch {}
      if (!running) {
         server = spawn(process.execPath, [path.join(root, 'server.cjs'), '--test'], { windowsHide: true, stdio: 'inherit' });
         for (let i = 0; i < 40; i++) {
            await new Promise(resolve => setTimeout(resolve, 100));
            try { if ((await fetch('http://127.0.0.1:4174')).ok) { running = true; break; } } catch {}
         }
      }
      if (!running) throw new Error('Test server did not start');
      const scripts = ['browser-regression.mjs', 'practice-log-browser.mjs'];
      for (const script of scripts) {
         const url = pathToFileURL(path.join(__dirname, script)).href;
         // CLI is installed as a Windows executable; no shell interpolation is needed.
         const result = spawnSync('ego-browser', ['nodejs', '-e', "await import('" + url + "')"], { encoding: 'utf8', stdio: 'inherit', windowsHide: true });
         if (result.error) throw result.error;
         if (result.status) {
            process.exitCode = result.status;
            break;
         }
      }
   } finally { server?.kill(); }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
