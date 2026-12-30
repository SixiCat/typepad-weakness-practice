const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const root = __dirname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.json': 'application/json' };
const server = http.createServer((request, response) => {
   if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405); response.end(); return; }
   let pathname;
   try { pathname = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname); }
   catch { response.writeHead(400); response.end(); return; }
   const target = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
   if (!target.startsWith(root + path.sep) || pathname.includes('\\') || pathname.split('/').some(part => part.startsWith('.')) || !types[path.extname(target)]) {
      response.writeHead(403); response.end(); return;
   }
   fs.readFile(target, (error, data) => {
      if (error) { response.writeHead(404); response.end('Not found'); return; }
      response.writeHead(200, { 'Content-Type': types[path.extname(target)] + '; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      response.end(request.method === 'HEAD' ? undefined : data);
   });
});
server.on('error', error => { console.error(error.code === 'EADDRINUSE' ? '4173 端口已被占用，请关闭旧服务后再试。' : error); process.exitCode = 1; });
const port = process.argv.includes('--test') ? 4174 : 4173;
const host = process.argv.includes('--test') ? '127.0.0.1' : '0.0.0.0';
server.listen(port, host, () => {
   console.log('Typepad: http://127.0.0.1:' + port);
   if (host === '0.0.0.0') {
      for (const addresses of Object.values(os.networkInterfaces())) {
         for (const address of addresses || []) {
            if (address.family === 'IPv4' && !address.internal && !address.address.startsWith('169.254.')) {
               console.log('Network: http://' + address.address + ':' + port);
            }
         }
      }
   }
});
